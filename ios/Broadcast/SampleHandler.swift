// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Screen sharing (Meet-style: the whole screen, every app), as a ReplayKit broadcast extension.
// iOS gives us the screen's frames; VideoToolbox makes H.264 of them; it goes to TwinDesk (the app,
// on 127.0.0.1:47832), which sends it to the computer over the session (Mirror.swift, the
// computer's shared/nativescreen.js), where the phone window shows it as it shows an Android
// phone's. Through the app, not straight to the computer: the extension then needs no pairing of
// its own, no App Group and no certificate pinning, and it stays inside its 50 MB.
//
// Frames to the app: [u8 type][u32 BE length][payload]
//   1  JSON  {hello: 1, w, h} | {stopped: 1}
//   2  bytes a scrcpy packet as nativescreen.js reads it (12-byte header, then Annex B)
// From the app: type 1 JSON {ack: 1} (it has us) | {maxSize, bitrate, fps, want: 1} | {want: 0} | {sync: 1}
// (a keyframe now) | {stop: 1}. No ack within a few seconds (TwinDesk isn't running, or iOS holds it
// suspended): the broadcast ends saying so, rather than recording for nothing. Until something
// watches (want), frames aren't encoded: the screen is only sized, which costs next to nothing.
import ReplayKit
import VideoToolbox
import Network
import CoreMedia

final class SampleHandler: RPBroadcastSampleHandler {
    private let q = DispatchQueue(label: "td.broadcast")
    private var conn: NWConnection?
    private var session: VTCompressionSession?
    // Every encoder release, counted where it happens. The app never reads it: the offline
    // fixture (ios/test/broadcast-session.swift) checks that a finish releases once, not twice.
    private(set) var encoderReleases = 0
    // Bumped whenever an encoder is retired (releaseSession), before its queued output is
    // flushed. An encode completion carries the generation it was submitted under; one from a
    // replaced encoder (a size or settings change, a restart) -- even when the replacement could
    // not be created -- is dropped instead of being sent under the next session's hello and config.
    private var encoderGeneration = 0
    private var size = (w: 0, h: 0)
    private var srcSize = (w: 0, h: 0)
    // The raw buffer size/orientation the current encoder was sized from. While nobody watches,
    // a frame is compared against these (no transfer, no rotation) to spot a size change.
    private var rawSize = (w: 0, h: 0)
    private var rawOrient: UInt32 = CGImagePropertyOrientation.up.rawValue
    private var maxSize = 1920
    private var bitrate = 8_000_000
    private var fps = 30
    private var lastFrame: CMTime = .invalid
    private var forceKey = true
    private var sentConfig: Data?
    private var inflight = 0 // bytes handed to the socket not yet sent
    private var rx = Data()
    private var head = 0
    private static let maxPayload = 32 * 1024 * 1024 // same wire limit as Mirror
    private var active = false // this broadcast's session is current; its old callbacks are dropped
    private var finished = false // this broadcast ended: its encoder was released; nothing runs again
    private var started = false
    private var acked = false // the app answered: it has the screen
    private var wanted = false // a computer or phone watches: encode
    // Landscape (an iPad, mostly): iOS hands the frames upright as in portrait, with how the device
    // is held beside them. Scaled down to the size we send, then turned, so the computer gets the
    // picture the right way up (and the extension stays inside its 50 MB).
    private var scaler: VTPixelTransferSession?
    private var rotator: VTPixelRotationSession?
    private var scaledPool: CVPixelBufferPool?
    private var turnedPool: CVPixelBufferPool?
    private struct PoolKey: Equatable {
        let width: Int
        let height: Int
        let format: OSType
        let rotation: CFString
    }
    private var poolKey: PoolKey?

    override func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {
        let c = NWConnection(host: "127.0.0.1", port: 47832, using: .tcp)
        q.sync {
            // A broadcast is a session of its own: none of the old one's state (its ack, its
            // deadline, its connection) carries over, and once it is replaced its callbacks are
            // dropped by the `active` and `conn === c` checks below.
            active = true
            finished = false
            started = false
            acked = false
            wanted = false
            rx = Data()
            head = 0
            inflight = 0
            lastFrame = .invalid
            forceKey = true
            sentConfig = nil
            rawSize = (0, 0)
            rawOrient = CGImagePropertyOrientation.up.rawValue
            releaseSession() // a restart starts from a clean encoder, never the old one
            conn?.cancel()
            conn = c
            c.stateUpdateHandler = { [weak self] st in
                guard let self = self, self.active, self.conn === c else { return }
                switch st {
                case .ready:
                    self.started = true
                    self.read(c)
                    self.q.asyncAfter(deadline: .now() + 5) { [weak self] in
                        guard let self = self, self.active, self.conn === c, !self.acked else { return }
                        self.end(4, tr("Open TwinDesk and connect to a computer, then share the screen again."))
                    }
                case .failed, .waiting:
                    if !self.started {
                        self.end(1, tr("Open TwinDesk and connect to a computer, then share the screen again."))
                    }
                default: break
                }
            }
            c.start(queue: q)
        }
    }

    override func broadcastFinished() {
        q.sync { finish(nil, "") }
    }

    // Ends this broadcast at most once. A callback from a connection or a deadline that is no
    // longer the session's does nothing: after a restart, or after the broadcast already ended.
    // The message is translated where it is written, so every key stays a visible tr literal.
    private func end(_ code: Int, _ message: String) {
        finish(code, message)
    }

    // The one way a broadcast ends: a stop, an error or ReplayKit's own finish. Whichever comes
    // first releases the encoder and closes the connection; the next (a late broadcastFinished
    // after a stop or error, or a callback from an old session) finds it done and does nothing.
    private func finish(_ code: Int?, _ message: String) {
        guard !finished else { return }
        finished = true
        active = false
        if code == nil { send(1, json: ["stopped": 1]) } // the app hears a system-side finish
        releaseSession()
        conn?.cancel()
        conn = nil
        if let code = code {
            finishBroadcastWithError(NSError(domain: "TwinDesk", code: code, userInfo: [NSLocalizedDescriptionKey: message]))
        }
    }

    // Invalidates and forgets the encoder. Each session is released exactly once; a second call
    // finds none, so a late finish cannot invalidate a freed session or the next one's.
    private func releaseSession() {
        guard let s = session else { return }
        session = nil
        // Retire this encoder's generation first: CompleteFrames below can deliver its queued
        // output, and a replacement that fails must leave none of that output admissible.
        encoderGeneration += 1
        VTCompressionSessionCompleteFrames(s, untilPresentationTimeStamp: .invalid)
        VTCompressionSessionInvalidate(s)
        encoderReleases += 1
    }

    override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType) {
        guard sampleBufferType == .video, let raw = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        let orient = (CMGetAttachment(sampleBuffer, key: RPVideoSampleOrientationKey as CFString, attachmentModeOut: nil) as? NSNumber)
            .flatMap { CGImagePropertyOrientation(rawValue: $0.uint32Value) } ?? .up
        q.sync {
            guard active, started else { return }
            // At most `fps`, and never while the socket is backed up (frames dropped, not queued).
            if lastFrame.isValid, CMTimeGetSeconds(CMTimeSubtract(pts, lastFrame)) < 1.0 / Double(fps) - 0.002 { return }
            if inflight > 3 << 20 { forceKey = true; return }
            if !wanted && session != nil {
                // Nobody watches yet: the screen is only sized (hello), nothing encoded. A size
                // change is still tracked -- from the raw buffer's size and orientation, which
                // costs nothing -- so the old encoder ends and the new size is said now, not
                // whenever a watcher happens to arrive. A frame captured before a change that
                // arrives after it carries an earlier timestamp than the change frame and is
                // dropped by the rate check above, so it cannot flip the size back.
                if CVPixelBufferGetWidth(raw) == rawSize.w, CVPixelBufferGetHeight(raw) == rawSize.h,
                   orient.rawValue == rawOrient { return }
            }
            lastFrame = pts
            guard let px = upright(raw, orient) else { return }
            rawSize = (CVPixelBufferGetWidth(raw), CVPixelBufferGetHeight(raw))
            rawOrient = orient.rawValue
            let w = CVPixelBufferGetWidth(px), h = CVPixelBufferGetHeight(px)
            if session == nil || w != srcSize.w || h != srcSize.h { makeSession(w, h) }
            guard let s = session, wanted else { return }
            var props: CFDictionary?
            if forceKey {
                forceKey = false
                props = [kVTEncodeFrameOptionKey_ForceKeyFrame: kCFBooleanTrue] as CFDictionary
            }
            let current = conn
            let gen = encoderGeneration
            VTCompressionSessionEncodeFrame(s, imageBuffer: px, presentationTimeStamp: pts, duration: .invalid,
                                            frameProperties: props, infoFlagsOut: nil) { [weak self] status, _, sb in
                guard status == noErr, let sb = sb, let self = self else { return }
                self.q.async {
                    guard self.active, self.encoderGeneration == gen, let current = current, self.conn === current else { return }
                    self.encoded(sb)
                }
            }
        }
    }

    // ---- turning ----

    private func upright(_ px: CVPixelBuffer, _ o: CGImagePropertyOrientation) -> CVPixelBuffer? {
        let rotation: CFString
        switch o {
        case .left, .leftMirrored: rotation = kVTRotation_CW90
        case .right, .rightMirrored: rotation = kVTRotation_CCW90
        case .down, .downMirrored: rotation = kVTRotation_180
        default: return px // portrait: as it is (the encoder scales it)
        }
        let sw = CVPixelBufferGetWidth(px), sh = CVPixelBufferGetHeight(px)
        let k = maxSize > 0 ? min(1.0, Double(maxSize) / Double(max(sw, sh))) : 1.0
        let w = Int(Double(sw) * k) & ~1, h = Int(Double(sh) * k) & ~1
        let fmt = CVPixelBufferGetPixelFormatType(px)
        let quarter = rotation != kVTRotation_180
        let key = PoolKey(width: w, height: h, format: fmt, rotation: rotation)
        if key != poolKey {
            poolKey = key
            scaledPool = Self.pool(w, h, fmt)
            turnedPool = quarter ? Self.pool(h, w, fmt) : Self.pool(w, h, fmt)
            if scaler == nil { VTPixelTransferSessionCreate(allocator: nil, pixelTransferSessionOut: &scaler) }
            if rotator == nil { VTPixelRotationSessionCreate(nil, &rotator) }
            if let r = rotator { VTSessionSetProperty(r, key: kVTPixelRotationPropertyKey_Rotation, value: rotation) }
        }
        guard let sp = scaledPool, let tp = turnedPool, let s = scaler, let r = rotator else { return px }
        var small: CVPixelBuffer?
        var turned: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, sp, &small)
        CVPixelBufferPoolCreatePixelBuffer(nil, tp, &turned)
        guard let a = small, let b = turned,
              VTPixelTransferSessionTransferImage(s, from: px, to: a) == noErr,
              VTPixelRotationSessionRotateImage(r, a, b) == noErr else { return px }
        return b
    }

    private static func pool(_ w: Int, _ h: Int, _ fmt: OSType) -> CVPixelBufferPool? {
        var p: CVPixelBufferPool?
        let attrs: [String: Any] = [kCVPixelBufferWidthKey as String: w, kCVPixelBufferHeightKey as String: h,
                                    kCVPixelBufferPixelFormatTypeKey as String: fmt, kCVPixelBufferIOSurfacePropertiesKey as String: [:]]
        CVPixelBufferPoolCreate(nil, [kCVPixelBufferPoolMinimumBufferCountKey as String: 2] as CFDictionary, attrs as CFDictionary, &p)
        return p
    }

    // ---- encoding ----

    private func makeSession(_ w: Int, _ h: Int) {
        releaseSession()
        srcSize = (w, h)
        // The long side at most maxSize, even sizes (the encoder wants them).
        let k = maxSize > 0 ? min(1.0, Double(maxSize) / Double(max(w, h))) : 1.0
        let tw = Int(Double(w) * k) & ~1, th = Int(Double(h) * k) & ~1
        var s: VTCompressionSession?
        let spec = [kVTVideoEncoderSpecification_EnableLowLatencyRateControl: kCFBooleanTrue] as CFDictionary
        guard VTCompressionSessionCreate(allocator: nil, width: Int32(tw), height: Int32(th), codecType: kCMVideoCodecType_H264,
                                         encoderSpecification: spec, imageBufferAttributes: nil, compressedDataAllocator: nil,
                                         outputCallback: nil, refcon: nil, compressionSessionOut: &s) == noErr, let s = s else {
            // Without low-latency rate control (older phones).
            var s2: VTCompressionSession?
            guard VTCompressionSessionCreate(allocator: nil, width: Int32(tw), height: Int32(th), codecType: kCMVideoCodecType_H264,
                                             encoderSpecification: nil, imageBufferAttributes: nil, compressedDataAllocator: nil,
                                             outputCallback: nil, refcon: nil, compressionSessionOut: &s2) == noErr, let s2 = s2 else { return }
            configure(s2, tw, th)
            return
        }
        configure(s, tw, th)
    }

    private func configure(_ s: VTCompressionSession, _ w: Int, _ h: Int) {
        VTSessionSetProperty(s, key: kVTCompressionPropertyKey_RealTime, value: kCFBooleanTrue)
        VTSessionSetProperty(s, key: kVTCompressionPropertyKey_ProfileLevel, value: kVTProfileLevel_H264_High_AutoLevel)
        VTSessionSetProperty(s, key: kVTCompressionPropertyKey_AllowFrameReordering, value: kCFBooleanFalse)
        VTSessionSetProperty(s, key: kVTCompressionPropertyKey_AverageBitRate, value: bitrate as CFNumber)
        VTSessionSetProperty(s, key: kVTCompressionPropertyKey_MaxKeyFrameInterval, value: (fps * 4) as CFNumber)
        VTSessionSetProperty(s, key: kVTCompressionPropertyKey_ExpectedFrameRate, value: fps as CFNumber)
        VTCompressionSessionPrepareToEncodeFrames(s)
        session = s
        size = (w, h)
        forceKey = true
        sentConfig = nil
        // The session packet: the picture's size (top bit set).
        var head = Data(count: 12)
        head[0] = 0x80
        head.replaceSubrange(4..<8, with: be32(UInt32(w)))
        head.replaceSubrange(8..<12, with: be32(UInt32(h)))
        send(2, head)
        send(1, json: ["hello": 1, "w": w, "h": h, "sw": srcSize.w, "sh": srcSize.h])
    }

    private func encoded(_ sb: CMSampleBuffer) {
        guard let block = CMSampleBufferGetDataBuffer(sb) else { return }
        let attachments = CMSampleBufferGetSampleAttachmentsArray(sb, createIfNecessary: false) as? [[CFString: Any]]
        let key = !(attachments?.first?[kCMSampleAttachmentKey_NotSync] as? Bool ?? false)
        let pts = CMSampleBufferGetPresentationTimeStamp(sb)
        let us = UInt64(max(0, CMTimeGetSeconds(pts) * 1_000_000))
        if key, let fmt = CMSampleBufferGetFormatDescription(sb) {
            // SPS and PPS as their own config packet whenever they change.
            var cfg = Data()
            var count = 0
            CMVideoFormatDescriptionGetH264ParameterSetAtIndex(fmt, parameterSetIndex: 0, parameterSetPointerOut: nil, parameterSetSizeOut: nil,
                                                               parameterSetCountOut: &count, nalUnitHeaderLengthOut: nil)
            for i in 0..<count {
                var p: UnsafePointer<UInt8>?
                var n = 0
                if CMVideoFormatDescriptionGetH264ParameterSetAtIndex(fmt, parameterSetIndex: i, parameterSetPointerOut: &p, parameterSetSizeOut: &n,
                                                                      parameterSetCountOut: nil, nalUnitHeaderLengthOut: nil) == noErr, let p = p {
                    cfg.append(contentsOf: [0, 0, 0, 1])
                    cfg.append(p, count: n)
                }
            }
            if !cfg.isEmpty && cfg != sentConfig {
                sentConfig = cfg
                packet(flags: 1 << 62, pts: 0, cfg)
            }
        }
        if let frame = Self.videoFrame(block, key: key, pts: us) { sendFrame(frame) }
    }

    // AVCC lengths and Annex B start codes both occupy four bytes. Copy even a
    // segmented block directly into its final wire offset, then replace lengths in place.
    static func videoFrame(_ block: CMBlockBuffer, key: Bool, pts: UInt64) -> Data? {
        let len = CMBlockBufferGetDataLength(block)
        guard len > 0, len <= maxPayload - 12 else { return nil }
        var frame = Data(count: 17 + len)
        let valid = frame.withUnsafeMutableBytes { (bytes: UnsafeMutableRawBufferPointer) -> Bool in
            bytes[0] = 2
            bytes.storeBytes(of: UInt32(len + 12).bigEndian, toByteOffset: 1, as: UInt32.self)
            let v = (key ? UInt64(1) << 61 : 0) | (pts & ((1 << 61) - 1))
            bytes.storeBytes(of: v.bigEndian, toByteOffset: 5, as: UInt64.self)
            bytes.storeBytes(of: UInt32(len).bigEndian, toByteOffset: 13, as: UInt32.self)
            guard CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: len,
                                             destination: bytes.baseAddress! + 17) == noErr else { return false }
            var off = 17
            while off < bytes.count {
                guard bytes.count - off >= 4 else { return false }
                let n = Int(UInt32(bigEndian: bytes.loadUnaligned(fromByteOffset: off, as: UInt32.self)))
                guard n > 0, n <= bytes.count - off - 4 else { return false }
                bytes.storeBytes(of: UInt32(1).bigEndian, toByteOffset: off, as: UInt32.self)
                off += 4 + n
            }
            return true
        }
        return valid ? frame : nil
    }

    private func packet(flags: UInt64, pts: UInt64, _ data: Data) {
        var h = Data(count: 12)
        let v = flags | (pts & ((1 << 61) - 1))
        for i in 0..<8 { h[i] = UInt8(truncatingIfNeeded: v >> (56 - 8 * UInt64(i))) }
        h.replaceSubrange(8..<12, with: be32(UInt32(data.count)))
        send(2, h + data)
    }

    // ---- to and from the app ----

    private func send(_ type: UInt8, json: [String: Any]) {
        if let d = try? JSONSerialization.data(withJSONObject: json) { send(type, d) }
    }

    private func send(_ type: UInt8, _ payload: Data) {
        var f = Data([type])
        f.append(be32(UInt32(payload.count)))
        f.append(payload)
        sendFrame(f)
    }

    private func sendFrame(_ f: Data) {
        guard let c = conn else { return }
        let n = f.count
        inflight += n
        c.send(content: f, completion: .contentProcessed { [weak self] _ in
            self?.q.async {
                guard let self = self, self.conn === c else { return }
                self.inflight -= n
            }
        })
    }

    private func read(_ c: NWConnection) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, done, err in
            guard let self = self, self.active, self.conn === c else { return }
            if let d = data { self.rx.append(d); self.parse() }
            if done || err != nil {
                self.end(2, tr("TwinDesk stopped sharing the screen."))
                return
            }
            if self.active, self.conn === c { self.read(c) }
        }
    }

    private func parse() {
        while rx.count - head >= 5 {
            let s = head
            let n = Int(rx[s + 1]) << 24 | Int(rx[s + 2]) << 16 | Int(rx[s + 3]) << 8 | Int(rx[s + 4])
            guard n <= Self.maxPayload else { return end(2, tr("TwinDesk stopped sharing the screen.")) }
            guard rx.count - s >= 5 + n else { break }
            let type = rx[s]
            head += 5 + n
            let body = rx[(s + 5)..<head]
            guard type == 1, let m = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] else { continue }
            if m["stop"] != nil {
                end(3, tr("Stopped from the computer."))
                return
            }
            if m["ack"] != nil { acked = true }
            if let w = m["want"] as? Int { wanted = w != 0; if wanted { forceKey = true; sentConfig = nil } }
            if m["sync"] != nil { forceKey = true; sentConfig = nil }
            var changed = false
            if let v = m["maxSize"] as? Int, v >= 0, v != maxSize { maxSize = v; changed = true }
            if let v = m["bitrate"] as? Int, v > 0, v != bitrate { bitrate = min(v, 40_000_000); changed = true }
            if let v = m["fps"] as? Int, v > 0 { fps = min(60, v) }
            if changed, srcSize.w > 0 { makeSession(srcSize.w, srcSize.h) }
            else if m["want"] != nil { forceKey = true; sentConfig = nil }
        }
        if head == rx.count {
            rx.removeAll(keepingCapacity: true)
            head = 0
        } else if head >= 65536 && head * 2 >= rx.count {
            rx.removeSubrange(0..<head)
            head = 0
        }
    }

    private func be32(_ v: UInt32) -> Data { Data([UInt8(v >> 24), UInt8(v >> 16 & 255), UInt8(v >> 8 & 255), UInt8(v & 255)]) }
}

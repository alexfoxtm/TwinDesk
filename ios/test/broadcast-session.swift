// TwinDesk — GPL-3.0, see LICENSE.
// The Broadcast extension's completion/cancel and encoder-lifetime matrix, over loopback sockets
// on macOS: the fixture is the app side, and the extension side is the production SampleHandler
// compiled against a substituted ReplayKit (ios/test/replaykit-stub.swift) that records each
// finishBroadcastWithError per handler. No screen capture, no signing, no device.
// Run from the repository root: python3 ios/test/run-broadcast-session.py
import Foundation
import Network
import ReplayKit
import CoreMedia
import CoreVideo
import VideoToolbox
import Darwin

func tr(_ s: String) -> String { s }

// ---- the fake encoder ----
// Two VideoToolbox calls decide whether an encoder's output is admissible, and the fixture
// substitutes exactly those: creation (which can be made to fail) and frame submission (whose
// completion it can hold). The rest is the production SampleHandler and the real session it
// creates.

// Create attempts to fail before VideoToolbox is asked again.
var fakeCreateFailures = 0
var fakeCreateAttempts = 0
// While set, an encode's completion is held until its session is released; CompleteFrames then
// delivers it, as a real encoder's queued output would arrive.
var fakeHoldEncodes = false
var fakeHeld: [ObjectIdentifier: [() -> Void]] = [:]

typealias CreateFn = @convention(c) (CFAllocator?, Int32, Int32, UInt32, CFDictionary?, CFDictionary?,
                                     CFAllocator?, VTCompressionOutputCallback?, UnsafeMutableRawPointer?,
                                     UnsafeMutablePointer<VTCompressionSession?>) -> OSStatus

func VTCompressionSessionCreate(allocator: CFAllocator?, width: Int32, height: Int32, codecType: UInt32,
                                encoderSpecification: CFDictionary?, imageBufferAttributes: CFDictionary?,
                                compressedDataAllocator: CFAllocator?, outputCallback: VTCompressionOutputCallback?,
                                refcon: UnsafeMutableRawPointer?,
                                compressionSessionOut: UnsafeMutablePointer<VTCompressionSession?>) -> OSStatus {
    fakeCreateAttempts += 1
    if fakeCreateFailures > 0 {
        fakeCreateFailures -= 1
        compressionSessionOut.pointee = nil
        return -1
    }
    guard let sym = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "VTCompressionSessionCreate") else { return -1 }
    return unsafeBitCast(sym, to: CreateFn.self)(allocator, width, height, codecType, encoderSpecification,
                                                imageBufferAttributes, compressedDataAllocator, outputCallback,
                                                refcon, compressionSessionOut)
}

func VTCompressionSessionEncodeFrame(_ session: VTCompressionSession, imageBuffer: CVImageBuffer,
                                     presentationTimeStamp: CMTime, duration: CMTime, frameProperties: CFDictionary?,
                                     infoFlagsOut: UnsafeMutablePointer<VTEncodeInfoFlags>?,
                                     outputHandler: @escaping (OSStatus, VTEncodeInfoFlags, CMSampleBuffer?) -> Void) -> OSStatus {
    let sb = encodedSample(presentationTimeStamp)
    if fakeHoldEncodes {
        fakeHeld[ObjectIdentifier(session), default: []].append { outputHandler(noErr, [], sb) }
    } else {
        outputHandler(noErr, [], sb)
    }
    return noErr
}

func VTCompressionSessionCompleteFrames(_ session: VTCompressionSession,
                                        untilPresentationTimeStamp: CMTime) -> OSStatus {
    // Every encode went to the fake, so the real session has nothing to finish: this only
    // delivers what the fake holds, inside releaseSession, before any replacement is attempted.
    for deliver in fakeHeld.removeValue(forKey: ObjectIdentifier(session)) ?? [] { deliver() }
    return noErr
}

// One synthetic compressed keyframe: a real H.264 format description (SPS/PPS) and one AVCC NAL,
// so the handler's own packet builder runs exactly as it does on a device.
func encodedSample(_ pts: CMTime) -> CMSampleBuffer? {
    let sps: [UInt8] = [0x67, 0x42, 0x00, 0x0a, 0xf8, 0x41, 0xa2]
    let pps: [UInt8] = [0x68, 0xce, 0x38, 0x80]
    var fd: CMFormatDescription?
    let made = sps.withUnsafeBufferPointer { sp in
        pps.withUnsafeBufferPointer { pp -> OSStatus in
            var ptrs: [UnsafePointer<UInt8>] = [sp.baseAddress!, pp.baseAddress!]
            var sizes: [Int] = [sps.count, pps.count]
            return CMVideoFormatDescriptionCreateFromH264ParameterSets(allocator: nil, parameterSetCount: 2,
                                                                      parameterSetPointers: &ptrs, parameterSetSizes: &sizes,
                                                                      nalUnitHeaderLength: 4, formatDescriptionOut: &fd)
        }
    }
    guard made == noErr, let fd else { return nil }
    let avcc = Data([0, 0, 0, 4, 0x65, 0x11, 0x22, 0x33])
    var bb: CMBlockBuffer?
    guard CMBlockBufferCreateWithMemoryBlock(allocator: kCFAllocatorDefault, memoryBlock: nil,
                                            blockLength: avcc.count, blockAllocator: kCFAllocatorDefault,
                                            customBlockSource: nil, offsetToData: 0, dataLength: avcc.count,
                                            flags: 0, blockBufferOut: &bb) == noErr, let bb else { return nil }
    let copied = avcc.withUnsafeBytes {
        CMBlockBufferReplaceDataBytes(with: $0.baseAddress!, blockBuffer: bb, offsetIntoDestination: 0,
                                      dataLength: avcc.count)
    }
    guard copied == noErr else { return nil }
    var timing = CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: pts, decodeTimeStamp: .invalid)
    var size = avcc.count
    var sb: CMSampleBuffer?
    guard CMSampleBufferCreateReady(allocator: nil, dataBuffer: bb, formatDescription: fd, sampleCount: 1,
                                    sampleTimingEntryCount: 1, sampleTimingArray: &timing,
                                    sampleSizeEntryCount: 1, sampleSizeArray: &size,
                                    sampleBufferOut: &sb) == noErr else { return nil }
    return sb
}

@main
struct BroadcastSessionFixture {
    static func frame(_ type: UInt8, _ payload: Data) -> Data {
        var d = Data([type])
        let n = UInt32(payload.count)
        d.append(contentsOf: [UInt8(n >> 24), UInt8(n >> 16 & 255), UInt8(n >> 8 & 255), UInt8(n & 255)])
        d.append(payload)
        return d
    }

    static func json(_ m: [String: Any]) -> Data {
        (try? JSONSerialization.data(withJSONObject: m)) ?? Data()
    }

    // One synthetic video frame (no screen capture): a small BGRA image at a given timestamp,
    // which the extension sizes and encodes as it would a real one.
    static func videoFrame(_ pts: Int64, _ w: Int = 64, _ h: Int = 48) -> CMSampleBuffer? {
        var pb: CVPixelBuffer?
        guard CVPixelBufferCreate(nil, w, h, kCVPixelFormatType_32BGRA, nil, &pb) == kCVReturnSuccess, let pb else { return nil }
        var fd: CMVideoFormatDescription?
        guard CMVideoFormatDescriptionCreateForImageBuffer(allocator: nil, imageBuffer: pb, formatDescriptionOut: &fd) == noErr, let fd else { return nil }
        var timing = CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: CMTime(value: pts, timescale: 30), decodeTimeStamp: .invalid)
        var sb: CMSampleBuffer?
        guard CMSampleBufferCreateForImageBuffer(allocator: nil, imageBuffer: pb, dataReady: true, makeDataReadyCallback: nil,
                                                 refcon: nil, formatDescription: fd, sampleTiming: &timing, sampleBufferOut: &sb) == noErr else { return nil }
        return sb
    }

    // The app's side of 127.0.0.1:47832: accepts the extension, sends what the app sends and counts
    // the stopped frames the extension sends back.
    final class AppPeer {
        private let queue = DispatchQueue(label: "td.fixture.app")
        private let lock = NSLock()
        private var listener: NWListener?
        private var stored: [NWConnection] = []
        private var buffers: [ObjectIdentifier: Data] = [:]
        private var closedConns: Set<ObjectIdentifier> = []
        private var stoppedCount = 0
        private var packetCount = 0
        private var helloSizes: [[Int]] = []
        private var eventLog: [String] = [] // "hello" / "pkt", wire order, all connections
        private var isReady = false

        var ready: Bool { lock.lock(); defer { lock.unlock() }; return isReady }
        var conns: [NWConnection] { lock.lock(); defer { lock.unlock() }; return stored }
        var stopped: Int { lock.lock(); defer { lock.unlock() }; return stoppedCount }
        var packets: Int { lock.lock(); defer { lock.unlock() }; return packetCount }
        var hellos: [[Int]] { lock.lock(); defer { lock.unlock() }; return helloSizes }
        var events: [String] { lock.lock(); defer { lock.unlock() }; return eventLog }
        func isClosed(_ c: NWConnection) -> Bool {
            lock.lock(); defer { lock.unlock() }; return closedConns.contains(ObjectIdentifier(c))
        }

        func start() throws {
            let params = NWParameters.tcp
            params.allowLocalEndpointReuse = true
            let l = try NWListener(using: params, on: 47832)
            l.stateUpdateHandler = { [weak self] st in
                guard let self, case .ready = st else { return }
                self.lock.lock(); self.isReady = true; self.lock.unlock()
            }
            l.newConnectionHandler = { [weak self] c in
                guard let self else { return }
                c.start(queue: self.queue)
                self.lock.lock(); self.stored.append(c); self.lock.unlock()
                self.receive(c)
            }
            l.start(queue: queue)
            listener = l
        }

        func send(_ m: [String: Any], on c: NWConnection) {
            c.send(content: frame(1, json(m)), completion: .contentProcessed { _ in })
        }

        func close(_ c: NWConnection) { c.cancel() }

        private func receive(_ c: NWConnection) {
            c.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] d, _, done, err in
                guard let self else { return }
                if let d, !d.isEmpty { self.parse(d, from: c) }
                if done || err != nil {
                    self.lock.lock(); self.closedConns.insert(ObjectIdentifier(c)); self.lock.unlock()
                    return
                }
                self.receive(c)
            }
        }

        private func parse(_ data: Data, from c: NWConnection) {
            lock.lock()
            defer { lock.unlock() }
            var buf = buffers[ObjectIdentifier(c)] ?? Data()
            buf.append(data)
            while buf.count >= 5 {
                let n = Int(buf[buf.startIndex + 1]) << 24 | Int(buf[buf.startIndex + 2]) << 16
                    | Int(buf[buf.startIndex + 3]) << 8 | Int(buf[buf.startIndex + 4])
                guard buf.count >= 5 + n else { break }
                let type = buf[buf.startIndex]
                let body = buf.subdata(in: 5..<(5 + n))
                buf = buf.subdata(in: (5 + n)..<buf.endIndex)
                if type == 1, let m = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any],
                   m["stopped"] != nil { stoppedCount += 1 }
                if type == 1, let m = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any],
                   m["hello"] != nil {
                    helloSizes.append([m["w"] as? Int ?? -1, m["h"] as? Int ?? -1, m["sw"] as? Int ?? -1, m["sh"] as? Int ?? -1])
                    eventLog.append("hello")
                }
                if type == 2 { packetCount += 1; eventLog.append("pkt") }
            }
            buffers[ObjectIdentifier(c)] = buf
        }
    }

    static func main() {
        var failures = 0
        func check(_ ok: Bool, _ name: String) {
            if ok { return }
            failures += 1
            FileHandle.standardError.write(Data("fail: \(name)\n".utf8))
        }
        func wait(_ seconds: TimeInterval, _ cond: () -> Bool) -> Bool {
            let deadline = Date().addingTimeInterval(seconds)
            while Date() < deadline {
                if cond() { return true }
                Thread.sleep(forTimeInterval: 0.02)
            }
            return cond()
        }

        // A non-aligned second NAL and a PTS with flag bits set exercise the full
        // wire layout. A truncated NAL must never emit a partial frame.
        if let sb = encodedSample(.zero), let block = CMSampleBufferGetDataBuffer(sb) {
            func framed(_ avcc: [UInt8]) -> Data? {
                let result = avcc.withUnsafeBytes {
                    CMBlockBufferReplaceDataBytes(with: $0.baseAddress!, blockBuffer: block,
                                                  offsetIntoDestination: 0, dataLength: avcc.count)
                }
                precondition(result == noErr)
                return SampleHandler.videoFrame(block, key: true, pts: 0xE102030405060708)
            }
            check(CMBlockBufferAppendMemoryBlock(block, memoryBlock: nil, length: 3,
                  blockAllocator: kCFAllocatorDefault, customBlockSource: nil, offsetToData: 0,
                  dataLength: 3, flags: 0) == noErr, "extend AVCC block")
            let wire = framed([0, 0, 0, 1, 0x06, 0, 0, 0, 2, 0x65, 0x33])
            check(wire == frame(2, Data([0x21, 2, 3, 4, 5, 6, 7, 8, 0, 0, 0, 11,
                                        0, 0, 0, 1, 0x06, 0, 0, 0, 1, 0x65, 0x33])), "IDR wire bytes")
            check(framed([0, 0, 0, 1, 0x06, 0, 0, 0, 3, 0x65, 0x33]) == nil, "truncated AVCC")
        } else { check(false, "create AVCC block") }

        let app = AppPeer()
        do { try app.start() } catch {
            FileHandle.standardError.write(Data("broadcast-session: cannot listen on 47832: \(error)\n".utf8))
            exit(1)
        }
        check(wait(3) { app.ready }, "the fixture listens on 47832")

        // Kept alive for the run: the recorder keys on the handler, and a freed one's address can
        // be reused by the next, merging two sessions' recordings.
        var keepers: [SampleHandler] = []
        func handler() -> SampleHandler {
            let h = SampleHandler()
            keepers.append(h)
            return h
        }
        func start(_ h: SampleHandler) { h.broadcastStarted(withSetupInfo: nil) }
        func settle() { Thread.sleep(forTimeInterval: 0.3) }
        func ends(_ h: SampleHandler) -> [String] { RPRecorder.shared.ends(h) }

        // Turns the encoder on and proves it encoded: the app asks to watch, the extension gets
        // synthetic frames, and the app receives their packets. Retried, because `want` and the
        // frame cross different queues.
        func turnOn(_ h: SampleHandler, _ c: NWConnection) -> Bool {
            let before = app.packets
            app.send(["want": 1], on: c)
            for i in 0..<10 {
                Thread.sleep(forTimeInterval: 0.1)
                guard let f = videoFrame(Int64(i + 1)) else { return false }
                h.processSampleBuffer(f, with: .video)
                if wait(0.3, { app.packets > before }) { return true }
            }
            return app.packets > before
        }

        // A. A finish, then a stale callback from the same connection.
        do {
            let h = handler()
            start(h)
            check(wait(2) { app.conns.count == 1 }, "A: the extension connects")
            settle()
            let c = app.conns[0]
            app.send(["stop": 1], on: c)
            check(wait(2) { ends(h).count == 1 }, "A: the app's stop finishes the broadcast")
            app.close(c) // the pending read answers after the finish
            Thread.sleep(forTimeInterval: 0.5)
            check(ends(h) == ["TwinDesk/3"], "A: after a finish, a stale read adds nothing: \(ends(h))")
            h.broadcastFinished()
        }

        // B. A clean cancel, then a stale callback.
        do {
            let h = handler()
            start(h)
            check(wait(2) { app.conns.count == 2 }, "B: the extension connects")
            settle()
            h.broadcastFinished()
            Thread.sleep(forTimeInterval: 0.5)
            check(ends(h).isEmpty, "B: after a cancel, a stale read finishes nothing: \(ends(h))")
        }

        // C. A restart (a new session), then a callback from the old one; cleanup stays per session.
        do {
            let h = handler()
            start(h)
            check(wait(2) { app.conns.count == 3 }, "C: the first session connects")
            settle()
            let old = app.conns[2]
            start(h)
            check(wait(2) { app.conns.count == 4 }, "C: the restarted session connects")
            settle()
            let new = app.conns[3]
            app.close(old)
            Thread.sleep(forTimeInterval: 0.5)
            check(ends(h).isEmpty, "C: the old connection's callback does not finish the new session: \(ends(h))")
            h.broadcastFinished()
            check(wait(1) { app.isClosed(new) }, "C: the new session's own cancel still closes its connection")
            check(ends(h).isEmpty, "C: neither connection finished the broadcast with an error")
        }

        // D. A callback carrying an error.
        do {
            let h = handler()
            start(h)
            check(wait(2) { app.conns.count == 5 }, "D: the extension connects")
            settle()
            app.close(app.conns[4])
            check(wait(2) { ends(h) == ["TwinDesk/2"] }, "D: the connection error finishes once: \(ends(h))")
            h.broadcastFinished()
            Thread.sleep(forTimeInterval: 0.3)
            check(ends(h) == ["TwinDesk/2"], "D: the cancel after it adds nothing")
        }

        // E. A restart's ack state is its own: the old session's ack must not silence (nor the old
        // deadline fire) the new session's 5 s deadline, which finishes it once.
        do {
            let h = handler()
            start(h)
            check(wait(2) { app.conns.count == 6 }, "E: the first session connects")
            settle()
            app.send(["ack": 1], on: app.conns[5])
            Thread.sleep(forTimeInterval: 0.2)
            start(h)
            check(wait(2) { app.conns.count == 7 }, "E: the restarted session connects")
            _ = wait(6) { !ends(h).isEmpty }
            Thread.sleep(forTimeInterval: 0.3)
            check(ends(h) == ["TwinDesk/4"], "E: a restart has its own ack deadline, once: \(ends(h))")
            h.broadcastFinished()
        }

        // F. The app's stop releases the encoder once; a late broadcastFinished does no work again.
        do {
            let h = handler()
            start(h)
            check(wait(2) { app.conns.count == 8 }, "F: the extension connects")
            settle()
            let c = app.conns[7]
            check(turnOn(h, c), "F: the encoder encodes a frame")
            let released = h.encoderReleases
            let stopped = app.stopped
            app.send(["stop": 1], on: c)
            check(wait(2) { ends(h) == ["TwinDesk/3"] }, "F: the app's stop finishes the broadcast")
            check(wait(2) { h.encoderReleases == released + 1 }, "F: the stop releases the encoder once: \(h.encoderReleases - released)")
            h.broadcastFinished()
            Thread.sleep(forTimeInterval: 0.3)
            check(h.encoderReleases == released + 1, "F: the late broadcastFinished releases nothing again")
            check(app.stopped == stopped, "F: the late broadcastFinished sends no stopped frame")
        }

        // G. A connection error releases the encoder once too; the late finish adds nothing.
        do {
            let h = handler()
            start(h)
            check(wait(2) { app.conns.count == 9 }, "G: the extension connects")
            settle()
            let c = app.conns[8]
            check(turnOn(h, c), "G: the encoder encodes a frame")
            let released = h.encoderReleases
            app.close(c)
            check(wait(2) { ends(h) == ["TwinDesk/2"] }, "G: the connection error finishes once")
            check(wait(2) { h.encoderReleases == released + 1 }, "G: the error releases the encoder once")
            h.broadcastFinished()
            Thread.sleep(forTimeInterval: 0.3)
            check(h.encoderReleases == released + 1, "G: the late broadcastFinished releases nothing again")
            check(ends(h) == ["TwinDesk/2"], "G: and finishes nothing again")
        }

        // H. After a finish, the same instance starts clean: a new session, released once by its
        // own stop, with the old finish unable to touch it.
        do {
            let h = handler()
            start(h)
            check(wait(2) { app.conns.count == 10 }, "H: the first session connects")
            settle()
            check(turnOn(h, app.conns[9]), "H: the first encoder encodes")
            let first = h.encoderReleases
            h.broadcastFinished()
            check(wait(2) { h.encoderReleases == first + 1 }, "H: the cancel releases it once")
            start(h)
            check(wait(2) { app.conns.count == 11 }, "H: the restarted session connects")
            settle()
            check(turnOn(h, app.conns[10]), "H: the new instance encodes")
            let second = h.encoderReleases
            app.send(["stop": 1], on: app.conns[10])
            check(wait(2) { ends(h) == ["TwinDesk/3"] }, "H: its own stop finishes it")
            check(wait(2) { h.encoderReleases == second + 1 }, "H: its own stop releases once")
            h.broadcastFinished()
            Thread.sleep(forTimeInterval: 0.3)
            check(h.encoderReleases == second + 1, "H: the late finish adds nothing")
        }

        // I. A resolution change in the same session: the old encoder ends exactly once, exactly
        // one new encoder starts (one hello, at the new size), and a frame captured before the
        // change that arrives after it does nothing -- while the new encoder keeps encoding.
        do {
            let base = app.conns.count
            let h = handler()
            start(h)
            check(wait(2) { app.conns.count == base + 1 }, "I: the extension connects")
            settle()
            let c = app.conns[base]
            let hello0 = app.hellos.count
            check(turnOn(h, c), "I: the first size encodes")
            check(wait(1) { app.hellos.count == hello0 + 1 }, "I: one hello for the first size: \(app.hellos.count - hello0)")
            check(app.hellos.last == [64, 48, 64, 48], "I: the first hello carries the first size: \(app.hellos.last ?? [])")
            let relA = h.encoderReleases
            let pk1 = app.packets
            var bOk = false
            for i in 20...27 {
                if let f = videoFrame(Int64(i), 96, 64) { h.processSampleBuffer(f, with: .video) }
                if wait(0.3, { app.hellos.count == hello0 + 2 && app.packets > pk1 }) { bOk = true; break }
            }
            check(bOk, "I: the new size encodes")
            Thread.sleep(forTimeInterval: 0.4)
            check(app.hellos.count == hello0 + 2, "I: exactly one new hello for the new size: \(app.hellos.count - hello0)")
            check(app.hellos.last == [96, 64, 96, 64], "I: the new hello carries the new size: \(app.hellos.last ?? [])")
            check(h.encoderReleases == relA + 1, "I: the change releases the old encoder exactly once: \(h.encoderReleases - relA)")
            let pkB = app.packets, relB = h.encoderReleases, helloB = app.hellos.count
            // A frame captured before the change (pts 5, before the new size's 20+) delivered
            // after it: it must not end the new encoder, start another, or send a packet.
            if let f = videoFrame(5) { h.processSampleBuffer(f, with: .video) }
            Thread.sleep(forTimeInterval: 0.4)
            check(h.encoderReleases == relB, "I: a late old-size frame releases nothing")
            check(app.hellos.count == helloB, "I: a late old-size frame starts no encoder")
            check(app.packets == pkB, "I: a late old-size frame sends no packet")
            let pk2 = app.packets
            var stillOk = false
            for i in 30...37 {
                if let f = videoFrame(Int64(i), 96, 64) { h.processSampleBuffer(f, with: .video) }
                if wait(0.3, { app.packets > pk2 }) { stillOk = true; break }
            }
            check(stillOk, "I: the new encoder keeps encoding after the late frame")
            check(h.encoderReleases == relB, "I: and still no second release")
            h.broadcastFinished()
            check(wait(1) { h.encoderReleases == relB + 1 }, "I: the finish releases the new encoder once")
        }

        // J. A late encoded frame from the old encoder: an old-size frame is submitted, then the
        // size changes before its completion lands. Its packet (config + frame) must not be sent
        // under the new hello -- only the new keyframe's config and frame follow that hello.
        do {
            let base = app.conns.count
            let event0 = app.events.count
            let h = handler()
            start(h)
            check(wait(2) { app.conns.count == base + 1 }, "J: the extension connects")
            settle()
            let c = app.conns[base]
            app.send(["want": 1], on: c)
            Thread.sleep(forTimeInterval: 0.2)
            if let f = videoFrame(1) { h.processSampleBuffer(f, with: .video) }
            if let f = videoFrame(10, 96, 64) { h.processSampleBuffer(f, with: .video) }
            func afterLastHello() -> Int {
                let ev = Array(app.events[event0...])
                guard let last = ev.lastIndex(of: "hello") else { return -1 }
                return ev[(last + 1)...].filter { $0 == "pkt" }.count
            }
            check(wait(2) { afterLastHello() >= 2 }, "J: the new encoder's keyframe arrives: \(afterLastHello())")
            Thread.sleep(forTimeInterval: 0.4)
            check(Array(app.events[event0...]).filter { $0 == "hello" }.count == 2, "J: exactly two hellos: \(app.events[event0...])")
            check(afterLastHello() == 2, "J: only the new keyframe's config and frame follow the new hello: \(afterLastHello())")
            check(h.encoderReleases == 1, "J: the change released the old encoder once: \(h.encoderReleases)")
            h.broadcastFinished()
            check(wait(1) { h.encoderReleases == 2 }, "J: the finish releases the new encoder once")
        }

        // K. A resolution change while nobody watches (sizing only): it still ends the old
        // encoder once and says the new size once; the same size again does nothing, and the
        // resized encoder encodes once a watcher arrives.
        do {
            let base = app.conns.count
            let h = handler()
            start(h)
            check(wait(2) { app.conns.count == base + 1 }, "K: the extension connects")
            settle()
            let c = app.conns[base]
            let hello0 = app.hellos.count
            if let f = videoFrame(1) { h.processSampleBuffer(f, with: .video) }
            check(wait(1) { app.hellos.count == hello0 + 1 }, "K: the first size is sized while unwatched")
            let relA = h.encoderReleases
            if let f = videoFrame(2) { h.processSampleBuffer(f, with: .video) }
            Thread.sleep(forTimeInterval: 0.3)
            check(app.hellos.count == hello0 + 1 && h.encoderReleases == relA, "K: the same size again while unwatched does nothing")
            if let f = videoFrame(10, 96, 64) { h.processSampleBuffer(f, with: .video) }
            check(wait(1) { app.hellos.count == hello0 + 2 }, "K: an unwatched change says the new size once: \(app.hellos.count - hello0)")
            check(app.hellos.last == [96, 64, 96, 64], "K: the unwatched hello carries the new size: \(app.hellos.last ?? [])")
            check(h.encoderReleases == relA + 1, "K: an unwatched change releases the old encoder once: \(h.encoderReleases - relA)")
            let pk0 = app.packets
            app.send(["want": 1], on: c)
            var ok = false
            for i in 20...27 {
                if let f = videoFrame(Int64(i), 96, 64) { h.processSampleBuffer(f, with: .video) }
                if wait(0.3, { app.packets > pk0 }) { ok = true; break }
            }
            check(ok, "K: the resized encoder encodes once watched")
            check(wait(1) { app.hellos.count == hello0 + 2 }, "K: watching starts no second encoder")
            h.broadcastFinished()
        }

        // L. A replacement whose two create attempts both fail: the old encoder is retired
        // before its held output can be delivered, so no stale packet is sent, no encoder is
        // announced, and the next successful retry starts one clean encoder with its own hello.
        do {
            let base = app.conns.count
            let h = handler()
            start(h)
            check(wait(2) { app.conns.count == base + 1 }, "L: the extension connects")
            settle()
            let c = app.conns[base]
            check(turnOn(h, c), "L: the first encoder encodes")
            Thread.sleep(forTimeInterval: 0.3) // let the first keyframe's packets drain before the baseline
            let hello0 = app.hellos.count
            let pk0 = app.packets
            let rel0 = h.encoderReleases
            fakeHoldEncodes = true
            if let f = videoFrame(100) { h.processSampleBuffer(f, with: .video) } // held, not sent
            fakeCreateAttempts = 0
            fakeCreateFailures = 2
            if let f = videoFrame(101, 96, 64) { h.processSampleBuffer(f, with: .video) } // release flushes it, both creates fail
            Thread.sleep(forTimeInterval: 0.4)
            check(fakeCreateAttempts == 2, "L: both create attempts were made: \(fakeCreateAttempts)")
            check(app.packets == pk0, "L: a failed replacement sends no stale old-encoder output: \(app.packets - pk0)")
            check(app.hellos.count == hello0, "L: a failed replacement announces no encoder: \(app.hellos.count - hello0)")
            check(h.encoderReleases == rel0 + 1, "L: a failed replacement releases the old encoder once: \(h.encoderReleases - rel0)")
            fakeHoldEncodes = false
            let pk1 = app.packets
            var retryOk = false
            for i in 110...117 {
                if let f = videoFrame(Int64(i), 96, 64) { h.processSampleBuffer(f, with: .video) }
                if wait(0.3, { app.hellos.count == hello0 + 1 && app.packets > pk1 }) { retryOk = true; break }
            }
            check(retryOk, "L: the retry starts an encoder and encodes")
            check(app.hellos.count == hello0 + 1, "L: the retry starts exactly one encoder: \(app.hellos.count - hello0)")
            check(app.hellos.last == [96, 64, 96, 64], "L: the retry's hello is the new size: \(app.hellos.last ?? [])")
            h.broadcastFinished()
        }

        if failures != 0 {
            FileHandle.standardError.write(Data("broadcast-session: \(failures) failed\n".utf8))
            exit(1)
        }
        print("broadcast-session: completion and cancel are per session; stale callbacks change nothing; the encoder is released once; a size change ends the old encoder and starts exactly one new one.")
    }
}

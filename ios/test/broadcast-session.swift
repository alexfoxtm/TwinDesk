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

func tr(_ s: String) -> String { s }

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
    static func videoFrame(_ pts: Int64) -> CMSampleBuffer? {
        var pb: CVPixelBuffer?
        guard CVPixelBufferCreate(nil, 64, 48, kCVPixelFormatType_32BGRA, nil, &pb) == kCVReturnSuccess, let pb else { return nil }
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
        private var isReady = false

        var ready: Bool { lock.lock(); defer { lock.unlock() }; return isReady }
        var conns: [NWConnection] { lock.lock(); defer { lock.unlock() }; return stored }
        var stopped: Int { lock.lock(); defer { lock.unlock() }; return stoppedCount }
        var packets: Int { lock.lock(); defer { lock.unlock() }; return packetCount }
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
                if type == 2 { packetCount += 1 }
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

        if failures != 0 {
            FileHandle.standardError.write(Data("broadcast-session: \(failures) failed\n".utf8))
            exit(1)
        }
        print("broadcast-session: completion and cancel are per session; stale callbacks change nothing; the encoder is released once.")
    }
}

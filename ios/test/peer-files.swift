// TwinDesk — GPL-3.0, see LICENSE.
// Compiled with the production Peer.swift by run-peer-files.py in a disposable directory.
import Foundation

// Controllable URLProtocol so real URLSession.downloadTask exercises Peer's guest GET path,
// including atomic placeholder replacement and concurrent-offer failure isolation.
final class MockPeerURLProtocol: URLProtocol {
    struct StubResponse {
        let status: Int
        let body: Data
        let gate: DispatchSemaphore?
        let onStart: (() -> Void)?
    }

    private static let lock = NSLock()
    private static var routes: [String: StubResponse] = [:]

    static func reset() {
        lock.lock()
        routes.removeAll()
        lock.unlock()
    }

    static func set(_ path: String, status: Int, body: Data = Data(),
                    gate: DispatchSemaphore? = nil, onStart: (() -> Void)? = nil) {
        lock.lock()
        routes[path] = StubResponse(status: status, body: body, gate: gate, onStart: onStart)
        lock.unlock()
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let path = request.url?.path ?? ""
        Self.lock.lock()
        let stub = Self.routes[path]
        Self.lock.unlock()
        guard let stub else {
            let res = HTTPURLResponse(url: request.url!, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: nil)!
            client?.urlProtocol(self, didReceive: res, cacheStoragePolicy: .notAllowed)
            client?.urlProtocolDidFinishLoading(self)
            return
        }
        DispatchQueue.global().async {
            stub.onStart?()
            stub.gate?.wait()
            let res = HTTPURLResponse(url: self.request.url!, statusCode: stub.status, httpVersion: "HTTP/1.1",
                                      headerFields: ["Content-Length": "\(stub.body.count)"])!
            self.client?.urlProtocol(self, didReceive: res, cacheStoragePolicy: .notAllowed)
            if !stub.body.isEmpty {
                self.client?.urlProtocol(self, didLoad: stub.body)
            }
            self.client?.urlProtocolDidFinishLoading(self)
        }
    }

    override func stopLoading() {}
}

@main
struct PeerFilesTests {
    static func drainMain(_ seconds: TimeInterval = 0.05) {
        RunLoop.main.run(until: Date().addingTimeInterval(seconds))
    }

    static func waitUntil(timeout: TimeInterval = 5, _ pred: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if pred() { return true }
            RunLoop.main.run(until: Date().addingTimeInterval(0.01))
        }
        return pred()
    }

    static func freshDir(_ name: String) -> URL {
        let dir = testBase.appendingPathComponent(name, isDirectory: true)
        try? FileManager.default.removeItem(at: dir)
        try! FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        testRoot = dir
        return dir
    }

    static func isRegularFile(_ url: URL) -> Bool {
        var st = stat()
        return lstat(url.path, &st) == 0 && (st.st_mode & S_IFMT) == S_IFREG
    }

    static func isDirectory(_ url: URL) -> Bool {
        var st = stat()
        return lstat(url.path, &st) == 0 && (st.st_mode & S_IFMT) == S_IFDIR
    }

    static func readText(_ url: URL) -> String? {
        guard let d = try? Data(contentsOf: url) else { return nil }
        return String(data: d, encoding: .utf8)
    }

    static var retainedCores: [Core] = []

    static func makeHostPeer() -> (Peer, PeerServer.Ws, String) {
        let core = Core()
        retainedCores.append(core)
        let peer = Peer(core)
        let guestId = "peer-guest-1"
        let token = String(repeating: "b", count: 64)
        let hash = Proto.sha256(Data(token.utf8)).hex
        UserDefaults.standard.set([guestId: ["name": "Guest Phone", "tokenHash": hash, "at": Date().timeIntervalSince1970]], forKey: "peer.guests")
        let ws = PeerServer.Ws(address: "10.0.0.2")
        let hello = encodeJSON(msg(Proto.T.hello, ["v": Proto.version, "id": guestId, "token": token, "name": "Guest Phone", "os": "android"]))!
        peer.wsText(ws, hello)
        precondition(peer.role == "host", "peer should enter host role on valid hello")
        let key = ws.messages.compactMap { ($0["t"] as? String) == "peer.key" ? ($0["key"] as? String) : nil }.last ?? ""
        precondition(!key.isEmpty, "host should issue peer.key")
        ws.clearMessages()
        return (peer, ws, key)
    }

    static func makeGuestPeer() -> (Peer, String) {
        let core = Core()
        retainedCores.append(core)
        let peer = Peer(core)
        let cfg = URLSessionConfiguration.ephemeral
        cfg.protocolClasses = [MockPeerURLProtocol.self]
        peer.link.urlSession = URLSession(configuration: cfg)
        let host = Computer(id: "peer-host-1", name: "Host Phone", os: "android",
                            address: "10.0.0.3", port: 47806,
                            fp: String(repeating: "c", count: 64),
                            token: String(repeating: "d", count: 64),
                            lastSeen: Date().timeIntervalSince1970)
        core.store.putHost(host, Peer.hostsList)
        peer.link.host = host
        peer.link.address = host.address
        peer.linkWelcome(host, [:])
        precondition(waitUntil { peer.role == "guest" }, "peer should enter guest role on linkWelcome")
        let sessionKey = "guest-session-key"
        peer.linkMessage("peer.key", ["key": sessionKey])
        drainMain(0.05)
        peer.link.sent.removeAll()
        return (peer, sessionKey)
    }

    static func sendHostOffer(_ peer: Peer, _ ws: PeerServer.Ws, id: String, rel: String, size: Int64, batch: String = "b1", count: Int = 1) {
        let text = encodeJSON(msg("f.offer", ["id": id, "name": rel, "rel": rel, "size": size, "batch": batch, "count": count, "bytes": size]))!
        peer.wsText(ws, text)
    }

    // 1. Two concurrent offers with identical rel get distinct reserved URLs (photo.jpg, photo 2.jpg),
    //    and failing the second never removes or overwrites the first (host PUT and guest GET).
    static func testDuplicateRelHostAndGuest() {
        // Host (PUT) path
        let hostDir = freshDir("dup-host")
        let (hostPeer, ws, key) = makeHostPeer()

        sendHostOffer(hostPeer, ws, id: "h1", rel: "photo.jpg", size: 5, batch: "hb1", count: 2)
        sendHostOffer(hostPeer, ws, id: "h2", rel: "photo.jpg", size: 6, batch: "hb1", count: 2)

        let p1 = hostDir.appendingPathComponent("photo.jpg")
        let p2 = hostDir.appendingPathComponent("photo 2.jpg")
        precondition(isRegularFile(p1), "first offer must reserve photo.jpg on disk")
        precondition(isRegularFile(p2), "second concurrent offer must reserve photo 2.jpg on disk")

        // Complete first transfer via PUT
        let req1 = PeerServer.Request(method: "PUT", path: "/peer/f/h1", headers: [Peer.header: key], chunks: [Data("first".utf8)])
        hostPeer.request(req1)
        precondition(req1.waitStatus() == 200, "first PUT must succeed")
        precondition(waitUntil { ws.messages.contains { ($0["t"] as? String) == "f.done" && ($0["id"] as? String) == "h1" } },
                     "host must send f.done for h1")
        precondition(readText(p1) == "first", "photo.jpg must contain first payload")

        // Fail second transfer via f.cancel -> must remove ONLY photo 2.jpg and leave photo.jpg untouched
        hostPeer.wsText(ws, encodeJSON(msg("f.cancel", ["id": "h2"]))!)
        drainMain()
        precondition(!FileManager.default.fileExists(atPath: p2.path), "failed second offer must remove its placeholder photo 2.jpg")
        precondition(isRegularFile(p1) && readText(p1) == "first", "failing second offer must never delete or modify photo.jpg")

        // Also verify a subsequent second transfer that succeeds writes to photo 2.jpg without truncating photo.jpg
        sendHostOffer(hostPeer, ws, id: "h3", rel: "photo.jpg", size: 6, batch: "hb2", count: 1)
        precondition(isRegularFile(p2), "new offer for photo.jpg must reserve photo 2.jpg")
        let req3 = PeerServer.Request(method: "PUT", path: "/peer/f/h3", headers: [Peer.header: key], chunks: [Data("second".utf8)])
        hostPeer.request(req3)
        precondition(req3.waitStatus() == 200, "h3 PUT must succeed")
        precondition(waitUntil { ws.messages.contains { ($0["t"] as? String) == "f.done" && ($0["id"] as? String) == "h3" } })
        precondition(readText(p1) == "first", "photo.jpg must stay untouched when h3 finishes")
        precondition(readText(p2) == "second", "photo 2.jpg must contain second payload")
        hostPeer.disconnect()

        // Guest (GET / URLSession.downloadTask) path
        let guestDir = freshDir("dup-guest")
        MockPeerURLProtocol.reset()
        let (guestPeer, _) = makeGuestPeer()

        let g1Start = DispatchSemaphore(value: 0)
        let g2Start = DispatchSemaphore(value: 0)
        let g1Gate = DispatchSemaphore(value: 0)
        let g2Gate = DispatchSemaphore(value: 0)
        MockPeerURLProtocol.set("/peer/f/g1", status: 200, body: Data("alpha".utf8), gate: g1Gate) { g1Start.signal() }
        MockPeerURLProtocol.set("/peer/f/g2", status: 500, body: Data(), gate: g2Gate) { g2Start.signal() }

        guestPeer.linkMessage("f.offer", ["id": "g1", "name": "photo.jpg", "rel": "photo.jpg", "size": 5, "batch": "gb1", "count": 2, "bytes": 10])
        guestPeer.linkMessage("f.offer", ["id": "g2", "name": "photo.jpg", "rel": "photo.jpg", "size": 5, "batch": "gb1", "count": 2, "bytes": 10])

        let gp1 = guestDir.appendingPathComponent("photo.jpg")
        let gp2 = guestDir.appendingPathComponent("photo 2.jpg")
        precondition(waitUntil { isRegularFile(gp1) && isRegularFile(gp2) },
                     "concurrent guest offers must reserve photo.jpg and photo 2.jpg")
        precondition(g1Start.wait(timeout: .now() + 5) == .success)
        precondition(g2Start.wait(timeout: .now() + 5) == .success)

        // Complete g1 first (atomically replacing reserved placeholder), then fail g2
        g1Gate.signal()
        precondition(waitUntil { guestPeer.link.sent.contains { ($0["t"] as? String) == "f.done" && ($0["id"] as? String) == "g1" } },
                     "guest g1 download must succeed and replace reserved placeholder")
        precondition(readText(gp1) == "alpha", "guest photo.jpg must have downloaded payload")

        g2Gate.signal()
        precondition(waitUntil { guestPeer.link.sent.contains { ($0["t"] as? String) == "f.cancel" && ($0["id"] as? String) == "g2" } },
                     "guest g2 failure must send f.cancel")
        drainMain()
        precondition(!FileManager.default.fileExists(atPath: gp2.path), "failed guest g2 must remove photo 2.jpg")
        precondition(isRegularFile(gp1) && readText(gp1) == "alpha", "failed guest g2 must never delete photo.jpg")

        // Verify two concurrent guest offers that BOTH succeed keep both files
        let g3Gate = DispatchSemaphore(value: 0)
        let g4Gate = DispatchSemaphore(value: 0)
        MockPeerURLProtocol.set("/peer/f/g3", status: 200, body: Data("one".utf8), gate: g3Gate)
        MockPeerURLProtocol.set("/peer/f/g4", status: 200, body: Data("two".utf8), gate: g4Gate)
        guestPeer.linkMessage("f.offer", ["id": "g3", "name": "same.txt", "rel": "same.txt", "size": 3, "batch": "gb2", "count": 2, "bytes": 6])
        guestPeer.linkMessage("f.offer", ["id": "g4", "name": "same.txt", "rel": "same.txt", "size": 3, "batch": "gb2", "count": 2, "bytes": 6])
        let s1 = guestDir.appendingPathComponent("same.txt")
        let s2 = guestDir.appendingPathComponent("same 2.txt")
        precondition(waitUntil { isRegularFile(s1) && isRegularFile(s2) })
        g3Gate.signal()
        g4Gate.signal()
        precondition(waitUntil {
            guestPeer.link.sent.contains { ($0["t"] as? String) == "f.done" && ($0["id"] as? String) == "g3" } &&
            guestPeer.link.sent.contains { ($0["t"] as? String) == "f.done" && ($0["id"] as? String) == "g4" }
        })
        precondition(readText(s1) == "one" && readText(s2) == "two", "both concurrent guest files must survive")
        guestPeer.disconnect()
        print("ok: duplicate concurrent offers reserve distinct files and isolate failures (host + guest)")
    }

    // 2. foo followed by foo/bar.txt (and vice versa) never collides or deletes a directory.
    static func testFileAndDirectoryCollisions() {
        // 2A: foo (file) first, then foo/bar.txt
        let dirA = freshDir("collision-file-then-dir")
        let (peerA, wsA, keyA) = makeHostPeer()

        sendHostOffer(peerA, wsA, id: "f-foo", rel: "foo", size: 4, batch: "ba", count: 3)
        sendHostOffer(peerA, wsA, id: "f-sub", rel: "foo/bar.txt", size: 5, batch: "ba", count: 3)
        sendHostOffer(peerA, wsA, id: "f-sub-fail", rel: "foo/fail.txt", size: 4, batch: "ba", count: 3)

        let fooFile = dirA.appendingPathComponent("foo")
        let foo2Dir = dirA.appendingPathComponent("foo 2")
        let subBar = foo2Dir.appendingPathComponent("bar.txt")
        let subFail = foo2Dir.appendingPathComponent("fail.txt")

        precondition(isRegularFile(fooFile), "foo must remain a regular file")
        precondition(isDirectory(foo2Dir), "colliding directory foo must disambiguate to foo 2/")
        precondition(isRegularFile(subBar), "foo/bar.txt must reserve foo 2/bar.txt")
        precondition(isRegularFile(subFail), "foo/fail.txt must reserve foo 2/fail.txt")

        let rFoo = PeerServer.Request(method: "PUT", path: "/peer/f/f-foo", headers: [Peer.header: keyA], chunks: [Data("FILE".utf8)])
        let rSub = PeerServer.Request(method: "PUT", path: "/peer/f/f-sub", headers: [Peer.header: keyA], chunks: [Data("HELLO".utf8)])
        peerA.request(rFoo)
        peerA.request(rSub)
        precondition(rFoo.waitStatus() == 200 && rSub.waitStatus() == 200)
        precondition(waitUntil {
            wsA.messages.contains { ($0["t"] as? String) == "f.done" && ($0["id"] as? String) == "f-foo" } &&
            wsA.messages.contains { ($0["t"] as? String) == "f.done" && ($0["id"] as? String) == "f-sub" }
        })

        // Cancel f-sub-fail: must delete only foo 2/fail.txt, keeping foo and foo 2/bar.txt intact
        peerA.wsText(wsA, encodeJSON(msg("f.cancel", ["id": "f-sub-fail"]))!)
        drainMain()
        precondition(!FileManager.default.fileExists(atPath: subFail.path))
        precondition(isRegularFile(fooFile) && readText(fooFile) == "FILE", "foo must stay intact")
        precondition(isDirectory(foo2Dir) && readText(subBar) == "HELLO", "foo 2/bar.txt must stay intact")

        // Also after foo is already completed (not in inFiles), another foo/baz.txt still disambiguates cleanly
        sendHostOffer(peerA, wsA, id: "f-baz", rel: "foo/baz.txt", size: 3, batch: "ba2", count: 1)
        let subBaz = foo2Dir.appendingPathComponent("baz.txt")
        precondition(isRegularFile(subBaz), "foo/baz.txt after completed foo must reserve foo 2/baz.txt")
        let rBaz = PeerServer.Request(method: "PUT", path: "/peer/f/f-baz", headers: [Peer.header: keyA], chunks: [Data("BAZ".utf8)])
        peerA.request(rBaz)
        precondition(rBaz.waitStatus() == 200)
        precondition(readText(fooFile) == "FILE" && readText(subBaz) == "BAZ")
        peerA.disconnect()

        // 2B: foo/bar.txt (dir) first, then foo (file)
        let dirB = freshDir("collision-dir-then-file")
        let (peerB, wsB, keyB) = makeHostPeer()

        sendHostOffer(peerB, wsB, id: "d-sub", rel: "foo/bar.txt", size: 3, batch: "bb", count: 2)
        sendHostOffer(peerB, wsB, id: "d-foo", rel: "foo", size: 4, batch: "bb", count: 2)

        let fooDir = dirB.appendingPathComponent("foo")
        let barInFoo = fooDir.appendingPathComponent("bar.txt")
        let foo2File = dirB.appendingPathComponent("foo 2")

        precondition(isDirectory(fooDir), "foo/ must stay a directory")
        precondition(isRegularFile(barInFoo), "foo/bar.txt must be reserved inside foo/")
        precondition(isRegularFile(foo2File), "offer for foo when foo/ directory exists must reserve foo 2")

        let rBar = PeerServer.Request(method: "PUT", path: "/peer/f/d-sub", headers: [Peer.header: keyB], chunks: [Data("BAR".utf8)])
        peerB.request(rBar)
        precondition(rBar.waitStatus() == 200)
        precondition(waitUntil { wsB.messages.contains { ($0["t"] as? String) == "f.done" && ($0["id"] as? String) == "d-sub" } })

        // Fail d-foo: must remove ONLY foo 2 and NEVER delete the foo/ directory!
        peerB.wsText(wsB, encodeJSON(msg("f.cancel", ["id": "d-foo"]))!)
        drainMain()
        precondition(!FileManager.default.fileExists(atPath: foo2File.path), "failed d-foo must remove foo 2")
        precondition(isDirectory(fooDir), "failing offer for foo must NEVER delete foo/ directory")
        precondition(isRegularFile(barInFoo) && readText(barInFoo) == "BAR", "foo/bar.txt must remain intact")
        peerB.disconnect()

        print("ok: foo + foo/bar.txt collisions (both orders) never collide or delete directories")
    }

    // 3. NUL byte and control characters in rel next to an existing file terminate cleanly without hanging.
    static func testNulByteAndControlChars() {
        let dir = freshDir("nul-control")
        let existing = dir.appendingPathComponent("existing")
        try! Data("keep-me".utf8).write(to: existing)

        let (peer, ws, key) = makeHostPeer()

        let start = Date()
        sendHostOffer(peer, ws, id: "n1", rel: "existing\0x", size: 4, batch: "bn1", count: 1)
        let elapsed = Date().timeIntervalSince(start)
        precondition(elapsed < 2.0, "NUL-byte offer must terminate immediately without hanging")

        let sanitized = dir.appendingPathComponent("existing_x")
        precondition(isRegularFile(sanitized), "existing\\0x must sanitize to existing_x")
        let req1 = PeerServer.Request(method: "PUT", path: "/peer/f/n1", headers: [Peer.header: key], chunks: [Data("SAFE".utf8)])
        peer.request(req1)
        precondition(req1.waitStatus() == 200)
        precondition(waitUntil { ws.messages.contains { ($0["t"] as? String) == "f.done" && ($0["id"] as? String) == "n1" } })
        precondition(readText(existing) == "keep-me", "existing file must stay untouched")
        precondition(readText(sanitized) == "SAFE", "sanitized file must hold transferred data")

        // Second identical NUL-byte offer must cleanly disambiguate to existing_x 2
        sendHostOffer(peer, ws, id: "n2", rel: "existing\0x", size: 4, batch: "bn2", count: 1)
        let sanitized2 = dir.appendingPathComponent("existing_x 2")
        precondition(isRegularFile(sanitized2), "second existing\\0x offer must reserve existing_x 2")

        // Control characters \u{0001}..\u{001f} and NUL in subdirectory segments
        sendHostOffer(peer, ws, id: "n3", rel: "dir\0a/f\u{0001}\t\n\r\u{001f}.txt", size: 2, batch: "bn3", count: 1)
        let ctrlPath = dir.appendingPathComponent("dir_a").appendingPathComponent("f_____.txt")
        precondition(isRegularFile(ctrlPath), "control chars in directory and filename must be sanitized")

        peer.disconnect()
        print("ok: NUL byte and control characters sanitize cleanly without infinite loop")
    }

    // 4. Concurrent and duplicate PUTs for the same offer id are rejected with 409 Conflict.
    static func testConcurrentAndDuplicatePut() {
        let dir = freshDir("put-race")
        let (peer, ws, key) = makeHostPeer()

        // 4A: Deterministic concurrent PUT while first PUT is mid-stream
        sendHostOffer(peer, ws, id: "p1", rel: "race.bin", size: 10, batch: "bp1", count: 1)
        let target = dir.appendingPathComponent("race.bin")
        precondition(isRegularFile(target))

        let paused = DispatchSemaphore(value: 0)
        let req1 = PeerServer.Request(method: "PUT", path: "/peer/f/p1", headers: [Peer.header: key],
                                      chunks: [Data("01234".utf8), Data("56789".utf8)], pauseAfterChunk: 1)
        req1.onPause = { paused.signal() }
        peer.request(req1)
        precondition(paused.wait(timeout: .now() + 5) == .success, "first PUT must reach mid-stream pause")

        // Second concurrent PUT for the same id -> must immediately get 409 and NOT touch the file
        let req2 = PeerServer.Request(method: "PUT", path: "/peer/f/p1", headers: [Peer.header: key],
                                      chunks: [Data("XXXXXXXXXX".utf8)])
        peer.request(req2)
        precondition(req2.waitStatus() == 409, "concurrent second PUT must be rejected with 409 Conflict")

        // Let first PUT finish
        req1.resume()
        precondition(req1.waitStatus() == 200, "first PUT must finish with 200 OK")
        precondition(waitUntil { ws.messages.contains { ($0["t"] as? String) == "f.done" && ($0["id"] as? String) == "p1" } })
        precondition(readText(target) == "0123456789", "file must contain exact payload of first PUT")

        // 4B: Duplicate PUT after transfer already completed -> 409 Conflict, file intact
        let req3 = PeerServer.Request(method: "PUT", path: "/peer/f/p1", headers: [Peer.header: key],
                                      chunks: [Data("YYYYYYYYYY".utf8)])
        peer.request(req3)
        precondition(req3.waitStatus() == 409, "duplicate PUT after completion must be rejected with 409 Conflict")
        precondition(readText(target) == "0123456789", "duplicate PUT must not overwrite completed file")

        // 4C: Unknown id -> 404 Not Found
        let reqUnknown = PeerServer.Request(method: "PUT", path: "/peer/f/no-such-id", headers: [Peer.header: key], chunks: [])
        peer.request(reqUnknown)
        precondition(reqUnknown.waitStatus() == 404, "unknown offer id must return 404")

        // 4D: f.cancel while PUT is mid-stream -> stops cleanly with 409 and removes placeholder
        sendHostOffer(peer, ws, id: "p-cancel", rel: "cancel-put.bin", size: 10, batch: "bpc", count: 1)
        let cancelFile = dir.appendingPathComponent("cancel-put.bin")
        precondition(isRegularFile(cancelFile))
        let cancelPaused = DispatchSemaphore(value: 0)
        let reqCancel = PeerServer.Request(method: "PUT", path: "/peer/f/p-cancel", headers: [Peer.header: key],
                                           chunks: [Data("01234".utf8), Data("56789".utf8)], pauseAfterChunk: 1)
        reqCancel.onPause = { cancelPaused.signal() }
        peer.request(reqCancel)
        precondition(cancelPaused.wait(timeout: .now() + 5) == .success)
        peer.wsText(ws, encodeJSON(msg("f.cancel", ["id": "p-cancel"]))!)
        drainMain()
        precondition(!FileManager.default.fileExists(atPath: cancelFile.path), "f.cancel must unlink owned placeholder")
        reqCancel.resume()
        precondition(reqCancel.waitStatus() == 409, "cancelled mid-stream PUT must terminate with 409")
        precondition(!FileManager.default.fileExists(atPath: cancelFile.path), "cancelled PUT must not leave a file behind")

        // 4E: Multi-threaded simultaneous PUT race -> exactly one 200 and one 409
        sendHostOffer(peer, ws, id: "p2", rel: "threads.bin", size: 8, batch: "bp2", count: 1)
        let threadFile = dir.appendingPathComponent("threads.bin")
        let reqA = PeerServer.Request(method: "PUT", path: "/peer/f/p2", headers: [Peer.header: key], chunks: [Data("AAAAAAAA".utf8)])
        let reqB = PeerServer.Request(method: "PUT", path: "/peer/f/p2", headers: [Peer.header: key], chunks: [Data("BBBBBBBB".utf8)])
        let ready = DispatchGroup()
        let go = DispatchSemaphore(value: 0)
        let done = DispatchGroup()
        for r in [reqA, reqB] {
            ready.enter()
            done.enter()
            DispatchQueue.global().async {
                ready.leave()
                go.wait()
                peer.request(r)
                done.leave()
            }
        }
        ready.wait()
        go.signal()
        go.signal()
        done.wait()
        let statuses = [reqA.waitStatus(), reqB.waitStatus()].sorted()
        precondition(statuses == [200, 409], "simultaneous PUT race must yield exactly [200, 409], got \(statuses)")
        precondition(waitUntil { ws.messages.contains { ($0["t"] as? String) == "f.done" && ($0["id"] as? String) == "p2" } })
        let content = readText(threadFile)
        precondition(content == "AAAAAAAA" || content == "BBBBBBBB", "winning PUT must write clean, uncorrupted payload")

        // 4F: Stale cancelled PUT finishing after same offer id is reused must NOT delete or fail the new offer
        sendHostOffer(peer, ws, id: "p-reuse", rel: "old-offer.bin", size: 5, batch: "br1", count: 1)
        let oldFile = dir.appendingPathComponent("old-offer.bin")
        precondition(isRegularFile(oldFile))
        let stalePaused = DispatchSemaphore(value: 0)
        // One chunk of 5 bytes, paused right before EOF so f.cancel + new offer happen before stale EOF runs
        let reqStale = PeerServer.Request(method: "PUT", path: "/peer/f/p-reuse", headers: [Peer.header: key],
                                          chunks: [Data("OLD11".utf8)], pauseAfterChunk: 1)
        reqStale.onPause = { stalePaused.signal() }
        peer.request(reqStale)
        precondition(stalePaused.wait(timeout: .now() + 5) == .success)
        peer.wsText(ws, encodeJSON(msg("f.cancel", ["id": "p-reuse"]))!)
        drainMain()
        precondition(!FileManager.default.fileExists(atPath: oldFile.path))
        sendHostOffer(peer, ws, id: "p-reuse", rel: "new-offer.bin", size: 6, batch: "br2", count: 1)
        let newFile = dir.appendingPathComponent("new-offer.bin")
        precondition(isRegularFile(newFile))
        reqStale.resume()
        precondition(reqStale.waitStatus() == 409, "stale PUT reaching EOF after cancel must return 409")
        drainMain()
        precondition(isRegularFile(newFile), "stale PUT EOF must not delete newer offer reusing the same id")
        let reqNew = PeerServer.Request(method: "PUT", path: "/peer/f/p-reuse", headers: [Peer.header: key],
                                        chunks: [Data("NEW222".utf8)])
        peer.request(reqNew)
        precondition(reqNew.waitStatus() == 200, "newer offer reusing id must still accept its PUT")
        precondition(waitUntil { ws.messages.contains { ($0["t"] as? String) == "f.done" && ($0["id"] as? String) == "p-reuse" } })
        precondition(readText(newFile) == "NEW222", "newer offer file must have exact payload")

        peer.disconnect()
        print("ok: concurrent and duplicate PUTs return 409 without clobbering file")
    }

    static func main() {
        defer { UserDefaults.standard.removeObject(forKey: "peer.guests") }
        testDuplicateRelHostAndGuest()
        testFileAndDirectoryCollisions()
        testNulByteAndControlChars()
        testConcurrentAndDuplicatePut()
        print("peer-files: all tests passed")
    }
}

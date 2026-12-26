// TwinDesk — GPL-3.0, see LICENSE.
// Compiled with the production Files body by run-files-received.py in a disposable directory.
import Foundation
import CryptoKit

final class LockedBox<T> {
    private let lock = NSLock()
    private var storage: T
    init(_ value: T) { storage = value }
    func get() -> T { lock.lock(); defer { lock.unlock() }; return storage }
    func set(_ value: T) { lock.lock(); storage = value; lock.unlock() }
    @discardableResult
    func update<R>(_ body: (inout T) -> R) -> R {
        lock.lock()
        defer { lock.unlock() }
        return body(&storage)
    }
}

final class PullStubProtocol: URLProtocol {
    private static let lock = NSLock()
    private static var startHandlers: [String: (URLRequest, URLProtocolClient, URLProtocol) -> Void] = [:]
    private static var stopHandlers: [String: () -> Void] = [:]

    static func register(path: String,
                         start: @escaping (URLRequest, URLProtocolClient, URLProtocol) -> Void,
                         stop: (() -> Void)? = nil) {
        lock.lock()
        startHandlers[path] = start
        if let stop { stopHandlers[path] = stop } else { stopHandlers.removeValue(forKey: path) }
        lock.unlock()
    }

    static func clear() {
        lock.lock()
        startHandlers.removeAll()
        stopHandlers.removeAll()
        lock.unlock()
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let path = request.url?.path ?? ""
        Self.lock.lock()
        let handler = Self.startHandlers[path]
        Self.lock.unlock()
        guard let client, let handler else {
            client?.urlProtocol(self, didFailWithError: URLError(.fileDoesNotExist))
            return
        }
        handler(request, client, self)
    }

    override func stopLoading() {
        let path = request.url?.path ?? ""
        Self.lock.lock()
        let handler = Self.stopHandlers[path]
        Self.lock.unlock()
        handler?()
    }
}

@main
struct FilesReceivedTests {
    static func exists(_ url: URL) -> Bool { FileManager.default.fileExists(atPath: url.path) }
    static func read(_ url: URL) -> Data? { try? Data(contentsOf: url) }
    static func fileSize(_ url: URL) -> Int64? { ((try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize).map(Int64.init) }

    static func spinMain(until ready: () -> Bool, timeout: TimeInterval = 5) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while !ready() && Date() < deadline {
            RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.01))
        }
        return ready()
    }

    static func findFile(named name: String, under dir: URL) -> URL? {
        guard let e = FileManager.default.enumerator(at: dir, includingPropertiesForKeys: [.isRegularFileKey]) else { return nil }
        for case let url as URL in e {
            if url.lastPathComponent == name { return url }
        }
        return nil
    }

    static func dirEntries(_ dir: URL) -> [URL] {
        (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
    }

    static func accept(_ core: Core, _ id: String) -> JSON? {
        core.sent.last { ($0["t"] as? String) == Proto.T.fileAccept && ($0["id"] as? String) == id }
    }

    static func resumeHashes(_ core: Core, _ id: String) -> [String]? {
        accept(core, id)?["resume"] as? [String]
    }

    static func transfer(_ files: Files, _ core: Core, id: String, batch: String, rel: String, _ text: String) {
        let bytes = Data(text.utf8)
        precondition(files.onMessage(Proto.T.fileOffer,
            ["id": id, "batch": batch, "rel": rel, "size": bytes.count, "count": 1, "drop": "send"]))
        precondition(files.onMessage(Proto.T.fileChunk, ["id": id, "seq": 0, "data": bytes.base64EncodedString()]))
        let sha = Data(SHA256.hash(data: bytes)).hex
        precondition(files.onMessage(Proto.T.fileEnd, ["id": id, "sha256": sha]))
        precondition(spinMain { !files.receiving } && files.batches[0].ok && files.batches[0].got == bytes.count)
    }

    // A kept receive paused or dropped before the computer answers file.resume: off and have
    // are still empty, so only the proposal in file.accept names the bytes already in the file.
    // They must survive a pause and a dropped session, be proposed again, and never name a
    // range the file no longer holds (a flipped byte, or a file truncated by an answer of 0).
    static func keptPrefix() {
        let base = testRoot
        let size: Int64 = (9 << 20) + 1 // more than one range in the fx2 plan
        let ranges = Fx2.plan(size)
        precondition(ranges.count > 1)
        let rel = "big.bin"
        let url = base.appendingPathComponent(rel)
        let core = Core()
        let files = core.files
        let mac = core.link.host

        func offer(_ id: String, _ batch: String, _ otherRel: String? = nil, _ otherSize: Int64? = nil) {
            let r = otherRel ?? rel, s = otherSize ?? size
            precondition(files.onMessage(Proto.T.fileOffer,
                ["id": id, "batch": batch, "rel": r, "size": s, "count": 1, "drop": "send"]))
        }
        func fill(_ id: String, _ upto: Int64) {
            var at: Int64 = 0
            var seq = 0
            while at < upto {
                let n = Int(min(Int64(Proto.fileChunkBytes), upto - at))
                let d = Data((0..<n).map { UInt8(truncatingIfNeeded: (at + Int64($0)) &* 31 &+ 7) })
                precondition(files.onMessage(Proto.T.fileChunk, ["id": id, "seq": seq, "data": d.base64EncodedString()]))
                at += Int64(n)
                seq += 1
            }
        }

        // One whole leading range arrives, then the computer pauses: it is kept.
        offer("k1", "kb1")
        fill("k1", ranges[0].len)
        precondition(files.onMessage(Proto.T.fileCancel, ["id": "k1", "pause": true]))
        precondition(spinMain { !files.receiving })
        precondition(exists(url), "a paused receive with a whole range is kept")
        let h0 = Fx2.hashRanges(url, ranges, 1)!.hashes

        // The next offer proposes it. No file.resume comes, so off and have are still empty,
        // and the computer pauses again: the file must stay, with the same proposal.
        offer("k2", "kb2")
        precondition(resumeHashes(core, "k2") == h0, "a kept prefix is proposed in file.accept")
        precondition(files.onMessage(Proto.T.fileCancel, ["id": "k2", "pause": true]))
        precondition(spinMain { !files.receiving })
        precondition(exists(url), "a pause before file.resume keeps the proposed prefix")

        // A dropped session keeps it too (onClosed).
        offer("k3", "kb3")
        precondition(resumeHashes(core, "k3") == h0)
        files.onClosed()
        precondition(spinMain { !files.receiving })
        precondition(exists(url), "a dropped session keeps the proposed prefix")

        // Another relative path, size or computer is not this prefix: it starts at 0.
        offer("k4", "kb4", "other.bin")
        precondition(resumeHashes(core, "k4") == nil, "another relative path starts at 0")
        offer("k5", "kb5", rel, size + 1)
        precondition(resumeHashes(core, "k5") == nil, "a different size starts at 0")
        core.link.host = Computer(id: "mac-b", name: "Other")
        offer("k6", "kb6")
        precondition(resumeHashes(core, "k6") == nil, "another computer starts at 0")
        core.link.host = mac

        // The prefix is proposed again, and what is kept is read from the file: a flipped byte
        // changes the proposal, so it can never name bytes the file no longer has.
        offer("k7", "kb7")
        precondition(resumeHashes(core, "k7") == h0, "the prefix is proposed again")
        let fh = try! FileHandle(forUpdating: url)
        try! fh.seek(toOffset: 3)
        let old = try! fh.read(upToCount: 1)!
        try! fh.seek(toOffset: 3)
        try! fh.write(contentsOf: Data([old[0] ^ 0xff]))
        try! fh.close()
        precondition(files.onMessage(Proto.T.fileCancel, ["id": "k7", "pause": true]))
        offer("k8", "kb8")
        precondition(spinMain { accept(core, "k8") != nil })
        guard let flipped = resumeHashes(core, "k8") else { fatalError("the flipped prefix is still a prefix") }
        precondition(flipped != h0, "a flipped byte is hashed again, not trusted from the old proposal")

        // The computer answers 0: the file is truncated, and the old prefix is not proposed again.
        precondition(files.onMessage("file.resume", ["id": "k8", "off": 0]))
        precondition(fileSize(url) == 0, "the answer 0 truncates the file")
        precondition(files.onMessage(Proto.T.fileCancel, ["id": "k8", "pause": true]))
        offer("k9", "kb9")
        precondition(spinMain { accept(core, "k9") != nil })
        precondition(resumeHashes(core, "k9") == nil, "a truncated prefix is not resurrected")
    }

    // #83: a kept partial nobody continues does not stay in Received for good. Past keptMs it
    // goes at the next offer, and one an earlier run of the app kept goes at the launch sweep.
    // A finished file is never removed, and this run's kept file stays for its continuation.
    static func keptExpiry() {
        let base = testRoot
        let size: Int64 = (9 << 20) + 1 // more than one range in the fx2 plan
        let ranges = Fx2.plan(size)
        let core = Core()
        let files = core.files

        func offer(_ id: String, _ rel: String) {
            precondition(files.onMessage(Proto.T.fileOffer,
                ["id": id, "batch": "e-" + id, "rel": rel, "size": size, "count": 1, "drop": "send"]))
        }
        func pause(_ id: String) {
            precondition(files.onMessage(Proto.T.fileCancel, ["id": id, "pause": true]))
            precondition(spinMain { !files.receiving })
        }
        // One whole leading range arrives, then the computer pauses: the file is kept.
        func keepOneRange(_ id: String, _ rel: String) -> URL {
            offer(id, rel)
            var at: Int64 = 0
            var seq = 0
            while at < ranges[0].len {
                let n = Int(min(Int64(Proto.fileChunkBytes), ranges[0].len - at))
                let d = Data((0..<n).map { UInt8(truncatingIfNeeded: (at + Int64($0)) &* 13 &+ 1) })
                precondition(files.onMessage(Proto.T.fileChunk, ["id": id, "seq": seq, "data": d.base64EncodedString()]))
                at += Int64(n)
                seq += 1
            }
            pause(id)
            let url = base.appendingPathComponent(rel)
            precondition(exists(url), "a paused receive with a whole range is kept")
            return url
        }

        // A finished file carries no partial mark.
        transfer(files, core, id: "e0", batch: "eb0", rel: "done.bin", "finished")
        let done = base.appendingPathComponent("done.bin")
        precondition(Files.partialRun(done) == nil, "a finished file is not marked partial")

        // Within keptMs the kept file stays and is still proposed.
        let expire = keepOneRange("e1", "expire.bin")
        precondition(Files.partialRun(expire) == Files.runID, "a kept file carries this run's mark")
        files.now = { Date().addingTimeInterval(Files.keptMs - 60) }
        offer("e2", "other.bin")
        pause("e2") // less than one range: the file goes
        precondition(exists(expire), "a kept file younger than keptMs stays")

        // Past keptMs the next offer removes it, and the same file starts at 0 under its own name.
        files.now = { Date().addingTimeInterval(Files.keptMs + 60) }
        offer("e3", "other.bin")
        pause("e3")
        precondition(!exists(expire), "a kept file not continued within keptMs is removed")
        offer("e4", "expire.bin")
        precondition(resumeHashes(core, "e4") == nil, "an expired prefix is not proposed")
        precondition(exists(expire) && !exists(base.appendingPathComponent("expire 2.bin")), "a resend lands under the real name")
        pause("e4")
        files.now = Date.init

        // A relaunch: kept is gone, the file is not. This run's sweep leaves it for its
        // continuation; the next run's sweep removes it and nothing finished.
        let relaunch = keepOneRange("e5", "relaunch.bin")
        Files.sweepPartials(in: base, run: Files.runID)
        precondition(exists(relaunch), "this run's kept file stays for its continuation")
        Files.sweepPartials(in: base, run: "next-launch")
        precondition(!exists(relaunch), "a partial an earlier run kept is removed at launch")
        precondition(read(done) == Data("finished".utf8), "a finished file is never removed")
        precondition(exists(base.appendingPathComponent("Photos/a.txt")) && exists(base.appendingPathComponent("flat 2.txt")),
                     "earlier finished files stay")
    }

    // adopt() moves only files inside Documents/Inbox/ or temporaryDirectory (with trailing '/'
    // boundary checks). Files in Documents/, Documents/Received/, or Documents/Inbox2/ must be
    // copied so opening a file in place from Files › On My iPhone › TwinDesk never deletes it.
    static func adoptOwnership() {
        let fm = FileManager.default
        let docs = testRoot.deletingLastPathComponent()
        let received = testRoot
        let inbox = docs.appendingPathComponent("Inbox", isDirectory: true)
        let inbox2 = docs.appendingPathComponent("Inbox2", isDirectory: true)
        let tempSub = fm.temporaryDirectory.appendingPathComponent("adopt-test-" + UUID().uuidString, isDirectory: true)
        let outbox = testBase.appendingPathComponent("AdoptOutbox", isDirectory: true)
        testOutbox = outbox

        let docsPath = docs.standardizedFileURL.resolvingSymlinksInPath().path
        let tmpPath = fm.temporaryDirectory.standardizedFileURL.resolvingSymlinksInPath().path
        let tmpPrefix = tmpPath.hasSuffix("/") ? tmpPath : tmpPath + "/"
        precondition(!docsPath.hasPrefix(tmpPrefix), "test Documents directory must be disjoint from temporaryDirectory")

        try! fm.createDirectory(at: received, withIntermediateDirectories: true)
        try! fm.createDirectory(at: inbox, withIntermediateDirectories: true)
        try! fm.createDirectory(at: inbox2, withIntermediateDirectories: true)
        try! fm.createDirectory(at: tempSub, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: tempSub) }

        let receivedFile = received.appendingPathComponent("received-orig.txt")
        let docFile = docs.appendingPathComponent("doc-orig.txt")
        let inbox2File = inbox2.appendingPathComponent("sibling.txt")
        let inboxFile = inbox.appendingPathComponent("from-inbox.txt")
        let tempFile = tempSub.appendingPathComponent("from-temp.txt")

        try! Data("keep-received".utf8).write(to: receivedFile)
        try! Data("keep-doc".utf8).write(to: docFile)
        try! Data("keep-inbox2".utf8).write(to: inbox2File)
        try! Data("move-inbox".utf8).write(to: inboxFile)
        try! Data("move-temp".utf8).write(to: tempFile)

        let core = Core()
        let files = core.files

        files.adopt(receivedFile)
        precondition(exists(receivedFile), "adopt on Documents/Received/ keeps the original file")
        precondition(read(receivedFile) == Data("keep-received".utf8), "adopt leaves original bytes intact")
        let copiedReceived = findFile(named: "received-orig.txt", under: outbox)
        precondition(copiedReceived != nil && read(copiedReceived!) == Data("keep-received".utf8), "adopt copies Documents/Received/ file to Outbox")

        files.adopt(docFile)
        precondition(exists(docFile), "adopt on Documents/ keeps the original file")
        let copiedDoc = findFile(named: "doc-orig.txt", under: outbox)
        precondition(copiedDoc != nil && read(copiedDoc!) == Data("keep-doc".utf8), "adopt copies Documents/ file to Outbox")

        files.adopt(inbox2File)
        precondition(exists(inbox2File), "adopt on Documents/Inbox2/ keeps the original file (trailing slash boundary)")
        let copiedInbox2 = findFile(named: "sibling.txt", under: outbox)
        precondition(copiedInbox2 != nil && read(copiedInbox2!) == Data("keep-inbox2".utf8), "adopt copies Documents/Inbox2/ file to Outbox")

        files.adopt(inboxFile)
        precondition(!exists(inboxFile), "adopt on Documents/Inbox/ moves the file out of Inbox")
        let movedInbox = findFile(named: "from-inbox.txt", under: outbox)
        precondition(movedInbox != nil && read(movedInbox!) == Data("move-inbox".utf8), "adopt moves Documents/Inbox/ file into Outbox")

        files.adopt(tempFile)
        precondition(!exists(tempFile), "adopt on temporaryDirectory moves the temporary file")
        let movedTemp = findFile(named: "from-temp.txt", under: outbox)
        precondition(movedTemp != nil && read(movedTemp!) == Data("move-temp".utf8), "adopt moves temporaryDirectory file into Outbox")

        precondition(files.waitingShares == 5, "all five adopted files are queued")
    }

    // Files.copy must use throwing read/write APIs and return nil on a closed FileHandle
    // instead of raising an uncatchable NSFileHandleOperationException.
    static func copyClosedHandle() {
        let fm = FileManager.default
        let dir = testBase.appendingPathComponent("copy-test", isDirectory: true)
        try! fm.createDirectory(at: dir, withIntermediateDirectories: true)
        let src = dir.appendingPathComponent("src.bin")
        let payload = Data((0..<4096).map { UInt8($0 & 0xff) })
        try! payload.write(to: src)

        let closedDest = dir.appendingPathComponent("closed.bin")
        precondition(fm.createFile(atPath: closedDest.path, contents: nil))
        let closedHandle = try! FileHandle(forWritingTo: closedDest)
        try! closedHandle.close()

        let closedResult = Files.copy(src, into: closedHandle)
        precondition(closedResult == nil, "Files.copy against a closed FileHandle returns nil cleanly")
        precondition(fileSize(closedDest) == 0, "no bytes written to closed FileHandle")

        let openDest = dir.appendingPathComponent("open.bin")
        precondition(fm.createFile(atPath: openDest.path, contents: nil))
        let openHandle = try! FileHandle(forWritingTo: openDest)
        let openResult = Files.copy(src, into: openHandle)
        try! openHandle.close()
        guard let (hash, count) = openResult else { fatalError("Files.copy against an open FileHandle succeeds") }
        precondition(count == Int64(payload.count))
        precondition(Data(hash.finalize()).hex == Data(SHA256.hash(data: payload)).hex)
        precondition(read(openDest) == payload)
    }

    // Cancelling or closing an in-flight pull() download or self.io copy must cancel the
    // URLSessionDownloadTask, never crash or write after close, and always remove the fx-* temp file.
    static func pullCancelSafety() {
        let fm = FileManager.default
        let pullTmp = testBase.appendingPathComponent("pull-tmp", isDirectory: true)
        try! fm.createDirectory(at: pullTmp, withIntermediateDirectories: true)

        let cfg = URLSessionConfiguration.ephemeral
        cfg.protocolClasses = [PullStubProtocol.self]
        let session = URLSession(configuration: cfg)
        defer {
            session.invalidateAndCancel()
            PullStubProtocol.clear()
        }

        let core = Core()
        core.link.urlSession = session
        core.link.fxRequestHandler = { id, method in
            var req = URLRequest(url: URL(string: "https://stub.local/fx/\(id)")!)
            req.httpMethod = method
            return req
        }
        let files = core.files
        files.pullTempDir = { pullTmp }

        // 1. Cancel while the download task is still in flight: pullTask is retained and cancelled.
        let dlStarted = LockedBox(false)
        let dlStopped = LockedBox(false)
        PullStubProtocol.register(
            path: "/fx/p-dl",
            start: { req, client, proto in
                let res = HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: nil)!
                client.urlProtocol(proto, didReceive: res, cacheStoragePolicy: .notAllowed)
                dlStarted.set(true)
            },
            stop: {
                dlStopped.set(true)
            }
        )
        precondition(files.onMessage(Proto.T.fileOffer,
            ["id": "p-dl", "batch": "pb-dl", "rel": "dl.bin", "size": 2 << 20, "count": 1, "drop": "send"]))
        precondition(files.onMessage(Proto.T.filePull, ["id": "p-dl"]))
        precondition(spinMain(until: { dlStarted.get() }), "pull download task started")
        precondition(files.onMessage(Proto.T.fileCancel, ["id": "p-dl", "batch": "pb-dl", "_filesRoute": core.link.route!]))
        precondition(spinMain(until: { dlStopped.get() }), "cancelIncomingBatch cancels the retained URLSessionDownloadTask")
        precondition(!exists(testRoot.appendingPathComponent("dl.bin")), "cancelled download target is removed")

        // 2. Cancel via abort (file.cancel) while self.io is mid-copy across multiple 1 MB chunks.
        let payload = Data((0..<(3 << 20)).map { UInt8(truncatingIfNeeded: $0 &* 17 &+ 3) })
        func servePayload(path: String) {
            PullStubProtocol.register(path: path, start: { req, client, proto in
                let res = HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: nil)!
                client.urlProtocol(proto, didReceive: res, cacheStoragePolicy: .notAllowed)
                client.urlProtocol(proto, didLoad: payload)
                client.urlProtocolDidFinishLoading(proto)
            })
        }

        servePayload(path: "/fx/p-abort")
        let abortChunks = LockedBox(0)
        let abortSawTemp = LockedBox(false)
        let abortClosed = LockedBox(false)
        files.onPullCopyChunk = {
            let n = abortChunks.update { $0 += 1; return $0 }
            if n == 1 {
                if !dirEntries(pullTmp).isEmpty { abortSawTemp.set(true) }
                DispatchQueue.main.sync {
                    _ = files.onMessage(Proto.T.fileCancel, ["id": "p-abort"])
                }
                abortClosed.set(true)
            } else {
                fatalError("pull copy wrote another chunk after abort closed the handle")
            }
        }
        precondition(files.onMessage(Proto.T.fileOffer,
            ["id": "p-abort", "batch": "pb-abort", "rel": "abort.bin", "size": payload.count, "count": 1, "drop": "send"]))
        precondition(files.onMessage(Proto.T.filePull, ["id": "p-abort"]))
        precondition(spinMain(until: { abortClosed.get() && dirEntries(pullTmp).isEmpty }), "abort mid-copy finishes and cleans temp file")
        files.drainIO()
        _ = spinMain(until: { !files.receiving }, timeout: 1)
        precondition(abortSawTemp.get(), "fx-* temp file existed while copy was in flight")
        precondition(abortChunks.get() == 1, "no chunks written after close")
        precondition(!exists(testRoot.appendingPathComponent("abort.bin")), "aborted target file is removed and not recreated")
        precondition(dirEntries(pullTmp).isEmpty, "fx-* temp file is cleaned up after abort")
        precondition(!core.sent.contains { ($0["t"] as? String) == Proto.T.filePull && ($0["id"] as? String) == "p-abort" && ($0["failed"] as? Bool) == true },
                     "aborted pull does not trigger fx fallback")

        // 3. Close via onClosed() (keep()) while self.io is mid-copy: no crash, no write after close, temp cleaned.
        servePayload(path: "/fx/p-close")
        let closeChunks = LockedBox(0)
        let closeSawTemp = LockedBox(false)
        let closeDone = LockedBox(false)
        files.onPullCopyChunk = {
            let n = closeChunks.update { $0 += 1; return $0 }
            if n == 1 {
                if !dirEntries(pullTmp).isEmpty { closeSawTemp.set(true) }
                DispatchQueue.main.sync {
                    files.onClosed()
                }
                closeDone.set(true)
            } else {
                fatalError("pull copy wrote another chunk after onClosed closed the handle")
            }
        }
        precondition(files.onMessage(Proto.T.fileOffer,
            ["id": "p-close", "batch": "pb-close", "rel": "close.bin", "size": payload.count, "count": 1, "drop": "send"]))
        precondition(files.onMessage(Proto.T.filePull, ["id": "p-close"]))
        precondition(spinMain(until: { closeDone.get() && dirEntries(pullTmp).isEmpty }), "onClosed mid-copy finishes and cleans temp file")
        files.drainIO()
        _ = spinMain(until: { !files.receiving }, timeout: 1)
        precondition(closeSawTemp.get(), "fx-* temp file existed while copy was in flight")
        precondition(closeChunks.get() == 1, "no chunks written after onClosed")
        precondition(!exists(testRoot.appendingPathComponent("close.bin")), "unkeepable pull target is removed on close")
        precondition(dirEntries(pullTmp).isEmpty, "fx-* temp file is cleaned up after onClosed")

        // 4. Normal pull() still completes cleanly, verifies checksum, and removes its temp file.
        files.onPullCopyChunk = nil
        servePayload(path: "/fx/p-ok")
        let sha = Data(SHA256.hash(data: payload)).hex
        precondition(files.onMessage(Proto.T.fileOffer,
            ["id": "p-ok", "batch": "pb-ok", "rel": "ok.bin", "size": payload.count, "count": 1, "drop": "send"]))
        precondition(files.onMessage(Proto.T.filePull, ["id": "p-ok"]))
        precondition(files.onMessage(Proto.T.fileEnd, ["id": "p-ok", "sha256": sha]))
        precondition(spinMain(until: { !files.receiving }), "normal pull finishes")
        let okURL = testRoot.appendingPathComponent("ok.bin")
        precondition(read(okURL) == payload, "normal pull writes exact bytes")
        precondition(Files.partialRun(okURL) == nil, "normal pull unmarks partial on completion")
        precondition(dirEntries(pullTmp).isEmpty, "normal pull cleans up fx-* temp file")
    }

    // Block the actual writer so every terminal message arrives before its chunks run.
    static func queuedTermination() {
        let core = Core()
        let files = core.files
        let size: Int64 = (9 << 20) + 1
        let prefix = Int(Fx2.plan(size)[0].len)
        let bytes = Data(repeating: 47, count: Proto.fileChunkBytes)
        let data = bytes.base64EncodedString()
        for action in ["end", "cancel", "batch", "close", "bad"] {
            let name = "queued-\(action).bin"
            let url = testRoot.appendingPathComponent(name)
            let count = action == "close" ? prefix / bytes.count : 2
            let total = action == "close" ? size : Int64(count * bytes.count)
            precondition(files.onMessage(Proto.T.fileOffer, ["id": action, "rel": name, "size": total, "drop": "send"]))
            let gate = DispatchSemaphore(value: 0)
            files.io.async { precondition(gate.wait(timeout: .now() + 5) == .success) }
            for seq in 0..<count {
                precondition(files.onMessage(Proto.T.fileChunk, ["id": action, "seq": action == "bad" ? 1 : seq, "data": data]))
            }
            switch action {
            case "end", "bad":
                let sha = Data(SHA256.hash(data: bytes + bytes)).hex
                precondition(files.onMessage(Proto.T.fileEnd, ["id": action, "sha256": sha]))
            case "cancel": precondition(files.onMessage(Proto.T.fileCancel, ["id": action]))
            case "batch": precondition(files.onMessage(Proto.T.fileCancel, ["id": action, "batch": action, "_filesRoute": core.link.route!]))
            default: files.onClosed()
            }
            precondition(fileSize(url) == 0 && files.receiving, "no writes or close ahead of io")
            if action != "close" { precondition(!files.batches[0].finished, "no terminal receipt before queued bytes") }
            gate.signal()
            precondition(spinMain { !files.receiving })
            let row = files.batches[0]
            precondition(row.finished && row.ok == (action == "end"))
            switch action {
            case "end": precondition(read(url) == bytes + bytes && row.got == total && Files.partialRun(url) == nil)
            case "close":
                precondition(fileSize(url) == Int64(prefix) && row.got == Int64(prefix))
                precondition(files.onMessage(Proto.T.fileOffer, ["id": "retry", "rel": name, "size": size, "drop": "send"]))
                precondition(resumeHashes(core, "retry") == Fx2.hashRanges(url, Fx2.plan(size), 1)?.hashes)
                precondition(files.onMessage(Proto.T.fileCancel, ["id": "retry"]))
            default:
                precondition(!exists(url))
                precondition(row.got == (action == "bad" ? 0 : total))
            }
        }
    }

    static func main() {
        let base = testBase.appendingPathComponent("Documents", isDirectory: true).appendingPathComponent("Received", isDirectory: true)
        testRoot = base
        testOutbox = testBase.appendingPathComponent("Outbox", isDirectory: true)
        try! FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        let core = Core()
        let files = core.files

        // A folder send: two batches name the same relative path. Both files must arrive,
        // in the one folder, the second under a free name.
        transfer(files, core, id: "f1", batch: "b1", rel: "Photos/a.txt", "first")
        transfer(files, core, id: "f2", batch: "b2", rel: "Photos/a.txt", "second")
        let first = base.appendingPathComponent("Photos/a.txt")
        let second = base.appendingPathComponent("Photos/a 2.txt")
        precondition(exists(first), "the first received file is kept")
        precondition(exists(second), "a repeated relative path keeps the second file under a free name")
        precondition(read(first) == Data("first".utf8))
        precondition(read(second) == Data("second".utf8))

        // A flat send keeps both too (unchanged).
        transfer(files, core, id: "f3", batch: "b3", rel: "flat.txt", "one")
        transfer(files, core, id: "f4", batch: "b4", rel: "flat.txt", "two")
        precondition(read(base.appendingPathComponent("flat.txt")) == Data("one".utf8))
        precondition(read(base.appendingPathComponent("flat 2.txt")) == Data("two".utf8))
        queuedTermination()
        keptPrefix()
        keptExpiry()
        adoptOwnership()
        copyClosedHandle()
        pullCancelSafety()
        print("files received: repeated names, kept prefixes, adopt ownership, closed handle copy, and pull cancellation all pass")
    }
}

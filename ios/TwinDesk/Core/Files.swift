// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files both ways (Files.kt, docs/protocol.md "Files"): file.offer / accept / chunk / end / done,
// and fast files (fx) where the computer offers them: we PUT what we send and GET what it sends
// (after file.pull), over HTTPS pinned like the session. What arrives lands in
// Files › On My \(Device.word) › TwinDesk › Received (UIFileSharingEnabled).
import Foundation
import CryptoKit
import UIKit

final class Files: Feature {
    typealias ShareTarget = FileShareTarget

    struct SharePrompt: Identifiable {
        let id = UUID()
        let files: [URL]
        let route: Link.FileRoute
        let hostName: String
        let targets: [ShareTarget]
    }

    private var batchRoutes: [String: (route: Link.FileRoute, name: String, deadline: TimeInterval?)] = [:]
    private var batchCancelIDs: [String: String] = [:]
    private var pendingFileAcks: [String: String] = [:] // ordinary file id → batch, independent of the upload queue
    private var advertisedTargets: [ShareTarget] = []
    private var advertisedRoute: Link.FileRoute?
    private(set) var sharePrompt: SharePrompt?
    var shareError = ""

    var shareTargets: [ShareTarget] {
        guard let route = advertisedRoute, core.link.fileRouteCurrent(route) else { return [] }
        return advertisedTargets
    }

    private func receiveTargets(_ message: JSON) {
        guard let route = message["_filesRoute"] as? Link.FileRoute, core.link.fileRouteCurrent(route) else { return }
        let oldRoute = advertisedRoute
        advertisedRoute = route
        advertisedTargets = FileShareTarget.advertised(message["targets"], excluding: core.link.host?.id)
        if oldRoute != nil && oldRoute != route {
            let stale = batchRoutes.filter { $0.value.route != route }.map { $0.key }
            for batch in stale { cancel(batch) }
        }
        core.changed()
    }

    func dismissShare(_ id: UUID) {
        guard sharePrompt?.id == id else { return }
        sharePrompt = nil
        core.changed()
    }

    func sendShare(_ id: UUID, to target: String) {
        guard let prompt = sharePrompt, prompt.id == id else { return }
        sharePrompt = nil
        let name = target.isEmpty ? prompt.hostName : prompt.targets.first { $0.id == target }?.name ?? ""
        guard core.link.fileRouteCurrent(prompt.route),
              target.isEmpty || shareTargets.contains(where: { $0.id == target }),
              send(prompt.files, to: target, route: prompt.route) else {
            shareError = tr("Couldn’t send to {name}", ["name": name.isEmpty ? tr("the computer") : name])
            core.changed()
            return
        }
        core.changed()
    }

    struct Batch {
        let rowID = UUID()
        let id: String
        let dir: String // in | out
        var name: String
        var count: Int
        var bytes: Int64
        var got: Int64 = 0
        var done = 0
        var ok = true
        var finished = false
        var cancelled = false
        var pasteWithdrawn = false
        var at = Date()
        var progress: Double { bytes > 0 ? min(1, Double(got) / Double(bytes)) : (finished ? 1 : 0) }
    }

    private final class Incoming {
        let id: String, batch: String, name: String, rel: String, size: Int64, from: String
        let url: URL
        private let handle: FileHandle
        private let handleLock = NSLock()
        private var handleClosed = false
        var hash = SHA256()
        var got: Int64 = 0
        var seq = 0
        var pulling = false
        var heldEnd: JSON?
        var fx2Hashes: [String]? // fx2: the ranges' hashes, once every one is in (file.end {fx2} must match)
        var stop2: (() -> Void)? // the fx2 fetch under way
        var pullTask: URLSessionDownloadTask? // the fx download under way
        var tries = 0 // which fetch is the live one (an older one's end is ignored)
        var proposal: [String] = [] // the leading ranges file.accept proposed for a kept file
        var have: [String] = [] // the proposal the computer accepted (fx2 skips these ranges)
        let fx2Done = Fx2.Finished() // fx2: the ranges finished, in whatever order they arrive (locked: the fx2 queue writes, keep() reads)
        var off: Int64 = 0 // where the computer's bytes start (file.resume)
        // Main admits messages. From the first chunk through close, only io touches
        // the offset, proposal, sequence, byte count, and running hash.
        var started = false
        var ending = false
        var chunkError: String? // io only
        var reportAt = -Double.infinity // io only
        var reported: Int64 = 0 // chunk progress delivered on main
        init(id: String, batch: String, name: String, rel: String, size: Int64, url: URL, handle: FileHandle, from: String) {
            self.id = id; self.batch = batch; self.name = name; self.rel = rel; self.size = size; self.url = url; self.handle = handle; self.from = from
        }

        deinit { closeHandle() }

        var isClosed: Bool {
            handleLock.lock()
            defer { handleLock.unlock() }
            return handleClosed
        }

        func write(_ data: Data) throws {
            handleLock.lock()
            defer { handleLock.unlock() }
            guard !handleClosed else { throw CocoaError(.fileWriteUnknown) }
            try handle.write(contentsOf: data)
        }

        func truncate(atOffset offset: UInt64) {
            handleLock.lock()
            defer { handleLock.unlock() }
            guard !handleClosed else { return }
            try? handle.truncate(atOffset: offset)
        }

        func seek(toOffset offset: UInt64) {
            handleLock.lock()
            defer { handleLock.unlock() }
            guard !handleClosed else { return }
            try? handle.seek(toOffset: offset)
        }

        func closeHandle() {
            handleLock.lock()
            defer { handleLock.unlock() }
            guard !handleClosed else { return }
            handleClosed = true
            try? handle.close()
        }

        func stopAndClose() {
            stop2?()
            stop2 = nil
            pullTask?.cancel()
            pullTask = nil
            closeHandle()
        }
    }

    private final class Outgoing {
        let id: String, url: URL, name: String, size: Int64, batch: String
        private let sendLock = NSLock()
        private var transferState = "offered"
        var state: String {
            get {
                sendLock.lock()
                defer { sendLock.unlock() }
                return transferState
            }
            set {
                sendLock.lock()
                transferState = newValue
                sendLock.unlock()
            }
        }
        let route: Link.FileRoute?
        let deadline: TimeInterval?
        let fence: ((() -> Bool) -> Bool)? // a live grant (Save As's Photos switch) this file may not outlive
        var off: Int64 = 0 // where a resumed send starts
        var have: [String] = [] // the leading ranges the computer already has
        var seed: SHA256? // the whole-file hash up to off

        private var active: Bool {
            transferState != "cancelled" && (deadline.map { ProcessInfo.processInfo.systemUptime < $0 } ?? true)
        }

        // Run the final authorization and write under the same lock that cancels this file. The
        // fence runs the write itself, so its check cannot be split from the write it allows.
        func whileActive(_ send: () -> Bool) -> Bool {
            sendLock.lock()
            defer { sendLock.unlock() }
            guard active else { return false }
            return fence.map { $0(send) } ?? send()
        }
        var cleanup: (() -> Void)? // ownership of a temporary capture, through the last read
        func cleanUpData() {
            cleanup?()
            cleanup = nil
        }
        deinit { cleanUpData() }
        var stop: (() -> Void)? // the transfer under way (fx2's ranges, fx's upload)
        init(id: String, url: URL, name: String, size: Int64, batch: String, route: Link.FileRoute?, deadline: TimeInterval?, fence: ((() -> Bool) -> Bool)? = nil) {
            self.id = id; self.url = url; self.name = name; self.size = size; self.batch = batch; self.route = route; self.deadline = deadline; self.fence = fence
        }
    }

    private(set) var batches: [Batch] = [] // newest first, for the Files page
    private var incoming: [String: Incoming] = [:] { didSet { keepRunning() } }
    private var outgoing: [Outgoing] = [] { didSet { keepRunning() } }
    // While a file goes either way, iOS is asked to keep the app running (a background task, about
    // 30 s once off screen): a file sent from the computer's Share menu or Send files while this
    // screen is off was never pulled (the app suspended: the computer's 10 s wait for file.pull ran
    // out) and its file.chunk stopped when the session dropped.
    private var task: UIBackgroundTaskIdentifier = .invalid
    private var closing = 0 { didSet { keepRunning() } }
    var busy: Bool { receiving || !outgoing.isEmpty }
    // What the Doctor's Files row can truthfully name, by direction.
    var receiving: Bool { !incoming.isEmpty || closing > 0 }
    var sending: Bool { !outgoing.isEmpty }
    private func keepRunning() {
        let busy = self.busy
        if busy, task == .invalid {
            task = UIApplication.shared.beginBackgroundTask(withName: "TwinDesk files") { [weak self] in self?.letGo() }
        } else if !busy {
            // Done off screen: onto Bluetooth now (Core.backgrounded waited for the files).
            if task != .invalid { DispatchQueue.main.async { if !Core.shared.inFront { Core.shared.backgrounded() } } }
            letGo()
        }
    }
    private func letGo() {
        guard task != .invalid else { return }
        UIApplication.shared.endBackgroundTask(task)
        task = .invalid
    }
    private enum Expectation { case paste, transfer }
    private var expected: [String: Expectation] = [:]
    private var pasteFileIDs: [String: Set<String>] = [:] // includes files already acknowledged
    private var cancelledFileIDs: [String: Set<String>] = [:] // Known IDs for a retry, or an empty set for a retired batch.
    private var fxBroken = false
    private var fx2Broken = false // fx2 failed before a byte went: the fx way for the rest of the session
    let io = DispatchQueue(label: "td.files")
    // An outbound send can wait for the link to drain. Never strand receives behind it.
    private let uploads = DispatchQueue(label: "td.files.upload")
    private var pumping = false
    var pullTempDir: () -> URL = { FileManager.default.temporaryDirectory } // tests isolate fx-* temp files
    var onPullCopyChunk: (() -> Void)? // tests synchronize mid-copy cancellation
    func drainIO() { io.sync {}; uploads.sync {} }

    // An interrupted receive worth continuing: its complete leading ranges, by computer, relative
    // path and size. The file stays in Received until it is resumed, dropped, or keptMs passes
    // without a continuation (a day, as Android's KEPT_MS). kept lives in memory only, so a file
    // an earlier run of the app kept cannot be continued: the launch sweep removes it.
    private struct Kept {
        let from: String, rel: String, size: Int64
        let url: URL
        let hashes: [String]
        let at: Date
    }
    private var kept: [String: Kept] = [:]
    private var keeping: [String: Incoming] = [:]
    private var waitingOffers: [String: UUID] = [:]
    private static let keptMax = 8
    static let keptMs: TimeInterval = 24 * 3600
    var now: () -> Date = Date.init // the tests move the clock past keptMs

    // Every receive in progress carries this run's mark, and a finished one loses it in end().
    // A file that still has another run's mark was cut off in an earlier run, when kept was lost.
    static let partialMark = "com.alexfoxtm.twindesk.partial"
    static let runID = UUID().uuidString

    static func markPartial(_ url: URL, run: String = runID) {
        _ = run.withCString { setxattr(url.path, partialMark, $0, strlen($0), 0, XATTR_NOFOLLOW) }
    }

    static func unmarkPartial(_ url: URL) {
        _ = removexattr(url.path, partialMark, XATTR_NOFOLLOW)
    }

    static func partialRun(_ url: URL) -> String? {
        let n = getxattr(url.path, partialMark, nil, 0, 0, XATTR_NOFOLLOW)
        guard n > 0 else { return nil }
        var buf = [UInt8](repeating: 0, count: n)
        guard getxattr(url.path, partialMark, &buf, n, 0, XATTR_NOFOLLOW) == n else { return nil }
        return String(decoding: buf, as: UTF8.self)
    }

    // Remove the partial files an earlier run left under dir. Only a file with another run's mark
    // goes: a finished file has no mark, and this run's partials may still be continued.
    @discardableResult
    static func sweepPartials(in dir: URL, run: String = runID) -> Int {
        guard let e = FileManager.default.enumerator(at: dir, includingPropertiesForKeys: [.isRegularFileKey]) else { return 0 }
        var removed = 0
        for case let url as URL in e {
            guard (try? url.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true,
                  let mark = partialRun(url), mark != run else { continue }
            if (try? FileManager.default.removeItem(at: url)) != nil { removed += 1 }
        }
        return removed
    }

    override init(_ core: Core) {
        super.init(core)
        // Documents holds Received and the folders fs.expect writes into (Hub.at stays inside it).
        let documents = Self.documentsLocation
        DispatchQueue.global(qos: .utility).async { Self.sweepPartials(in: documents) }
    }

    private static func keptKey(_ from: String, _ rel: String, _ size: Int64) -> String {
        "\(from)\u{0}\(rel)\u{0}\(size)"
    }

    // Keep the complete leading ranges of a file the computer cut off or paused. Less than one
    // whole range, or a whole file, is not worth a continuation: the file goes.
    private func keep(_ f: Incoming) {
        guard !f.ending else { return } // end/abort already owns this handle
        let key = Self.keptKey(f.from, f.rel, f.size)
        if !f.started { f.stopAndClose() } // interrupt an active pull immediately
        let row = batches.first { $0.id == f.batch && $0.dir == "in" && !$0.finished }?.rowID
        keeping[key] = f
        closing += 1
        io.async {
            f.closeHandle()
            // fx2 writes out of order. Before file.resume only the proposal names
            // the prefix. Re-read the actual ranges in either case.
            let prefix = f.chunkError == nil ? Fx2.keepable(f.url, size: f.size, off: f.off, got: f.got,
                fx2: f.fx2Done.snapshot(), have: f.have, proposal: f.proposal) : nil
            if prefix == nil { try? FileManager.default.removeItem(at: f.url) }
            DispatchQueue.main.async {
                defer { self.closing -= 1 }
                // Detaching the file fences late progress. Credit its remaining
                // bytes only to the original row, even if the next link reuses the id.
                if f.started, let i = self.batches.firstIndex(where: { $0.rowID == row }) {
                    self.batches[i].got += f.got - f.reported
                }
                if self.keeping[key] === f { self.keeping[key] = nil }
                if let old = self.kept.removeValue(forKey: key), old.url != f.url { try? FileManager.default.removeItem(at: old.url) }
                if let prefix {
                    self.kept[key] = Kept(from: f.from, rel: f.rel, size: f.size, url: f.url, hashes: prefix.hashes, at: self.now())
                    self.pruneKept()
                }
                self.core.changed()
            }
        }
    }

    private func dropKept(_ key: String) {
        if let rec = kept.removeValue(forKey: key) { try? FileManager.default.removeItem(at: rec.url) }
    }

    // A kept file not continued within keptMs goes, and at most keptMax stay (oldest first).
    private func pruneKept() {
        let cutoff = now().addingTimeInterval(-Self.keptMs)
        for (key, rec) in kept where rec.at < cutoff { dropKept(key) }
        while kept.count > Self.keptMax, let oldest = kept.min(by: { $0.value.at < $1.value.at }) {
            dropKept(oldest.key)
        }
    }

    private(set) var receivedActivityRevision = 0

    private static var receivedLocation: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("Received", isDirectory: true)
    }

    static var receivedDir: URL {
        let d = receivedLocation
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }

    private static var documentsLocation: URL {
        receivedLocation.deletingLastPathComponent()
    }

    private static var outboxLocation: URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("Outbox", isDirectory: true)
    }

    private static func isInside(_ url: URL, directory: URL) -> Bool {
        let dir = directory.standardizedFileURL.resolvingSymlinksInPath().path
        let prefix = dir.hasSuffix("/") ? dir : dir + "/"
        let path = url.standardizedFileURL.resolvingSymlinksInPath().path
        return path.hasPrefix(prefix)
    }

    // Compare directory identities so aliases of Received hit the same Activity list.
    static func affectsReceivedActivity(_ url: URL) -> Bool {
        let keys: Set<URLResourceKey> = [.fileResourceIdentifierKey]
        guard let received = try? receivedLocation.resourceValues(forKeys: keys).fileResourceIdentifier else { return false }
        var dir = url.standardizedFileURL.resolvingSymlinksInPath()
        while dir.path != "/" && !dir.path.isEmpty {
            if let item = try? dir.resourceValues(forKeys: keys).fileResourceIdentifier, item.isEqual(received) { return true }
            dir.deleteLastPathComponent()
        }
        return false
    }

    func receivedActivityChanged() {
        receivedActivityRevision &+= 1
    }

    // Activity asks for this on a background task. Keep only the 100 newest directory entries.
    static func recentReceivedFiles() throws -> [(name: String, date: Date)] {
        let keys: Set<URLResourceKey> = [.creationDateKey]
        guard let urls = FileManager.default.enumerator(at: receivedDir, includingPropertiesForKeys: Array(keys),
            options: [.skipsHiddenFiles, .skipsSubdirectoryDescendants]) else { return [] }
        var newest: [(name: String, date: Date)] = []
        for case let url as URL in urls {
            try Task.checkCancellation()
            guard let date = (try? url.resourceValues(forKeys: keys))?.creationDate else { continue }
            let name = url.lastPathComponent
            let index = newest.firstIndex { $0.date < date || ($0.date == date && $0.name > name) } ?? newest.endIndex
            if index < 100 {
                newest.insert((name, date), at: index)
                if newest.count > 100 { newest.removeLast() }
            }
        }
        return newest
    }

    func expectPaste(_ batch: String) { expected[batch] = .paste }

    func withdrawPaste(_ batch: String) {
        if pasteFileIDs[batch] != nil,
           let i = batches.firstIndex(where: { $0.id == batch && $0.dir == "in" && !$0.finished }) {
            batches[i].pasteWithdrawn = true
        } else if cancelledFileIDs[batch]?.isEmpty == false || expected[batch] == .paste {
            cancelledFileIDs[batch] = []
        }
        if expected[batch] == .paste { expected[batch] = nil }
    }

    // The computer's next batch goes into this folder (its Upload into a folder here: fs.expect),
    // done told how it went.
    private var targets: [String: (dir: URL, done: (Bool) -> Void)] = [:]
    private var uploadDestinations: [String: Set<URL>] = [:]
    func expect(_ batch: String, into dir: URL, done: @escaping (Bool) -> Void) {
        targets[batch] = (dir, done)
        expected[batch] = .transfer
    }

    override func onWelcome(_ host: Computer, _ m: JSON) {
        advertisedTargets = []
        advertisedRoute = nil
        fxBroken = false
        fx2Broken = false
        pruneKept()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.flushShares() }
    }

    override func onClosed() {
        advertisedTargets = []
        advertisedRoute = nil
        batchRoutes.removeAll()
        batchCancelIDs.removeAll()
        pendingFileAcks.removeAll()
        expected.removeAll()
        waitingOffers.removeAll()
        pasteFileIDs.removeAll()
        cancelledFileIDs.removeAll()
        if let prompt = sharePrompt {
            sharePrompt = nil
            shareError = tr("Couldn’t send to {name}", ["name": prompt.hostName])
        }
        for file in outgoing { file.state = "cancelled"; file.stop?() }
        for f in incoming.values { keep(f) } // a dropped session may be continued
        incoming.removeAll()
        outgoing.removeAll()
        var interrupted = [String]()
        for i in batches.indices where !batches[i].finished {
            if batches[i].dir == "in" { interrupted.append(batches[i].id) }
            batches[i].finished = true
            batches[i].ok = false
        }
        refreshReceivedActivity(for: interrupted)
        core.changed()
    }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        if t == "files.targets" { receiveTargets(m); return true }
        let fileID = m.str("id", max: 128)
        let owner = outgoing.first(where: { $0.id == fileID })?.route
            ?? pendingFileAcks[fileID].flatMap { batchRoutes[$0]?.route }
        if let owner, m["_filesRoute"] as? Link.FileRoute != owner || !core.link.fileRouteCurrent(owner) { return true }
        switch t {
        case Proto.T.fileOffer: offer(m)
        case Proto.T.fileChunk: chunk(m)
        case Proto.T.fileEnd: end(m)
        case Proto.T.filePull: pull(m)
        case Proto.T.fileCancel:
            let id = m.str("id", max: 128)
            if !m.bool("pause"), let batch = m["batch"] as? String, !batch.isEmpty {
                if let route = m["_filesRoute"] as? Link.FileRoute, core.link.fileRouteCurrent(route) {
                    waitingOffers[id] = nil
                    cancelIncomingBatch(batch, id: id, route: route)
                }
                return true
            }
            waitingOffers[id] = nil
            if m.bool("pause") {
                // The computer paused its batch: keep what arrived for its continuation.
                if let f = incoming[id], !f.ending {
                    keep(f)
                    incoming[id] = nil
                    core.changed()
                }
                return true
            }
            pendingFileAcks.removeValue(forKey: id)
            abort(id, "cancelled", tell: false)
            let outgoingID = m.str("id")
            if let file = outgoing.first(where: { $0.id == outgoingID && $0.deadline != nil }) {
                cancel(file.batch)
            } else { outgoing.removeAll { $0.id == outgoingID } }
        case Proto.T.fileAccept:
            let id = m.str("id")
            if let file = outgoing.first(where: { $0.id == id && $0.state == "offered" }) {
                if current(file) {
                    file.state = "accepted"
                    // The computer kept some ranges: check them against our file before skipping
                    // any byte. Whatever does not check out starts the file at 0.
                    if let raw = m["resume"] as? [Any] {
                        let proposal = raw.compactMap { $0 as? String }
                        if let d = Fx2.verify(file.url, size: file.size, proposal: proposal) {
                            file.off = d.off
                            file.have = d.hashes
                            file.seed = d.whole
                        }
                        sendFor(file, msg("file.resume", ["id": file.id, "off": file.off]))
                    }
                }
                // The ingress route check above already returned for a stale route, so a failure
                // here is the fence (Photos withdrawn, the photo left the selection) or a cancel.
                // Exclusion: an ordinary send has no fence and keeps its old behaviour.
                else if file.fence != nil { cancel(file.batch) }
            }
            pump()
        case "file.resume":
            resume(m)
        case Proto.T.fileRefuse:
            let id = m.str("id")
            pendingFileAcks.removeValue(forKey: id)
            if let file = outgoing.first(where: { $0.id == id }), file.route != nil {
                let recipient = batchRoutes[file.batch]?.name ?? tr("the computer")
                cancel(file.batch)
                if let index = batches.firstIndex(where: { $0.id == file.batch }) { batches[index].cancelled = false }
                shareError = tr("Couldn’t send to {name}", ["name": recipient])
                core.changed()
            } else { outgoing.removeAll { $0.id == id } }
        case Proto.T.fileDone: pendingFileAcks.removeValue(forKey: m.str("id"))
        case Proto.T.filesDone: return outDone(m)
        case "drag.policy": break
        case "drag.start":
            // The computer's pointer crossed over dragging files: they land in Received.
            let id = m.str("drag", max: 128)
            if !id.isEmpty {
                if m.int("files") == 0 { core.send(msg("drag.end", ["drag": id, "result": "dropped", "where": "TwinDesk/Received"])) }
                else { expected[id] = .transfer }
            }
        default: return false
        }
        return true
    }

    // ---- in ----

    private func refuse(_ id: String, _ why: String) { core.send(msg(Proto.T.fileRefuse, ["id": id, "why": why])) }

    private func clean(_ s: String) -> String {
        var n = s.replacingOccurrences(of: "[\\u0000-\\u001f/:\\\\]", with: "_", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        if n.isEmpty || n == "." || n == ".." { n = "file" }
        return String(n.prefix(200))
    }

    private func offer(_ m: JSON) {
        let id = m.str("id", max: 128)
        guard !id.isEmpty, incoming[id] == nil, waitingOffers[id] == nil else { return }
        let drop = m.str("drop")
        guard ["send", "paste", "drag", "rezume"].contains(drop) else { return refuse(id, "not_allowed") }
        let size = m.int64("size", -1)
        guard size >= 0, size <= Proto.fileMaxBytes else { return refuse(id, "too_big") }
        let batchId = (drop == "drag" ? m.str("drag", max: 128) : m.str("batch", max: 128)).isEmpty ? id : (drop == "drag" ? m.str("drag", max: 128) : m.str("batch", max: 128))
        let relRaw = m.str("rel", max: 4096).isEmpty ? m.str("name", max: 4096) : m.str("rel", max: 4096)
        let rel = relRaw.split(separator: "/").map { clean(String($0)) }
        guard let name = rel.last else { return refuse(id, "bad_name") }
        let from = core.link.host?.id ?? ""
        let relPath = rel.joined(separator: "/")
        let keptKey = Self.keptKey(from, relPath, size)
        if keeping[keptKey] != nil {
            // A quick retry must see the queued prefix, on this same link only.
            guard let route = m["_filesRoute"] as? Link.FileRoute ?? core.link.fileRoute() else { return }
            let ticket = UUID()
            waitingOffers[id] = ticket
            io.async {
                DispatchQueue.main.async {
                    guard self.waitingOffers[id] == ticket else { return }
                    self.waitingOffers[id] = nil
                    if self.core.link.fileRouteCurrent(route) { self.offer(m) }
                }
            }
            return
        }
        if batches.contains(where: { $0.id == batchId && $0.dir == "in" && $0.cancelled && !$0.finished }) { return refuse(id, "not_allowed") }
        if let retired = cancelledFileIDs[batchId], retired.isEmpty || retired.contains(id) { return refuse(id, "not_allowed") }
        if !batches.contains(where: { $0.id == batchId && $0.dir == "in" && !$0.finished }) {
            if cancelledFileIDs[batchId] != nil && (drop != "paste" || expected[batchId] != .paste) { return refuse(id, "not_allowed") }
            if expected[batchId] == .paste && drop != "paste" { return refuse(id, "not_allowed") }
            if drop == "paste" && expected[batchId] == nil { return refuse(id, "not_expected") }
            expected[batchId] = nil
            let count = max(1, m.int("count", 1))
            batches.insert(Batch(id: batchId, dir: "in", name: count == 1 ? name : trCount(count, "item"), count: count, bytes: m.int64("bytes", size)), at: 0)
        }
        if drop == "paste", !pasteFileIDs[batchId, default: []].insert(id).inserted { return refuse(id, "not_allowed") }
        // A file the computer may continue: the complete leading ranges we kept for this computer,
        // relative path and size. It writes into the same file, from the offset the computer answers.
        pruneKept()
        if let rec = kept.removeValue(forKey: keptKey) {
            if let proposal = Fx2.propose(rec.hashes, of: size), FileManager.default.fileExists(atPath: rec.url.path),
               let h = try? FileHandle(forUpdating: rec.url) {
                let f = Incoming(id: id, batch: batchId, name: name, rel: relPath, size: size, url: rec.url, handle: h, from: from)
                f.proposal = proposal
                incoming[id] = f
                core.send(msg(Proto.T.fileAccept, ["id": id, "resume": proposal]))
                core.changed()
                return
            }
            try? FileManager.default.removeItem(at: rec.url) // not continuable: the offer starts fresh
        }
        // Keep both: "name 2.ext" when one is already there.
        let target0 = targets[batchId]
        var url = target0?.dir ?? Self.receivedDir
        for seg in rel.dropLast() { url.appendPathComponent(seg, isDirectory: true) }
        let fm = FileManager.default
        let existing = target0 == nil || fm.fileExists(atPath: url.path)
        if (try? fm.createDirectory(at: url, withIntermediateDirectories: true)) != nil, !existing, target0 != nil {
            uploadDestinations[batchId, default: []].insert(url)
        }
        var target = url.appendingPathComponent(name)
        // Keep both, whatever the path: a folder send repeats a relative path across batches, and
        // createFile would silently truncate the file already there.
        let base = (name as NSString).deletingPathExtension, ext = (name as NSString).pathExtension
        var i = 2
        while FileManager.default.fileExists(atPath: target.path) {
            target = url.appendingPathComponent(ext.isEmpty ? "\(base) \(i)" : "\(base) \(i).\(ext)")
            i += 1
        }
        let created = fm.createFile(atPath: target.path, contents: nil)
        if created, target0 != nil { uploadDestinations[batchId, default: []].insert(url) }
        guard created, let h = try? FileHandle(forWritingTo: target) else {
            refuse(id, "not_allowed")
            return finished(batchId, false)
        }
        Self.markPartial(target) // until end() checks it: a later run removes it if it is cut off
        incoming[id] = Incoming(id: id, batch: batchId, name: name, rel: relPath, size: size, url: target, handle: h, from: from)
        core.send(msg(Proto.T.fileAccept, ["id": id]))
        core.changed()
    }

    // The first byte of a receive: where it comes from. A proposal the computer did not honour
    // (no file.resume, or another offset) starts the file over.
    private func begin(_ f: Incoming, _ m: JSON) {
        let off = Fx2.resumeOffset(m.has("off") ? m.int64("off", -1) : nil, proposal: f.proposal, size: f.size)
        if off == 0 {
            // The computer did not start after the proposal: its bytes are cut off, so the
            // proposal no longer names anything in the file.
            f.proposal = []
            f.truncate(atOffset: 0)
        }
        f.seek(toOffset: UInt64(off))
        f.off = off
        if off > 0 {
            if let whole = Fx2.hashRanges(f.url, Fx2.plan(f.size), f.proposal.count)?.whole { f.hash = whole }
        }
    }

    // file.resume: the computer checked what we proposed and starts at off. Anything else means
    // the file starts over.
    private func resume(_ m: JSON) {
        guard let f = incoming[m.str("id", max: 128)], !f.started, !f.ending, !f.proposal.isEmpty else { return }
        let off = Fx2.resumeOffset(m.has("off") ? m.int64("off", -1) : nil, proposal: f.proposal, size: f.size)
        f.off = off
        f.have = off > 0 ? f.proposal : []
        if off > 0 {
            f.seek(toOffset: UInt64(off))
        } else {
            // Not honoured: the prefix goes with the truncation, so it is not proposed again.
            f.proposal = []
            f.truncate(atOffset: 0)
            f.seek(toOffset: 0)
        }
    }

    private func chunk(_ m: JSON) {
        guard let f = incoming[m.str("id", max: 128)], !f.ending else { return }
        if f.pulling && f.stop2 != nil && f.got == 0 { drop2(f) } // fx2 timed out before the first byte
        if f.pulling { return abort(f.id, "out of order", tell: true) }
        let first = !f.started
        f.started = true
        io.async {
            guard f.chunkError == nil else { return }
            if first { self.begin(f, m) }
            guard m.int("seq") == f.seq,
                  let encoded = m["data"] as? String, encoded.utf8.count <= Proto.fileChunkBytes * 2,
                  let d = Data(base64Encoded: encoded),
                  f.off + f.got + Int64(d.count) <= f.size else { return self.chunkFailed(f, "out of order") }
            do { try f.write(d) }
            catch { return self.chunkFailed(f, "write failed: \(error.localizedDescription)") }
            f.seq += 1
            f.hash.update(data: d)
            f.got += Int64(d.count)
            let now = ProcessInfo.processInfo.systemUptime
            guard now - f.reportAt >= 0.1 else { return }
            f.reportAt = now
            let total = f.got
            DispatchQueue.main.async { self.report(f, total) }
        }
    }

    // Main sees immutable byte totals from io, including the tail at end or cancel.
    private func report(_ f: Incoming, _ total: Int64) {
        guard incoming[f.id] === f, total > f.reported else { return }
        addGot(f.batch, total - f.reported)
        f.reported = total
    }

    private func chunkFailed(_ f: Incoming, _ why: String) {
        f.chunkError = why
        DispatchQueue.main.async {
            guard self.incoming[f.id] === f else { return }
            self.abort(f.id, why, tell: true)
        }
    }

    private func end(_ m: JSON) {
        guard let f = incoming[m.str("id", max: 128)], !f.ending else { return }
        if f.pulling { f.heldEnd = m; return }
        f.ending = true
        closing += 1
        io.async {
            f.closeHandle()
            let error = f.chunkError
            let ok = error == nil && f.off + f.got == f.size &&
                (f.fx2Hashes.map { Fx2.same(m["fx2"], $0) } ?? (Data(f.hash.finalize()).hex == m.str("sha256", max: 64)))
            if ok { Self.unmarkPartial(f.url) }
            else { try? FileManager.default.removeItem(at: f.url) }
            DispatchQueue.main.async {
                defer { self.closing -= 1 }
                guard self.incoming[f.id] === f else { return }
                if f.started { self.report(f, f.got) }
                self.incoming[f.id] = nil
                if error != nil {
                    self.core.send(msg(Proto.T.fileCancel, ["id": f.id]))
                } else if ok {
                    self.dropKept(Self.keptKey(f.from, f.rel, f.size))
                    self.core.send(msg(Proto.T.fileDone, ["id": f.id, "ok": true, "path": "TwinDesk/Received/\(f.rel)"]))
                } else {
                    self.core.send(msg(Proto.T.fileDone, ["id": f.id, "ok": false, "error": "checksum"]))
                }
                self.finished(f.batch, ok)
            }
        }
    }

    // Seal admission now. Chunk progress and cleanup must precede the receipt.
    // In-flight pulls still need immediate cancellation (including during copy).
    private func discard(_ files: [Incoming], done: @escaping () -> Void) {
        let active = files.filter { !$0.ending }
        for f in active {
            f.ending = true
            if !f.started {
                f.stopAndClose()
                incoming[f.id] = nil
                try? FileManager.default.removeItem(at: f.url)
            }
        }
        let queued = active.filter { $0.started }
        guard !queued.isEmpty || active.count != files.count else { return done() }
        closing += 1
        io.async {
            for f in queued {
                f.closeHandle()
                try? FileManager.default.removeItem(at: f.url)
            }
            DispatchQueue.main.async {
                defer { self.closing -= 1 }
                for f in queued where self.incoming[f.id] === f {
                    self.report(f, f.got)
                    self.incoming[f.id] = nil
                }
                done()
            }
        }
    }

    private func cancelIncomingBatch(_ batch: String, id: String, route: Link.FileRoute) {
        guard let i = batches.firstIndex(where: { $0.id == batch && $0.dir == "in" && !$0.finished }),
              cancelledFileIDs[batch]?.contains(id) != true,
              pasteFileIDs[batch]?.contains(id) ?? true,
              incoming[id].map({ $0.batch == batch }) ?? true else { return }
        if let ids = pasteFileIDs.removeValue(forKey: batch), !batches[i].pasteWithdrawn {
            cancelledFileIDs[batch, default: []].formUnion(ids)
        } else {
            cancelledFileIDs[batch] = []
        }
        expected[batch] = nil
        let row = batches[i].rowID
        batches[i].cancelled = true
        discard(incoming.values.filter { $0.batch == batch }) {
            guard let i = self.batches.firstIndex(where: { $0.rowID == row && !$0.finished }) else { return }
            self.batches[i].finished = true
            self.batches[i].ok = false
            self.core.link.sendFile(msg(Proto.T.filesDone, ["batch": batch, "ok": false, "cancelled": true, "files": self.batches[i].done]), route: route)
            self.refreshReceivedActivity(for: [batch])
            self.targets.removeValue(forKey: batch)?.done(false)
            self.core.changed()
        }
    }

    private func abort(_ id: String, _ why: String, tell: Bool) {
        guard let f = incoming[id], !f.ending else { return }
        let row = batches.first { $0.id == f.batch && $0.dir == "in" && !$0.finished }?.rowID
        discard([f]) {
            guard self.batches.contains(where: { $0.rowID == row && !$0.finished }) else { return }
            if tell { self.core.send(msg(Proto.T.fileCancel, ["id": id])) }
            NSLog("TwinDesk: file %@: %@", f.name, why)
            self.finished(f.batch, false)
        }
    }

    // file.pull (fast files): GET the bytes of a file we accepted; {failed} when we can't, and the
    // computer sends it as file.chunk.
    private func pull(_ m: JSON) {
        let id = m.str("id", max: 128)
        if m.has("fx2") { return pull2(id, m.int64("size", -1)) }
        if let f = incoming[id], f.pulling, f.stop2 != nil, f.got == 0 { drop2(f) } // fx2 given up on by the computer: fx now
        guard let f = incoming[id], !fxBroken, !f.pulling, !f.started, !f.ending, f.got == 0,
              let req = core.link.fxRequest(id, method: "GET") else {
            core.send(msg(Proto.T.filePull, ["id": id, "failed": true]))
            return
        }
        f.pulling = true
        let tempDir = pullTempDir()
        let onChunk = onPullCopyChunk
        let task = core.link.urlSession.downloadTask(with: req) { [weak self] tmp, res, err in
            guard let self = self else { return }
            var error = err?.localizedDescription
            if error == nil, (res as? HTTPURLResponse)?.statusCode != 200 { error = "HTTP \((res as? HTTPURLResponse)?.statusCode ?? 0)" }
            // The download's file goes away when this returns: moved aside at once (a rename), then
            // copied into ours and hashed off the session's queue.
            var kept: URL?
            if error == nil, let tmp = tmp, !f.isClosed {
                let k = tempDir.appendingPathComponent("fx-" + UUID().uuidString)
                if (try? FileManager.default.moveItem(at: tmp, to: k)) != nil { kept = k } else { error = "move failed" }
            }
            self.io.async {
                defer { if let k = kept { try? FileManager.default.removeItem(at: k) } }
                var hashed: (SHA256, Int64)?
                if let k = kept, !f.isClosed {
                    hashed = Self.copy(k, onChunk: onChunk) { try f.write($0) }
                }
                DispatchQueue.main.async {
                    f.pullTask = nil
                    f.pulling = false
                    guard self.incoming[f.id] === f else { return }
                    guard let (h, n) = hashed, error == nil else {
                        NSLog("TwinDesk: fast file %@: %@", f.name, error ?? "failed")
                        f.truncate(atOffset: UInt64(f.off))
                        f.seek(toOffset: UInt64(f.off))
                        self.fxBroken = true
                        self.core.send(msg(Proto.T.filePull, ["id": f.id, "failed": true]))
                        return
                    }
                    f.hash = h
                    f.got = n
                    self.addGot(f.batch, n)
                    if let e = f.heldEnd { f.heldEnd = nil; self.end(e) }
                }
            }
        }
        f.pullTask = task
        task.resume()
    }

    // The computer gave up on the fx2 fetch before a byte came (fastfile.js PULL_MS) and went the fx or
    // the chunk way: that fetch is stopped and forgotten, the file afresh for the new way. Before,
    // a still-waiting fetch made the fallback fail too ("out of order"): the first send failed.
    private func drop2(_ f: Incoming) {
        NSLog("TwinDesk: fast file (fx2) %@: the computer went another way", f.name)
        f.tries += 1
        let stop = f.stop2
        f.stop2 = nil
        f.pulling = false
        fx2Broken = true // as the computer: the fx way for the rest of the session
        f.fx2Done.stop() // the ranges are truncated back to the prefix: forget them
        stop?()
        // The chunks come at the offset a resume started from; keep that prefix.
        f.truncate(atOffset: UInt64(f.off))
        f.seek(toOffset: UInt64(f.off))
    }

    // file.pull {fx2, size}: its ranges fetched at once, each written at its offset. {failed, fx2}
    // when we can't (before a byte): the computer sends it the fx way.
    private func pull2(_ id: String, _ size: Int64) {
        guard let f = incoming[id], !fxBroken, !fx2Broken, !f.pulling, !f.started, !f.ending, f.got == 0, size == f.size,
              let to = core.link.fx2Target() else {
            core.send(msg(Proto.T.filePull, ["id": id, "failed": true, "fx2": 1]))
            return
        }
        f.pulling = true
        f.tries += 1
        let attempt = f.tries
        f.fx2Done.start(attempt)
        f.stop2 = Fx2.get(to, id: id, url: f.url, size: f.size, have: f.have, record: { i, h in
            // On the connection queue, before the hop: a pause or a dropped session may call
            // keep() on the main queue before the job block runs, and the prefix must be there.
            f.fx2Done.record(i, h, attempt) // kept even if the fetch fails: the prefix is what finished in order
        }, onEnd: { f.fx2Done.end(attempt) }, progress: { [weak self] n in
            guard let self = self, self.incoming[f.id] === f, f.tries == attempt else { return }
            self.addGot(f.batch, n)
        }) { [weak self] r in
            guard let self = self, f.tries == attempt else { return } // dropped: the computer went another way
            f.pulling = false
            f.stop2 = nil
            guard self.incoming[f.id] === f else { return }
            switch r {
            case .success(let hs):
                f.fx2Hashes = hs
                f.got = f.size
                f.off = 0 // got counts the whole file now
                if let e = f.heldEnd { f.heldEnd = nil; self.end(e) }
            case .failure(let e) where e.early:
                NSLog("TwinDesk: fast file (fx2) %@: %@: the fx way for this session", f.name, e.why)
                self.fx2Broken = true
                // Back to the prefix a resume started from: the rest comes as chunks at its
                // offset. Forget the ranges first: their bytes are cut off, and a later record
                // must not bring them back.
                f.fx2Done.stop()
                f.truncate(atOffset: UInt64(f.off))
                f.seek(toOffset: UInt64(f.off))
                self.core.send(msg(Proto.T.filePull, ["id": f.id, "failed": true, "fx2": 1]))
            case .failure(let e):
                self.abort(f.id, "fast file (fx2): \(e.why)", tell: true)
            }
        }
    }

    // The downloaded file's bytes into ours, hashed as they go.
    static func copy(_ from: URL, into: FileHandle) -> (SHA256, Int64)? {
        copy(from) { try into.write(contentsOf: $0) }
    }

    private static func copy(_ from: URL, onChunk: (() -> Void)? = nil, write: (Data) throws -> Void) -> (SHA256, Int64)? {
        guard let r = try? FileHandle(forReadingFrom: from) else { return nil }
        defer { try? r.close() }
        var h = SHA256()
        var n: Int64 = 0
        var buffer = Fx2.ReadBuffer()
        while true {
            guard let d = buffer.read(r) else { return nil }
            if d.isEmpty { break }
            do { try write(d) }
            catch { return nil }
            h.update(data: d)
            n += Int64(d.count)
            onChunk?()
        }
        return (h, n)
    }

    private var lastProgress = -Double.infinity

    private func addGot(_ batch: String, _ n: Int64) {
        guard let i = batches.firstIndex(where: { $0.id == batch && !$0.finished }) else { return }
        batches[i].got += n
        let now = ProcessInfo.processInfo.systemUptime
        guard now - lastProgress >= 0.1 else { return }
        lastProgress = now
        core.changed()
    }

    private func refreshReceivedActivity(for batches: [String]) {
        var changed = false
        var destinations = [Set<URL>]()
        for batch in batches {
            if targets[batch] == nil { changed = true }
            if let upload = uploadDestinations.removeValue(forKey: batch) {
                destinations.append(upload)
            }
        }
        if changed { receivedActivityChanged(); return }
        guard !destinations.isEmpty else { return }
        let pending = destinations
        DispatchQueue.global(qos: .utility).async { [weak self] in
            guard pending.contains(where: { $0.contains(where: Self.affectsReceivedActivity) }) else { return }
            DispatchQueue.main.async { [weak self] in
                self?.receivedActivityChanged()
                self?.core.changed()
            }
        }
    }

    private func finished(_ batch: String, _ ok: Bool) {
        guard let i = batches.firstIndex(where: { $0.id == batch && $0.dir == "in" && !$0.finished }) else { return }
        batches[i].done += 1
        if !ok { batches[i].ok = false }
        if batches[i].done >= batches[i].count {
            pasteFileIDs.removeValue(forKey: batch)
            if batches[i].pasteWithdrawn { cancelledFileIDs[batch] = [] }
            batches[i].finished = true
            let b = batches[i]
            if b.dir == "in" { refreshReceivedActivity(for: [b.id]) }
            if b.dir == "in", let t = targets.removeValue(forKey: b.id) {
                core.send(msg(Proto.T.filesDone, ["batch": b.id, "ok": b.ok, "where": "TwinDesk", "files": b.done]))
                t.done(b.ok)
            } else if b.dir == "in" {
                core.send(msg(Proto.T.filesDone, ["batch": b.id, "ok": b.ok, "where": "TwinDesk/Received", "files": b.done]))
                Notifier.shared.filesIn(b.name, ok: b.ok, from: core.link.host?.name ?? tr("the computer"))
            }
        }
        core.changed()
    }

    // ---- out ----

    // Files shared to TwinDesk from another app ("Open in TwinDesk", "Copy to TwinDesk") land in
    // Documents/Inbox: they go to the computer, from a folder of ours (Inbox is read-only for us).
    private var pendingShares: [URL] = []

    func importInbox() {
        let fm = FileManager.default
        let inbox = Self.documentsLocation.appendingPathComponent("Inbox", isDirectory: true)
        guard let items = try? fm.contentsOfDirectory(at: inbox, includingPropertiesForKeys: nil), !items.isEmpty else { return flushShares() }
        for u in items { adopt(u) }
        flushShares()
    }

    // A file handed to us (onOpenURL with a file, the Inbox): kept in Caches/Outbox until sent.
    func adopt(_ url: URL) {
        let fm = FileManager.default
        let out = Self.outboxLocation
        try? fm.createDirectory(at: out, withIntermediateDirectories: true)
        let dest = out.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? fm.createDirectory(at: dest, withIntermediateDirectories: true)
        let target = dest.appendingPathComponent(url.lastPathComponent)
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        // Ours (Documents/Inbox, temporaryDirectory): moved. Anyone else's — including our own
        // Documents/ and Documents/Received/ opened in place from the Files app
        // (LSSupportsOpeningDocumentsInPlace) — copied, so the original stays where it is.
        let inbox = Self.documentsLocation.appendingPathComponent("Inbox", isDirectory: true)
        let mine = Self.isInside(url, directory: inbox) || Self.isInside(url, directory: fm.temporaryDirectory)
        if !mine || (try? fm.moveItem(at: url, to: target)) == nil { try? fm.copyItem(at: url, to: target) }
        if fm.fileExists(atPath: target.path) { pendingShares.append(target) }
        else { try? fm.removeItem(at: dest) }
    }

    // Files already in Outbox (ShareIn): sent now, or once connected.
    func queue(_ urls: [URL]) {
        pendingShares.append(contentsOf: urls)
        flushShares()
    }

    func flushShares() {
        guard core.connected, !pendingShares.isEmpty, sharePrompt == nil else { return }
        let list = pendingShares
        pendingShares = []
        let targets = shareTargets
        if !targets.isEmpty, let route = core.link.fileRoute() {
            sharePrompt = SharePrompt(files: list, route: route, hostName: core.host?.name ?? tr("the computer"), targets: targets)
            core.changed()
        } else {
            send(list)
        }
    }

    var waitingShares: Int { pendingShares.count }

    // Files picked here (document picker, photos, the share sheet's inbox): offered to the computer.
    @discardableResult
    func send(_ urls: [URL], kind: String = "send", rels: [String]? = nil, to: String = "", route: Link.FileRoute? = nil, batchID: String? = nil, deadline: TimeInterval? = nil, fence: ((() -> Bool) -> Bool)? = nil, cleanup: (() -> Void)? = nil) -> Bool {
        guard core.connected, !urls.isEmpty, cleanup == nil || urls.count == 1 else { return false }
        if let route, !core.link.fileRouteCurrent(route) { return false }
        if let fence, !fence({ true }) { return false }
        if !to.isEmpty {
            guard kind == "send", let route, advertisedRoute == route,
                  shareTargets.contains(where: { $0.id == to }) else { return false }
        }
        let batch = batchID ?? UUID().uuidString
        guard !batches.contains(where: { $0.id == batch }) else { return false }
        var items: [(URL, String, Int64)] = []
        var seen = Set<String>()
        var nextSuffix = [String: Int]()
        for (ui, u) in urls.enumerated() {
            let size = (try? u.resourceValues(forKeys: [.fileSizeKey]).fileSize).flatMap { $0 }.map(Int64.init) ?? 0
            if let r = rels, ui < r.count { items.append((u, r[ui], size)); continue } // a folder's files, their paths kept
            var name = u.lastPathComponent
            if !seen.insert(name).inserted {
                // Earlier suffixes stay taken for the rest of this batch.
                let original = name
                let base = (original as NSString).deletingPathExtension, ext = (original as NSString).pathExtension
                var i = nextSuffix[original] ?? 2
                repeat {
                    name = ext.isEmpty ? "\(base) \(i)" : "\(base) \(i).\(ext)"
                    i += 1
                } while !seen.insert(name).inserted
                nextSuffix[original] = i
            }
            items.append((u, name, size))
        }
        let bytes = items.reduce(Int64(0)) { $0 + $1.2 }
        if let route {
            batchRoutes[batch] = (route, to.isEmpty ? core.host?.name ?? tr("the computer") : shareTargets.first { $0.id == to }?.name ?? tr("the computer"), deadline)
        }
        batches.insert(Batch(id: batch, dir: "out", name: items.count == 1 ? items[0].1 : trCount(items.count, "item"), count: items.count, bytes: bytes), at: 0)
        for (index, it) in items.enumerated() {
            let id = UUID().uuidString
            let leaf = (it.1 as NSString).lastPathComponent
            let file = Outgoing(id: id, url: it.0, name: leaf, size: it.2, batch: batch, route: route, deadline: deadline, fence: fence)
            file.cleanup = cleanup
            outgoing.append(file)
            var fields: JSON = ["id": id, "name": leaf, "size": it.2, "drop": kind, "batch": batch, "rel": it.1,
                                "index": index, "count": items.count, "bytes": bytes]
            if !to.isEmpty { fields["to"] = to }
            if batchCancelIDs[batch] == nil { batchCancelIDs[batch] = id }
            if deadline == nil { pendingFileAcks[id] = batch }
            guard sendFor(file, msg(Proto.T.fileOffer, fields)) else {
                cancel(batch)
                return false
            }
        }
        core.changed()
        return true
    }

    private func current(_ file: Outgoing) -> Bool {
        file.whileActive { true } && (file.route.map { core.link.fileRouteCurrent($0) } ?? core.link.connected)
    }

    @discardableResult
    private func sendFor(_ file: Outgoing, _ message: JSON) -> Bool {
        if let route = file.route { return core.link.sendFile(message, route: route, authorize: file.whileActive) }
        return file.whileActive { core.send(message) }
    }

    private func stopOutgoing(_ batch: String, tell: Bool) {
        let files = outgoing.filter { $0.batch == batch }
        let fenced = Set(files.filter { $0.fence != nil }.map { $0.id })
        for file in files { file.state = "cancelled" }
        outgoing.removeAll { $0.batch == batch }
        let fallback = batchCancelIDs.removeValue(forKey: batch)
        let pending = pendingFileAcks.filter { $0.value == batch }.keys
        for id in pending { pendingFileAcks.removeValue(forKey: id) }
        for file in files { file.stop?() }
        guard tell else { return }
        let ids = Set(files.map { $0.id }).union(pending)
        let cancelIDs = ids.isEmpty ? fallback.map { [$0] } ?? [] : Array(ids)
        for id in cancelIDs {
            // A fenced Save As photo is not in the Mac's batch table (drop.js keeps no batch for
            // it), so an id-only cancel is what ends that request; an ordinary send keeps the
            // batch form its receiver keys on.
            let cancel = fenced.contains(id) ? msg(Proto.T.fileCancel, ["id": id])
                                             : msg(Proto.T.fileCancel, ["id": id, "batch": batch])
            if let route = batchRoutes[batch]?.route { core.link.sendFile(cancel, route: route) }
            else { core.send(cancel) }
        }
    }

    private func failOutgoingFile(_ file: Outgoing) {
        pendingFileAcks.removeValue(forKey: file.id)
        sendFor(file, msg(Proto.T.fileCancel, ["id": file.id]))
    }

    private func pump() {
        if pumping { return }
        guard let f = outgoing.first(where: { $0.state == "accepted" && current($0) }) else { return }
        pumping = true
        f.state = "sending"
        let done = { [weak self] in
            guard let self = self else { return }
            if f.state == "awaitingDone" { f.cleanUpData() }
            else { self.outgoing.removeAll { $0 === f } }
            self.pumping = false
            self.core.changed()
            self.pump()
        }
        if f.route == nil, !fxBroken, !fx2Broken, let to = core.link.fx2Target() {
            f.stop = Fx2.put(to, id: f.id, url: f.url, size: f.size, have: f.have, progress: { [weak self] n in self?.addGot(f.batch, n) }) { [weak self] r in
                guard let self = self else { return }
                if !self.current(f) { return done() }
                switch r {
                case .success(let hs):
                    self.sendFor(f, msg(Proto.T.fileEnd, ["id": f.id, "sha256": Fx2.joined(hs), "fx2": hs]))
                    done()
                case .failure(let e) where e.early:
                    NSLog("TwinDesk: fast file (fx2) %@: %@: the fx way for this session", f.name, e.why)
                    self.fx2Broken = true
                    f.state = "accepted"
                    self.pumping = false
                    self.pump()
                case .failure(let e):
                    NSLog("TwinDesk: send %@: %@", f.name, e.why)
                    self.failOutgoingFile(f)
                    done()
                }
            }
            return
        }
        if f.route == nil, !fxBroken, let req = core.link.fxRequest(f.id, method: "PUT") {
            uploads.async {
                let sha = Self.hashFile(f.url)
                DispatchQueue.main.async {
                    guard let sha = sha else {
                        self.failOutgoingFile(f)
                        return done()
                    }
                    var r = req
                    r.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
                    r.setValue(String(f.size), forHTTPHeaderField: "Content-Length")
                    if !self.current(f) { return done() }
                    let task = self.core.link.urlSession.uploadTask(with: r, fromFile: f.url) { _, res, err in
                        DispatchQueue.main.async {
                            if !self.current(f) { return done() }
                            let code = (res as? HTTPURLResponse)?.statusCode ?? 0
                            if err == nil && (200..<300).contains(code) {
                                self.addGot(f.batch, f.size)
                                if self.current(f) { self.sendFor(f, msg(Proto.T.fileEnd, ["id": f.id, "sha256": sha])) }
                                done()
                            } else {
                                NSLog("TwinDesk: fast file %@: %@ (HTTP %d): file.chunk for this session", f.name, err?.localizedDescription ?? "", code)
                                self.fxBroken = true
                                self.chunks(f, done)
                            }
                        }
                    }
                    f.stop = { task.cancel() }
                    task.resume()
                }
            }
            return
        }
        chunks(f, done)
    }

    // The bytes as base64 file.chunk on the session, while it drains.
    private func chunks(_ f: Outgoing, _ done: @escaping () -> Void) {
        uploads.async {
            var h = f.seed ?? SHA256() // a resume starts the whole-file hash where the kept ranges end
            var seq = 0
            var pending: Int64 = 0
            var reportAt = -Double.infinity
            func report() {
                guard pending > 0 else { return }
                let n = pending
                pending = 0
                DispatchQueue.main.async { self.addGot(f.batch, n) }
            }
            let failed = {
                report()
                DispatchQueue.main.async {
                    self.failOutgoingFile(f)
                    done()
                }
            }
            let disconnected = {
                report()
                DispatchQueue.main.async { self.cancel(f.batch); done() }
            }
            guard let r = try? FileHandle(forReadingFrom: f.url) else { failed(); return }
            defer { try? r.close() }
            if f.off > 0, (try? r.seek(toOffset: UInt64(f.off))) == nil { failed(); return }
            while true {
                if !self.current(f) { disconnected(); return }
                while self.core.link.queued() > 1 << 20 {
                    if !self.current(f) { disconnected(); return }
                    usleep(5000)
                }
                let d: Data
                do { d = try r.read(upToCount: Proto.fileChunkBytes) ?? Data() }
                catch { failed(); return }
                if d.isEmpty { break }
                h.update(data: d)
                guard self.sendFor(f, msg(Proto.T.fileChunk, Fx2.chunkFields(id: f.id, seq: seq, data: d, off: f.off))) else {
                    disconnected()
                    return
                }
                seq += 1
                pending += Int64(d.count)
                let now = ProcessInfo.processInfo.systemUptime
                if now - reportAt >= 0.1 { reportAt = now; report() }
            }
            report()
            let sha = Data(h.finalize()).hex
            DispatchQueue.main.async {
                if self.sendFor(f, msg(Proto.T.fileEnd, ["id": f.id, "sha256": sha])) {
                    // The capture can still cancel its file on the same route until files.done.
                    if f.deadline != nil { f.state = "awaitingDone" }
                } else { self.cancel(f.batch) }
                done()
            }
        }
    }

    // Files › Cancel on a batch on its way: each of its files stopped and the computer told
    // (file.cancel); the batch ends as cancelled.
    func cancel(_ batch: String) {
        guard let i = batches.firstIndex(where: { $0.id == batch && $0.dir == "out" && !$0.finished }) else { return }
        stopOutgoing(batch, tell: true)
        batches[i].finished = true
        batches[i].ok = false
        batches[i].cancelled = true
        batchRoutes.removeValue(forKey: batch)
        core.capture.fileFinished(batch, ok: false)
        core.changed()
    }

    private static func hashFile(_ url: URL) -> String? {
        guard let r = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? r.close() }
        var h = SHA256()
        while true {
            let chunk: Data?
            do { chunk = try r.read(upToCount: 1 << 20) }
            catch { return nil }
            guard let d = chunk, !d.isEmpty else { break }
            h.update(data: d)
        }
        return Data(h.finalize()).hex
    }

    // false only for a batch Files does not own: Hub handles Save As's receipt while the export
    // runs (no out batch exists yet). A batch Files owns is consumed here.
    @discardableResult
    private func outDone(_ m: JSON) -> Bool {
        let id = m.str("batch", max: 128)
        guard let i = batches.firstIndex(where: { $0.id == id && $0.dir == "out" && !$0.finished }) else { return false }
        if let bound = batchRoutes[id],
           m["_filesRoute"] as? Link.FileRoute != bound.route || !core.link.fileRouteCurrent(bound.route) { return true }
        let deadline = batchRoutes[id]?.deadline
        if let deadline {
            if ProcessInfo.processInfo.systemUptime >= deadline {
                cancel(id)
                return true
            }
            if m.bool("ok") && !outgoing.contains(where: { $0.batch == id && $0.state == "awaitingDone" }) { return true }
        }
        let recipient = batchRoutes.removeValue(forKey: id)?.name ?? core.link.host?.name ?? tr("the computer")
        let ok = m.bool("ok")
        if !ok || deadline != nil {
            stopOutgoing(id, tell: false)
        } else {
            batchCancelIDs.removeValue(forKey: id)
            pendingFileAcks = pendingFileAcks.filter { $0.value != id }
        }
        batches[i].finished = true
        batches[i].ok = ok
        batches[i].done = batches[i].count
        core.capture.fileFinished(id, ok: batches[i].ok)
        Notifier.shared.filesOut(batches[i].name, ok: batches[i].ok, to: recipient)
        core.changed()
        return true
    }
}

// Files copied on the computer with its shortcut (⌃⌥C): a notification here, Save brings them over
// (fclip.offer, fclip.paste; FileClip.kt).
final class FileClip: Feature {
    private(set) var offer: (id: String, files: Int, bytes: Int64, names: [String])?

    override func onClosed() { offer = nil }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        switch t {
        case Proto.T.fclipOffer:
            let items = (m["items"] as? [JSON]) ?? []
            let names = items.prefix(3).map { $0.str("name", max: 100) }
            offer = (m.str("id", max: 128), m.int("files", items.count), m.int64("bytes"), names)
            Notifier.shared.fclip(id: offer!.id, names: names, files: offer!.files, from: core.link.host?.name ?? tr("the computer"))
            core.changed()
        case Proto.T.fclipGone:
            guard let route = m["_filesRoute"] as? Link.FileRoute, core.link.fileRouteCurrent(route) else { return true }
            let id = m.str("id", max: 128)
            core.files.withdrawPaste(id)
            if offer?.id == id { offer = nil; Notifier.shared.cancelFclip(); core.changed() }
        case Proto.T.fclipPaste, "fclip.key": break
        default: return false
        }
        return true
    }

    func save(_ id: String? = nil) {
        guard let id = id ?? offer?.id else { return }
        core.files.expectPaste(id)
        core.send(msg(Proto.T.fclipPaste, ["id": id]))
        offer = nil
        core.changed()
    }
}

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
        let owner: ShareOwner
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
        guard let prompt = sharePrompt, prompt.id == id else { return }
        sharePrompt = nil
        // Cancelled: our copies go, and their records, so a restart cannot send them. The
        // person's original file is not ours and stays where it is (discard checks the folder).
        for url in prompt.files { discard(url); forgetRecord(url) }
        core.changed()
    }

    func sendShare(_ id: UUID, to target: String) {
        guard let prompt = sharePrompt, prompt.id == id else { return }
        sharePrompt = nil
        let name = target.isEmpty ? prompt.hostName : prompt.targets.first { $0.id == target }?.name ?? ""
        guard let host = core.host, ShareOwner.goes(prompt.owner, to: ShareOwner(id: host.id, fp: host.fp, token: host.token)),
              core.link.fileRouteCurrent(prompt.route),
              target.isEmpty || shareTargets.contains(where: { $0.id == target }),
              send(prompt.files, to: target, route: prompt.route) else {
            // The computer or pairing changed: these files stay waiting for their own one.
            requeue(prompt.files, prompt.owner)
            shareError = tr("Couldn’t send to {name}", ["name": name.isEmpty ? tr("the computer") : name])
            core.changed()
            return
        }
        // Sent: their records go now, so a restart after this cannot send them a second time.
        for url in prompt.files { forgetRecord(url) }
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
        let id: String, batch: String, name: String, rel: String, size: Int64
        let url: URL
        let handle: FileHandle
        var hash = SHA256()
        var got: Int64 = 0
        var seq = 0
        var pulling = false
        var heldEnd: JSON?
        var fx2Hashes: [String]? // fx2: the ranges' hashes, once every one is in (file.end {fx2} must match)
        var stop2: (() -> Void)? // the fx2 fetch under way
        var tries = 0 // which fetch is the live one (an older one's end is ignored)
        init(id: String, batch: String, name: String, rel: String, size: Int64, url: URL, handle: FileHandle) {
            self.id = id; self.batch = batch; self.name = name; self.rel = rel; self.size = size; self.url = url; self.handle = handle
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
    var busy: Bool { !incoming.isEmpty || !outgoing.isEmpty }
    // What the Doctor's Files row can truthfully name, by direction.
    var receiving: Bool { !incoming.isEmpty }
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
    private let io = DispatchQueue(label: "td.files")
    private var pumping = false

    private(set) var receivedActivityRevision = 0

    private static var receivedLocation: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("Received", isDirectory: true)
    }

    static var receivedDir: URL {
        let d = receivedLocation
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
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
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.flushShares() }
    }

    override func onClosed() {
        advertisedTargets = []
        advertisedRoute = nil
        batchRoutes.removeAll()
        batchCancelIDs.removeAll()
        pendingFileAcks.removeAll()
        expected.removeAll()
        pasteFileIDs.removeAll()
        cancelledFileIDs.removeAll()
        if let prompt = sharePrompt {
            sharePrompt = nil
            // Not lost: they wait for that same computer and pairing to come back.
            requeue(prompt.files, prompt.owner)
            shareError = tr("Couldn’t send to {name}", ["name": prompt.hostName])
        }
        for file in outgoing { file.state = "cancelled"; file.stop?() }
        for f in incoming.values { try? f.handle.close(); try? FileManager.default.removeItem(at: f.url) }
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
                    cancelIncomingBatch(batch, id: id, route: route)
                }
                return true
            }
            pendingFileAcks.removeValue(forKey: id)
            abort(id, "cancelled", tell: false)
            if let file = outgoing.first(where: { $0.id == m.str("id") && $0.deadline != nil }) {
                cancel(file.batch)
            } else { outgoing.removeAll { $0.id == m.str("id") } }
        case Proto.T.fileAccept:
            if let file = outgoing.first(where: { $0.id == m.str("id") && $0.state == "offered" }) {
                if current(file) { file.state = "accepted" }
                // The ingress route check above already returned for a stale route, so a failure
                // here is the fence (Photos withdrawn, the photo left the selection) or a cancel.
                // Exclusion: an ordinary send has no fence and keeps its old behaviour.
                else if file.fence != nil { cancel(file.batch) }
            }
            pump()
        case Proto.T.fileRefuse:
            pendingFileAcks.removeValue(forKey: m.str("id"))
            if let file = outgoing.first(where: { $0.id == m.str("id") }), file.route != nil {
                let recipient = batchRoutes[file.batch]?.name ?? tr("the computer")
                cancel(file.batch)
                if let index = batches.firstIndex(where: { $0.id == file.batch }) { batches[index].cancelled = false }
                shareError = tr("Couldn’t send to {name}", ["name": recipient])
                core.changed()
            } else { outgoing.removeAll { $0.id == m.str("id") } }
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
        guard !id.isEmpty, incoming[id] == nil else { return }
        let drop = m.str("drop")
        guard ["send", "paste", "drag", "rezume"].contains(drop) else { return refuse(id, "not_allowed") }
        let size = m.int64("size", -1)
        guard size >= 0, size <= Proto.fileMaxBytes else { return refuse(id, "too_big") }
        let batchId = (drop == "drag" ? m.str("drag", max: 128) : m.str("batch", max: 128)).isEmpty ? id : (drop == "drag" ? m.str("drag", max: 128) : m.str("batch", max: 128))
        let relRaw = m.str("rel", max: 4096).isEmpty ? m.str("name", max: 4096) : m.str("rel", max: 4096)
        let rel = relRaw.split(separator: "/").map { clean(String($0)) }
        guard let name = rel.last else { return refuse(id, "bad_name") }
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
        if rel.count == 1 || target0 != nil {
            let base = (name as NSString).deletingPathExtension, ext = (name as NSString).pathExtension
            var i = 2
            while FileManager.default.fileExists(atPath: target.path) {
                target = url.appendingPathComponent(ext.isEmpty ? "\(base) \(i)" : "\(base) \(i).\(ext)")
                i += 1
            }
        }
        let created = fm.createFile(atPath: target.path, contents: nil)
        if created, target0 != nil { uploadDestinations[batchId, default: []].insert(url) }
        guard created, let h = try? FileHandle(forWritingTo: target) else {
            refuse(id, "not_allowed")
            return finished(batchId, false)
        }
        incoming[id] = Incoming(id: id, batch: batchId, name: name, rel: rel.joined(separator: "/"), size: size, url: target, handle: h)
        core.send(msg(Proto.T.fileAccept, ["id": id]))
        core.changed()
    }

    private func chunk(_ m: JSON) {
        guard let f = incoming[m.str("id", max: 128)] else { return }
        if f.pulling && f.stop2 != nil && f.got == 0 { drop2(f) } // the computer gave up on fx2 (no bytes in time): its chunks instead
        if f.pulling { return abort(f.id, "out of order", tell: true) }
        guard let d = Data(base64Encoded: m.str("data", max: Proto.fileChunkBytes * 2)), m.int("seq") == f.seq,
              f.got + Int64(d.count) <= f.size else { return abort(f.id, "out of order", tell: true) }
        f.seq += 1
        f.handle.write(d)
        f.hash.update(data: d)
        f.got += Int64(d.count)
        addGot(f.batch, Int64(d.count))
    }

    private func end(_ m: JSON) {
        guard let f = incoming[m.str("id", max: 128)] else { return }
        if f.pulling { f.heldEnd = m; return }
        incoming.removeValue(forKey: f.id)
        try? f.handle.close()
        let ok = f.got == f.size && (f.fx2Hashes.map { Fx2.same(m["fx2"], $0) } ?? (Data(f.hash.finalize()).hex == m.str("sha256", max: 64)))
        if !ok {
            try? FileManager.default.removeItem(at: f.url)
            core.send(msg(Proto.T.fileDone, ["id": f.id, "ok": false, "error": "checksum"]))
            return finished(f.batch, false)
        }
        core.send(msg(Proto.T.fileDone, ["id": f.id, "ok": true, "path": "TwinDesk/Received/\(f.rel)"]))
        finished(f.batch, true)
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
        let files = incoming.values.filter { $0.batch == batch }
        for f in files {
            incoming.removeValue(forKey: f.id)
            f.stop2?()
            try? f.handle.close()
            try? FileManager.default.removeItem(at: f.url)
        }
        batches[i].finished = true
        batches[i].ok = false
        batches[i].cancelled = true
        core.link.sendFile(msg(Proto.T.filesDone, ["batch": batch, "ok": false, "cancelled": true, "files": batches[i].done]), route: route)
        refreshReceivedActivity(for: [batch])
        targets.removeValue(forKey: batch)?.done(false)
        core.changed()
    }

    private func abort(_ id: String, _ why: String, tell: Bool) {
        guard let f = incoming.removeValue(forKey: id) else { return }
        try? f.handle.close()
        try? FileManager.default.removeItem(at: f.url)
        if tell { core.send(msg(Proto.T.fileCancel, ["id": id])) }
        NSLog("TwinDesk: file %@: %@", f.name, why)
        finished(f.batch, false)
    }

    // file.pull (fast files): GET the bytes of a file we accepted; {failed} when we can't, and the
    // computer sends it as file.chunk.
    private func pull(_ m: JSON) {
        let id = m.str("id", max: 128)
        if m.has("fx2") { return pull2(id, m.int64("size", -1)) }
        if let f = incoming[id], f.pulling, f.stop2 != nil, f.got == 0 { drop2(f) } // fx2 given up on by the computer: fx now
        guard let f = incoming[id], !fxBroken, !f.pulling, f.got == 0, f.seq == 0,
              let req = core.link.fxRequest(id, method: "GET") else {
            core.send(msg(Proto.T.filePull, ["id": id, "failed": true]))
            return
        }
        f.pulling = true
        let task = core.link.urlSession.downloadTask(with: req) { [weak self] tmp, res, err in
            guard let self = self else { return }
            var error = err?.localizedDescription
            if error == nil, (res as? HTTPURLResponse)?.statusCode != 200 { error = "HTTP \((res as? HTTPURLResponse)?.statusCode ?? 0)" }
            // The download's file goes away when this returns: moved aside at once (a rename), then
            // copied into ours and hashed off the session's queue.
            var kept: URL?
            if error == nil, let tmp = tmp {
                let k = FileManager.default.temporaryDirectory.appendingPathComponent("fx-" + UUID().uuidString)
                if (try? FileManager.default.moveItem(at: tmp, to: k)) != nil { kept = k } else { error = "move failed" }
            }
            self.io.async {
            var hashed: (SHA256, Int64)?
            if let k = kept { hashed = Self.copy(k, into: f.handle); try? FileManager.default.removeItem(at: k) }
            DispatchQueue.main.async {
                f.pulling = false
                guard self.incoming[f.id] === f else { return }
                guard let (h, n) = hashed, error == nil else {
                    NSLog("TwinDesk: fast file %@: %@", f.name, error ?? "failed")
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
        stop?()
        try? f.handle.truncate(atOffset: 0)
        try? f.handle.seek(toOffset: 0)
    }

    // file.pull {fx2, size}: its ranges fetched at once, each written at its offset. {failed, fx2}
    // when we can't (before a byte): the computer sends it the fx way.
    private func pull2(_ id: String, _ size: Int64) {
        guard let f = incoming[id], !fxBroken, !fx2Broken, !f.pulling, f.got == 0, f.seq == 0, size == f.size,
              let to = core.link.fx2Target() else {
            core.send(msg(Proto.T.filePull, ["id": id, "failed": true, "fx2": 1]))
            return
        }
        f.pulling = true
        f.tries += 1
        let attempt = f.tries
        f.stop2 = Fx2.get(to, id: id, url: f.url, size: f.size, progress: { [weak self] n in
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
                if let e = f.heldEnd { f.heldEnd = nil; self.end(e) }
            case .failure(let e) where e.early:
                NSLog("TwinDesk: fast file (fx2) %@: %@: the fx way for this session", f.name, e.why)
                self.fx2Broken = true
                try? f.handle.truncate(atOffset: 0)
                try? f.handle.seek(toOffset: 0)
                self.core.send(msg(Proto.T.filePull, ["id": f.id, "failed": true, "fx2": 1]))
            case .failure(let e):
                self.abort(f.id, "fast file (fx2): \(e.why)", tell: true)
            }
        }
    }

    // The downloaded file's bytes into ours, hashed as they go.
    private static func copy(_ from: URL, into: FileHandle) -> (SHA256, Int64)? {
        guard let r = try? FileHandle(forReadingFrom: from) else { return nil }
        defer { try? r.close() }
        var h = SHA256()
        var n: Int64 = 0
        while true {
            let d = r.readData(ofLength: 1 << 20)
            if d.isEmpty { break }
            into.write(d)
            h.update(data: d)
            n += Int64(d.count)
        }
        return (h, n)
    }

    private func addGot(_ batch: String, _ n: Int64) {
        if let i = batches.firstIndex(where: { $0.id == batch && !$0.finished }) { batches[i].got += n }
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
    // Each belongs to the computer and pairing current when it was shared (nil: none was paired,
    // so the first one paired may take it), never to whichever computer connects next.
    private struct PendingShare: Equatable {
        let url: URL
        let owner: ShareOwner?
    }
    private var pendingShares: [PendingShare] = []

    // Where the waiting copies live, and where their records do. Caches may be purged by iOS
    // (then a record's file is missing and the entry is dropped, never sent); Application
    // Support is not purged, so the record itself survives.
    static var outboxDir: URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("Outbox", isDirectory: true)
    }
    private let records = ShareRecordStore(
        dir: FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("TwinDesk", isDirectory: true)
            .appendingPathComponent("ShareOutbox", isDirectory: true))
    private var restoredWaiting = false

    // The pairing a share taken now belongs to: the session's computer, else the one last used
    // or first paired. Nil only when no computer is paired.
    private var currentShareOwner: ShareOwner? {
        let host = core.host ?? core.store.lastHostId.flatMap { core.store.host($0) } ?? core.store.hosts().first
        guard let host else { return nil }
        return ShareOwner(id: host.id, fp: host.fp, token: host.token)
    }

    private func requeue(_ urls: [URL], _ owner: ShareOwner?) {
        pendingShares.insert(contentsOf: urls.map { PendingShare(url: $0, owner: owner) }, at: 0)
    }

    func importInbox() {
        restoreWaiting()
        let fm = FileManager.default
        let inbox = fm.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("Inbox", isDirectory: true)
        guard let items = try? fm.contentsOfDirectory(at: inbox, includingPropertiesForKeys: nil), !items.isEmpty else { return flushShares() }
        for u in items { adopt(u) }
        flushShares()
    }

    // At the next start (the first time the app is active in this process): the waiting list is
    // read back from its records. A record that is damaged, whose copy is gone, or whose computer
    // is no longer paired is never sent: only our copy under Caches/Outbox is deleted. A copy with
    // no record (shared before records existed) is left as it was, as today.
    private func restoreWaiting() {
        guard !restoredWaiting else { return }
        restoredWaiting = true
        let fm = FileManager.default
        let hosts = core.store.hosts().map { ShareOwner(id: $0.id, fp: $0.fp, token: $0.token) }
        for found in records.load() {
            let dir = Self.outboxDir.appendingPathComponent(found.key, isDirectory: true)
            guard let record = found.record else {
                // Damaged: never sent. Its folder holds only copies we made.
                try? fm.removeItem(at: dir)
                records.remove(found.key)
                continue
            }
            let url = dir.appendingPathComponent(record.file)
            switch ShareOwner.restore(record, fileExists: fm.fileExists(atPath: url.path), hosts: hosts) {
            case .wait(let owner):
                if !pendingShares.contains(where: { $0.url == url }) {
                    pendingShares.append(PendingShare(url: url, owner: owner))
                }
            case .discard:
                discard(url)
                records.remove(found.key)
            }
        }
    }

    // A file handed to us (onOpenURL with a file, the Inbox): kept in Caches/Outbox until sent.
    func adopt(_ url: URL) {
        let fm = FileManager.default
        let out = Self.outboxDir
        try? fm.createDirectory(at: out, withIntermediateDirectories: true)
        let dest = out.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? fm.createDirectory(at: dest, withIntermediateDirectories: true)
        let target = dest.appendingPathComponent(url.lastPathComponent)
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        // Ours (Inbox, a temporary copy): moved. Anyone else's (opened in place from the Files app,
        // LSSupportsOpeningDocumentsInPlace): copied, the original stays where it is.
        let home = URL(fileURLWithPath: NSHomeDirectory()).resolvingSymlinksInPath().path
        let mine = url.resolvingSymlinksInPath().path.hasPrefix(home + "/") || url.path.hasPrefix(FileManager.default.temporaryDirectory.path)
        if !mine || (try? fm.moveItem(at: url, to: target)) == nil { try? fm.copyItem(at: url, to: target) }
        if fm.fileExists(atPath: target.path) {
            let owner = currentShareOwner
            pendingShares.append(PendingShare(url: target, owner: owner))
            remember(target, owner)
        }
    }

    // Files already in Outbox (ShareIn): sent now, or once connected.
    func queue(_ urls: [URL]) {
        let owner = currentShareOwner
        pendingShares.append(contentsOf: urls.map { PendingShare(url: $0, owner: owner) })
        for url in urls { remember(url, owner) }
        flushShares()
    }

    // The record that lets a waiting copy survive a restart: its Outbox folder is the key, the
    // file's name is in it. Only copies under Outbox are recorded.
    private func remember(_ url: URL, _ owner: ShareOwner?) {
        guard isOurs(url) else { return }
        records.put(ShareOwner.record(file: url.lastPathComponent, owner: owner), for: url.deletingLastPathComponent().lastPathComponent)
    }

    private func forgetRecord(_ url: URL) {
        guard isOurs(url) else { return }
        records.remove(url.deletingLastPathComponent().lastPathComponent)
    }

    private func isOurs(_ url: URL) -> Bool {
        url.deletingLastPathComponent().deletingLastPathComponent().standardizedFileURL == Self.outboxDir.standardizedFileURL
    }

    func flushShares() {
        guard core.connected, !pendingShares.isEmpty, sharePrompt == nil, let host = core.host,
              let route = core.link.fileRoute() else { return }
        // Only what belongs to the computer connected now: another's waits for its own, and a
        // share made before any was paired goes to the first one.
        let now = ShareOwner(id: host.id, fp: host.fp, token: host.token)
        let ready = pendingShares.filter { ShareOwner.goes($0.owner, to: now) }
        guard !ready.isEmpty else { return }
        pendingShares.removeAll { p in ready.contains(where: { $0.url == p.url }) }
        let list = ready.map(\.url)
        let targets = shareTargets
        if !targets.isEmpty {
            sharePrompt = SharePrompt(files: list, route: route, hostName: core.host?.name ?? tr("the computer"), targets: targets, owner: now)
            core.changed()
        } else if send(list, route: route) {
            for url in list { forgetRecord(url) }
        } else {
            pendingShares.insert(contentsOf: ready, at: 0) // the route changed under us: still waiting
        }
    }

    var waitingShares: Int { pendingShares.count }

    // A forgotten computer takes its waiting shares with it. Only our copies in Caches/Outbox
    // are deleted, never the person's original file.
    func forget(_ id: String) {
        let gone = pendingShares.filter { $0.owner?.belongs(to: id) == true }
        pendingShares.removeAll { $0.owner?.belongs(to: id) == true }
        var urls = gone.map(\.url)
        if let prompt = sharePrompt, prompt.owner.belongs(to: id) {
            urls.append(contentsOf: prompt.files)
            sharePrompt = nil
        }
        // A record for that computer still on disk (its copy not held here): drop it too.
        for found in records.load() where found.record?.id == id {
            if let record = found.record {
                urls.append(Self.outboxDir.appendingPathComponent(found.key, isDirectory: true)
                    .appendingPathComponent(record.file))
            }
            records.remove(found.key)
        }
        for url in urls { discard(url); forgetRecord(url) }
        if !urls.isEmpty { core.changed() }
    }

    private func discard(_ url: URL) {
        let fm = FileManager.default
        let out = Self.outboxDir.standardizedFileURL
        guard url.standardizedFileURL.path.hasPrefix(out.path + "/") else { return }
        try? fm.removeItem(at: url)
        let dir = url.deletingLastPathComponent()
        if dir.deletingLastPathComponent().standardizedFileURL == out,
           (try? fm.contentsOfDirectory(atPath: dir.path))?.isEmpty == true {
            try? fm.removeItem(at: dir)
        }
    }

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
        for (ui, u) in urls.enumerated() {
            let size = (try? u.resourceValues(forKeys: [.fileSizeKey]).fileSize).flatMap { $0 }.map(Int64.init) ?? 0
            if let r = rels, ui < r.count { items.append((u, r[ui], size)); continue } // a folder's files, their paths kept
            var name = u.lastPathComponent
            var i = 2
            while !seen.insert(name).inserted {
                let base = (u.lastPathComponent as NSString).deletingPathExtension, ext = (u.lastPathComponent as NSString).pathExtension
                name = ext.isEmpty ? "\(base) \(i)" : "\(base) \(i).\(ext)"
                i += 1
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
            self.pump()
        }
        if f.route == nil, !fxBroken, !fx2Broken, let to = core.link.fx2Target() {
            f.stop = Fx2.put(to, id: f.id, url: f.url, size: f.size, progress: { [weak self] n in self?.addGot(f.batch, n) }) { [weak self] r in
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
            io.async {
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
        io.async {
            var h = SHA256()
            var seq = 0
            let failed = {
                DispatchQueue.main.async {
                    self.failOutgoingFile(f)
                    done()
                }
            }
            let disconnected = {
                DispatchQueue.main.async { self.cancel(f.batch); done() }
            }
            guard let r = try? FileHandle(forReadingFrom: f.url) else { failed(); return }
            defer { try? r.close() }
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
                guard self.sendFor(f, msg(Proto.T.fileChunk, ["id": f.id, "seq": seq, "data": d.base64EncodedString()])) else {
                    disconnected()
                    return
                }
                seq += 1
                let n = Int64(d.count)
                DispatchQueue.main.async { self.addGot(f.batch, n) }
            }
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
            let d = r.readData(ofLength: 1 << 20)
            if d.isEmpty { break }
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

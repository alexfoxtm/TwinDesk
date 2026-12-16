// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The waiting shares' decisions, apart from the app: which computer a share belongs to, which
// copies may be sent now, the one prompt, Forget, and the deletion of our own copies. Files.swift
// supplies the live host store, the transport and the folders; ios/test runs this same code with
// a recording transport, a fake host store and a real temporary folder.
import Foundation

final class WaitingShares {
    // What the app knows about pairings now. saved nil: the store could not be read (locked or an
    // error), which is not the same as no computer paired.
    struct Hosts: Equatable {
        let connected: ShareOwner?
        let saved: [ShareOwner]?
        let lastUsed: String?
    }

    enum Choice: Equatable {
        case known(ShareOwner?)
        case unknown
    }

    struct Prompt: Equatable {
        let files: [URL]
        let owner: ShareOwner
    }

    private struct Entry: Equatable {
        let url: URL
        var owner: ShareOwner?
        var key: String? // its record file, once written
        var record: ShareRecord?
        var ask = false // needs an explicit choice: never auto-send; kept across close and restart
        var needsOwner = false // the store could not be read when it was taken or restored
    }

    private enum Binding {
        case owner(ShareOwner?)
        case ask // no usable identity now: ask, never take a computer that connects later
    }

    let outbox: URL
    let inbox: URL
    let temporary: URL
    let records: ShareRecordSink
    var transport: ([URL]) -> Bool

    private var entries: [Entry] = []
    private var prompted: [Entry] = []
    private var retryRestore = false
    // A send was refused (or a record could not go): try again while still connected.
    private(set) var needsRetry = false

    init(outbox: URL, inbox: URL, temporary: URL, records: ShareRecordSink,
         transport: @escaping ([URL]) -> Bool = { _ in false }) {
        self.outbox = outbox
        self.inbox = inbox
        self.temporary = temporary
        self.records = records
        self.transport = transport
    }

    var waitingCount: Int { entries.count }

    var prompt: Prompt? {
        guard let owner = prompted.first?.owner else { return nil }
        return Prompt(files: prompted.map(\.url), owner: owner)
    }

    // The pairing a share taken now belongs to: the connected computer only while it is still a
    // saved pairing, else the last one used, else the first saved. Unknown when unreadable.
    static func choice(_ hosts: Hosts) -> Choice {
        // Unreadable: the computer seen now is the only identity; it is verified at restore.
        guard let saved = hosts.saved else { return hosts.connected.map { .known($0) } ?? .unknown }
        if let c = hosts.connected, saved.contains(where: { $0 == c }) { return .known(c) }
        if let l = hosts.lastUsed, let h = saved.first(where: { $0.id == l }) { return .known(h) }
        return .known(saved.first)
    }

    private static func binding(_ hosts: Hosts) -> Binding {
        switch choice(hosts) {
        case .known(let owner): return .owner(owner)
        case .unknown: return .ask
        }
    }

    // ---- files in ----

    @discardableResult
    func adopt(_ url: URL, hosts: Hosts) -> URL? { adopt(url, Self.binding(hosts)) }

    @discardableResult
    func adopt(_ url: URL, owner: ShareOwner?) -> URL? { adopt(url, .owner(owner)) }

    // Taken with no usable identity: ask, never resolve it again later.
    @discardableResult
    func adoptAsking(_ url: URL) -> URL? { adopt(url, .ask) }

    // Move only what is certainly disposable (Documents/Inbox, our own temporary folder); copy
    // anything else, so the person's own file is never the one a later cancel or Forget deletes.
    private func adopt(_ url: URL, _ binding: Binding) -> URL? {
        let fm = FileManager.default
        try? fm.createDirectory(at: outbox, withIntermediateDirectories: true)
        let dir = outbox.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        let target = dir.appendingPathComponent(url.lastPathComponent)
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        var ok = false
        if disposable(url), (try? fm.moveItem(at: url, to: target)) != nil {
            ok = true
        } else if (try? fm.copyItem(at: url, to: target)) != nil {
            ok = true
        }
        if !ok { try? fm.removeItem(at: dir); return nil }
        add(target, binding)
        return target
    }

    func disposable(_ url: URL) -> Bool {
        let p = url.standardizedFileURL.path
        return p.hasPrefix(inbox.standardizedFileURL.path + "/")
            || p.hasPrefix(temporary.standardizedFileURL.path + "/")
    }

    func queue(_ urls: [URL], hosts: Hosts) {
        for url in urls { add(url, Self.binding(hosts)) }
    }

    func queue(_ urls: [URL], owner: ShareOwner?) {
        for url in urls { add(url, .owner(owner)) }
    }

    func queueAsking(_ urls: [URL]) {
        for url in urls { add(url, .ask) }
    }

    private func add(_ url: URL, _ binding: Binding) {
        guard !entries.contains(where: { $0.url == url }), !prompted.contains(where: { $0.url == url }) else { return }
        switch binding {
        case .owner(let owner):
            var e = Entry(url: url, owner: owner)
            _ = write(&e) // a failed write leaves today's in-memory behaviour
            entries.append(e)
        case .ask:
            // No identity to claim, but the need to choose is written down so a restart asks
            // instead of sending it to whoever connects.
            var e = Entry(url: url, owner: nil, ask: true)
            _ = write(&e)
            entries.append(e)
        }
    }

    // ---- at the next start ----

    // Reads the records back. `alsoLive` is every copy already owned elsewhere in the app (a
    // transfer offered), so nothing is restored twice. Unreadable pairings delete nothing.
    func restore(alsoLive: Set<URL> = [], hosts: Hosts) {
        let choice = Self.choice(hosts)
        var unreadable = false
        let live = alsoLive.union(entries.map(\.url)).union(prompted.map(\.url))
        for found in records.load() {
            let dir = outbox.appendingPathComponent(found.key, isDirectory: true)
            guard let record = found.record else {
                removeFolder(dir)
                _ = records.remove(found.key)
                continue
            }
            let url = dir.appendingPathComponent(record.file)
            if live.contains(url) { continue }
            guard FileManager.default.fileExists(atPath: url.path) else { _ = records.remove(found.key); continue }
            guard hosts.saved != nil else {
                // Cannot verify any pairing now: delete nothing, send nothing, keep the record.
                insert(Entry(url: url, owner: nil, key: found.key, record: record,
                             ask: record.ask == true, needsOwner: true))
                unreadable = true
                continue
            }
            if let c = hosts.connected, c.owns(record), hosts.saved?.contains(where: { $0 == c }) ?? false {
                insert(Entry(url: url, owner: c, key: found.key, record: record, ask: record.ask == true))
                continue
            }
            switch choice {
            case .unknown:
                insert(Entry(url: url, owner: nil, key: found.key, record: record, needsOwner: true))
                unreadable = true
            case .known:
                let saved = hosts.saved ?? []
                if record.id.isEmpty {
                    insert(Entry(url: url, owner: nil, key: found.key, record: record, ask: record.ask == true))
                } else if let h = saved.first(where: { $0.owns(record) }) {
                    insert(Entry(url: url, owner: h, key: found.key, record: record, ask: record.ask == true))
                } else {
                    discard(url)
                    _ = records.remove(found.key)
                }
            }
        }
        retryRestore = unreadable
    }

    private func insert(_ e: Entry) {
        if !entries.contains(where: { $0.url == e.url }) && !prompted.contains(where: { $0.url == e.url }) {
            entries.append(e)
        }
    }

    // ---- now ----

    // Decides what goes now: one prompt when the computer offers targets, else a send.
    func flush(hosts: Hosts, targets: Bool, alsoLive: Set<URL> = []) {
        if retryRestore { restore(alsoLive: alsoLive, hosts: hosts) }
        guard let connected = hosts.connected else { return }
        // A forgotten computer may still hold the session for a moment: send nothing to it.
        if let saved = hosts.saved, !saved.contains(where: { $0 == connected }) { return }
        let choice = Self.choice(hosts)
        if case .known(_) = choice, hosts.saved != nil { bindNeedingOwner(hosts) }
        let eligible = entries.filter { !$0.needsOwner && ShareOwner.goes($0.owner, to: connected) }
        guard !eligible.isEmpty, prompted.isEmpty else { return }
        if targets {
            var ready: [Entry] = []
            for var e in eligible {
                if e.owner == nil {
                    e.owner = connected // acquired: write it, so a restart cannot give it to another
                    if e.record != nil {
                        if !write(&e) && !removeRecord(e) { continue }
                    }
                }
                ready.append(e)
            }
            guard !ready.isEmpty else { return }
            entries.removeAll { e in ready.contains(where: { $0.url == e.url }) }
            prompted = ready
            needsRetry = false
        } else {
            // An entry that needs a choice waits for one; it does not hold back the others.
            let sendable = eligible.filter { !$0.ask }
            guard !sendable.isEmpty else { return }
            var ready: [Entry] = []
            var removed: [Entry] = []
            for e in sendable {
                if e.record != nil {
                    guard removeRecord(e) else {
                        // Put back what this batch already removed: one failure loses no record.
                        for r in removed { var x = r; _ = write(&x) }
                        needsRetry = true
                        return
                    }
                    removed.append(e)
                }
                ready.append(e)
            }
            guard transport(ready.map(\.url)) else {
                // Refused before acceptance: the durable record goes back, same owner and need.
                for e in ready { var x = e; _ = write(&x) }
                needsRetry = true
                return
            }
            needsRetry = false
            entries.removeAll { e in ready.contains(where: { $0.url == e.url }) }
        }
    }

    private func bindNeedingOwner(_ hosts: Hosts) {
        let saved = hosts.saved ?? []
        var keep: [Entry] = []
        for var e in entries {
            guard e.needsOwner else { keep.append(e); continue }
            if let r = e.record {
                if r.id.isEmpty {
                    e.owner = nil
                    e.needsOwner = false
                    keep.append(e)
                } else if let h = saved.first(where: { $0.owns(r) }) {
                    e.owner = h
                    e.needsOwner = false
                    keep.append(e)
                } else {
                    discard(e.url)
                    _ = records.remove(e.key ?? "")
                }
            } else {
                // No record to check against: never take a computer that merely connected.
                e.needsOwner = false
                e.ask = true
                keep.append(e)
            }
        }
        entries = keep
    }

    // The prompt's files go through `send`: the record first, so a restart cannot send them a
    // second time. False keeps them for an explicit new choice (or the prompt, if a record stayed).
    @discardableResult
    func sendPrompt(_ send: ([URL]) -> Bool) -> Bool {
        guard !prompted.isEmpty else { return false }
        var removed: [Entry] = []
        for e in prompted where e.record != nil {
            guard removeRecord(e) else {
                for r in removed { var x = r; _ = write(&x) }
                needsRetry = true
                return false
            }
            removed.append(e)
        }
        if send(prompted.map(\.url)) {
            prompted = []
            return true
        }
        // Refused before acceptance: back to waiting, with the need for an explicit choice
        // written down, so a restart cannot send it on its own.
        entries.insert(contentsOf: prompted.map { e in
            var e = e
            e.ask = true
            _ = write(&e)
            return e
        }, at: 0)
        prompted = []
        needsRetry = true
        return false
    }

    func dismissPrompt() {
        for e in prompted {
            discard(e.url)
            if e.key != nil { _ = records.remove(e.key!) }
        }
        prompted = []
    }

    // Closing or reopening never clears a choice need; only a successful choice does.
    func closePrompt(ask: Bool = false) {
        entries.insert(contentsOf: prompted.map { e in
            var e = e
            e.ask = e.ask || ask
            return e
        }, at: 0)
        prompted = []
    }

    // ---- the end of an entry ----

    func forget(_ id: String) {
        var gone = entries.filter { $0.owner?.belongs(to: id) == true }
        entries.removeAll { $0.owner?.belongs(to: id) == true }
        gone += prompted.filter { $0.owner?.belongs(to: id) == true }
        prompted.removeAll { $0.owner?.belongs(to: id) == true }
        for e in gone {
            discard(e.url)
            if let key = e.key { _ = records.remove(key) }
        }
        // A record for that computer still on disk (its copy not held here): drop it too.
        for found in records.load() where found.record?.id == id {
            if let r = found.record {
                discard(outbox.appendingPathComponent(found.key, isDirectory: true).appendingPathComponent(r.file))
            }
            _ = records.remove(found.key)
        }
    }

    // Deletes only our own copy: never anything outside Caches/Outbox, never a person's file.
    func discard(_ url: URL) {
        let fm = FileManager.default
        let out = outbox.standardizedFileURL
        guard url.standardizedFileURL.path.hasPrefix(out.path + "/") else { return }
        try? fm.removeItem(at: url)
        let dir = url.deletingLastPathComponent()
        if dir.deletingLastPathComponent().standardizedFileURL == out,
           (try? fm.contentsOfDirectory(atPath: dir.path))?.isEmpty == true {
            try? fm.removeItem(at: dir)
        }
    }

    private func removeFolder(_ dir: URL) {
        guard dir.deletingLastPathComponent().standardizedFileURL == outbox.standardizedFileURL else { return }
        try? FileManager.default.removeItem(at: dir)
    }

    // ---- records ----

    private func write(_ e: inout Entry) -> Bool {
        let key = e.url.deletingLastPathComponent().lastPathComponent
        let record = ShareOwner.record(file: e.url.lastPathComponent, owner: e.owner, ask: e.ask)
        guard records.put(record, for: key) else { return false }
        e.key = key
        e.record = record
        return true
    }

    private func removeRecord(_ e: Entry) -> Bool {
        guard let key = e.key else { return true }
        return records.remove(key)
    }
}

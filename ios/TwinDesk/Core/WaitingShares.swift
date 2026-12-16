// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The waiting shares, decided in plain Swift: the record on disk is the only truth. A file is
// `waiting` (for one exact computer), `choice` (a person must pick) or `sending` (a target was
// written; the transport may have it). Every read, write and delete can fail on its own, and a
// restart can happen after any step: a restart never sends, and a `sending` record becomes
// `choice` because it may already have gone.
import Foundation

final class WaitingShares {
    struct Hosts: Equatable {
        let connected: ShareOwner?
        let saved: [ShareOwner]? // nil: the store could not be read, which is not "none paired"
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

    // One file, as the Files page can show it.
    struct Row: Identifiable, Equatable {
        let id: URL
        let name: String
        let computerId: String
        let state: String // waiting | choice | sending
        let saved: Bool
    }

    enum State: String, Equatable {
        case waiting, choice, sending
    }

    // What the transport did: accepted (it has the file), refused (nothing went), or no answer
    // (it may have gone: `sending` stays).
    enum Answer: Equatable {
        case accepted, refused, noAnswer
    }

    private struct Entry: Equatable {
        let url: URL
        var record: ShareRecord? // nil: not saved (a failed write); a person may still send it
        var state: State
        var owner: ShareOwner?
        var target: String?
    }

    private enum Binding {
        case owner(ShareOwner?)
        case ask
    }

    let outbox: URL
    let inbox: URL
    let temporary: URL
    let records: ShareRecordSink
    var transport: ([URL], String) -> Answer

    private var entries: [Entry] = []
    private var prompted: [Entry] = []
    private(set) var needsRetry = false

    init(outbox: URL, inbox: URL, temporary: URL, records: ShareRecordSink,
         transport: @escaping ([URL], String) -> Answer = { _, _ in .refused }) {
        self.outbox = outbox
        self.inbox = inbox
        self.temporary = temporary
        self.records = records
        self.transport = transport
    }

    var waitingCount: Int { entries.count }

    var rows: [Row] {
        entries.map { e in
            Row(id: e.url, name: e.url.lastPathComponent, computerId: e.owner?.id ?? e.record?.id ?? "",
                state: e.state.rawValue, saved: e.record != nil)
        }
    }

    var prompt: Prompt? {
        guard let owner = prompted.first?.owner else { return nil }
        return Prompt(files: prompted.map(\.url), owner: owner)
    }

    static func choice(_ hosts: Hosts) -> Choice {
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
    @discardableResult
    func adoptAsking(_ url: URL) -> URL? { adopt(url, .ask) }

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

    func queue(_ urls: [URL], hosts: Hosts) { for url in urls { add(url, Self.binding(hosts)) } }
    func queue(_ urls: [URL], owner: ShareOwner?) { for url in urls { add(url, .owner(owner)) } }
    func queueAsking(_ urls: [URL]) { for url in urls { add(url, .ask) } }

    private func add(_ url: URL, _ binding: Binding) {
        guard !contains(url) else { return }
        var e: Entry
        switch binding {
        case .owner(let owner): e = Entry(url: url, state: .waiting, owner: owner)
        case .ask: e = Entry(url: url, state: .choice, owner: nil)
        }
        if !write(&e, state: e.state, owner: e.owner, target: nil) {
            // Not saved: shown, never sent by itself; only a person's tap may send it.
            e.record = nil
            e.state = .choice
        }
        entries.append(e)
    }

    // ---- at the next start ----

    // Old records become choice (never released, so nothing is trusted to send by itself); a
    // `sending` record may already have gone, so it becomes choice too. Outbox copies with no
    // record (the released app's) become choice so the person can send or remove them.
    func restore(hosts: Hosts) {
        var seen = Set<String>()
        guard let founds = records.load() else { return } // unreadable: delete nothing, upgrade nothing
        for found in founds {
            seen.insert(found.key)
            let dir = outbox.appendingPathComponent(found.key, isDirectory: true)
            guard let record = found.record else {
                // Damaged: the file is still shown as a choice, never silently lost.
                if let file = oneFile(dir) {
                    var e = Entry(url: file, state: .choice, owner: nil)
                    if write(&e, state: .choice, owner: nil, target: nil) { entries.append(e) }
                } else {
                    removeFolder(dir)
                    _ = records.remove(found.key)
                }
                continue
            }
            let url = dir.appendingPathComponent(record.file)
            guard FileManager.default.fileExists(atPath: url.path) else { _ = records.remove(found.key); continue }
            if contains(url) { continue }
            var state = State(rawValue: record.state ?? "") ?? .choice
            if state == .sending { state = .choice }
            var owner = ownerOf(record, hosts: hosts)
            if state == .waiting, record.id.isEmpty { state = .choice }
            if state == .waiting, hosts.saved != nil, owner == nil, !record.id.isEmpty {
                // The computer is no longer paired: keep it for the person, but only to remove.
                state = .choice
                owner = nil
            }
            var e = Entry(url: url, record: record, state: state, owner: owner, target: record.target)
            if state != State(rawValue: record.state ?? "") || (state == .choice && record.state == "sending") {
                _ = write(&e, state: state, owner: owner, target: nil)
            }
            entries.append(e)
        }
        // No record: a released copy or a finished transfer's leftovers. Never listed or
        // offered; deleted at start (nothing is reading it yet).
        for name in (try? FileManager.default.contentsOfDirectory(atPath: outbox.path)) ?? [] where !seen.contains(name) {
            removeFolder(outbox.appendingPathComponent(name, isDirectory: true))
        }
    }

    private func oneFile(_ dir: URL) -> URL? {
        guard let items = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil),
              items.count == 1, let file = items.first,
              (try? file.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true else { return nil }
        return file
    }

    private func ownerOf(_ record: ShareRecord, hosts: Hosts) -> ShareOwner? {
        guard !record.id.isEmpty else { return nil }
        if let c = hosts.connected, c.owns(record) { return c }
        return hosts.saved?.first { $0.owns(record) }
    }

    private func contains(_ url: URL) -> Bool {
        entries.contains { $0.url == url } || prompted.contains { $0.url == url }
    }

    // ---- now ----

    func flush(hosts: Hosts, targets: Bool) {
        needsRetry = false
        guard let connected = hosts.connected else { return }
        // A forgotten computer may still hold the session for a moment.
        if let saved = hosts.saved, !saved.contains(where: { $0 == connected }) { return }

        // An owner taken while the store was unreadable is checked now: the exact pairing or a
        // choice. It never blocks another entry.
        if let saved = hosts.saved {
            for var e in entries where !(e.record?.id.isEmpty ?? true) {
                if let h = saved.first(where: { $0.owns(e.record!) }) {
                    e.owner = h
                    replace(e)
                } else if e.record?.state != State.choice.rawValue {
                    _ = write(&e, state: .choice, owner: nil, target: nil)
                    replace(e)
                }
            }
        }

        if targets {
            // Multi-device: a person picks. Nothing is sent before that.
            if prompted.isEmpty {
                var ready: [Entry] = []
                for var e in entries where e.state == .waiting || e.state == .choice {
                    // Another computer's entry is left as it is: it still goes when that one is back.
                    let c = choiceFor(e, hosts: hosts)
                    guard c.ok, c.owner == connected || c.owner == nil else { continue }
                    if e.state == .waiting {
                        guard write(&e, state: .choice, owner: e.owner, target: nil) else { continue }
                        replace(e)
                    }
                    e.owner = c.owner ?? connected
                    ready.append(e)
                }
                if !ready.isEmpty {
                    prompted = ready
                    entries.removeAll { e in prompted.contains(where: { $0.url == e.url }) }
                }
            }
            return
        }

        // Direct: one file at a time, each with its own record.
        for e in entries where e.state == .waiting && e.owner == connected && hosts.saved != nil {
            guard !prompted.contains(where: { $0.url == e.url }) else { continue }
            send(e.url, target: "", former: .waiting)
        }
    }

    // Who a choice entry may go to: its saved owner, or the connected one when it had none.
    private func choiceFor(_ e: Entry, hosts: Hosts) -> (owner: ShareOwner?, ok: Bool) {
        guard let saved = hosts.saved else { return (nil, false) }
        // Not saved: the computer it was taken for is known only here.
        if e.record == nil, let owner = e.owner { return (owner, saved.contains { $0 == owner }) }
        if e.record?.id.isEmpty ?? true { return (hosts.connected, true) }
        guard let h = hosts.saved?.first(where: { $0.id == e.record?.id }) else { return (nil, false) }
        return (h, true)
    }

    // The person chose a target for the prompt: `sending` is written first, and only then may the
    // transport start. A refused send goes back to its former state; if that write fails,
    // `sending` stays and a restart turns it into `choice`.
    @discardableResult
    func sendPrompt(target: String, _ send: ([URL], String) -> Answer) -> Bool {
        guard !prompted.isEmpty else { return false }
        var any = false
        var left: [Entry] = []
        for var e in prompted {
            let former = e.state
            guard write(&e, state: .sending, owner: e.owner, target: target) else {
                left.append(e) // still the former state on disk
                continue
            }
            switch send([e.url], target) {
            case .accepted:
                _ = records.remove(key(e.url))
                any = true
            case .refused:
                _ = write(&e, state: former, owner: e.owner, target: nil)
                left.append(e) // sending if that write failed: a restart makes it a choice
            case .noAnswer:
                left.append(e) // sending stays: a restart makes it a choice, never a resend
            }
        }
        entries.insert(contentsOf: left, at: 0)
        prompted = []
        return any
    }

    @discardableResult
    private func send(_ url: URL, target: String, former: State) -> Bool {
        guard var e = entries.first(where: { $0.url == url }) else { return false }
        guard write(&e, state: .sending, owner: e.owner, target: target) else { return false }
        replace(e)
        switch transport([url], target) {
        case .accepted:
            _ = records.remove(key(url))
            entries.removeAll { $0.url == url }
            return true
        case .refused:
            guard write(&e, state: former, owner: e.owner, target: nil) else {
                needsRetry = true // leaving `sending` is a choice after a restart, never a send
                return false
            }
            replace(e)
            needsRetry = true
            return false
        case .noAnswer:
            replace(e) // sending stays
            return false
        }
    }

    private func replace(_ e: Entry) {
        if let i = entries.firstIndex(where: { $0.url == e.url }) { entries[i] = e }
    }

    // The person asked to send this one: it opens the prompt, or goes now when there is no target.
    // `owner` is the computer the person confirmed (the connected one), written before the prompt.
    // False: its record could not be written, or another prompt is open; it stays on the list.
    @discardableResult
    func choose(_ url: URL, owner: ShareOwner) -> Bool {
        guard prompted.isEmpty, var e = entries.first(where: { $0.url == url }) else { return false }
        if e.owner != owner || e.state != .choice {
            guard write(&e, state: .choice, owner: owner, target: nil) else { return false }
        }
        entries.removeAll { $0.url == url }
        prompted = [e]
        return true
    }

    @discardableResult
    func sendNow(_ url: URL, owner: ShareOwner) -> Bool {
        guard var e = entries.first(where: { $0.url == url }) else { return false }
        if e.owner != owner {
            guard write(&e, state: .choice, owner: owner, target: nil) else { return false }
            replace(e)
        }
        return send(url, target: "", former: e.state)
    }

    func dismissPrompt() {
        for e in prompted {
            discard(e.url)
            _ = records.remove(key(e.url))
        }
        prompted = []
    }

    func closePrompt() {
        // A choice entry stays a choice; a waiting one stays waiting.
        entries.insert(contentsOf: prompted, at: 0)
        prompted = []
    }

    // A person may remove any entry, saved or not.
    func remove(_ url: URL) {
        entries.removeAll { $0.url == url }
        prompted.removeAll { $0.url == url }
        discard(url)
        _ = records.remove(key(url))
    }

    // ---- the end of an entry ----

    func forget(_ id: String) {
        for e in entries + prompted where e.owner?.belongs(to: id) == true || (e.record?.id == id) {
            discard(e.url)
            _ = records.remove(key(e.url))
        }
        entries.removeAll { $0.owner?.belongs(to: id) == true || $0.record?.id == id }
        prompted.removeAll { $0.owner?.belongs(to: id) == true || $0.record?.id == id }
        for found in records.load() ?? [] where found.record?.id == id {
            if let r = found.record {
                discard(outbox.appendingPathComponent(found.key, isDirectory: true).appendingPathComponent(r.file))
            }
            _ = records.remove(found.key)
        }
    }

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

    private func key(_ url: URL) -> String { url.deletingLastPathComponent().lastPathComponent }

    // Writes the record, then makes it the entry's state: a failed write changes nothing.
    private func write(_ e: inout Entry, state: State, owner: ShareOwner?, target: String?) -> Bool {
        let record = ShareOwner.record(file: e.url.lastPathComponent, owner: owner, state: state.rawValue, target: target)
        guard records.put(record, for: key(e.url)) else { return false }
        e.record = record
        e.state = state
        e.owner = owner
        e.target = target
        return true
    }
}

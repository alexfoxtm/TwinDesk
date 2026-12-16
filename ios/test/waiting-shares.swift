// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The waiting shares run as the app runs them, with a record store that can fail each read,
// write and delete on its own, a transport that accepts, refuses or never answers, and a
// restart after any step. Two rules are checked at every point: a file never goes to a
// computer or pairing nobody chose, and a file is never sent twice without a person asking.
// Run from the repository root:
//   swiftc ios/TwinDesk/Core/ShareOwner.swift ios/TwinDesk/Core/ShareRecords.swift ios/TwinDesk/Core/WaitingShares.swift ios/test/waiting-shares.swift -o /tmp/waiting-shares && /tmp/waiting-shares
import Foundation

@main
struct WaitingSharesTest {
    static let fm = FileManager.default
    static var root: URL!

    final class Store: ShareRecordSink {
        let real: ShareRecordStore
        var failLoad = false
        var failPut = Set<String>()
        var failPutOnce = Set<String>()
        var failRemove = Set<String>()
        init(_ dir: URL) { real = ShareRecordStore(dir: dir) }
        func load() -> [ShareRecordStore.Found]? { failLoad ? nil : real.load() }
        func put(_ record: ShareRecord, for key: String) -> Bool {
            if failPutOnce.contains(key) { failPutOnce.remove(key); return false }
            return failPut.contains(key) ? false : real.put(record, for: key)
        }
        func remove(_ key: String) -> Bool {
            failRemove.contains(key) ? false : real.remove(key)
        }
    }

    final class Transport {
        var answer: WaitingShares.Answer = .accepted
        var sent: [(urls: [URL], target: String, host: ShareOwner?)] = []
        var host: ShareOwner?
        func send(_ urls: [URL], _ target: String) -> WaitingShares.Answer {
            if answer == .accepted { sent.append((urls, target, host)) }
            return answer
        }
    }

    static func dir(_ path: String) -> URL {
        let u = root.appendingPathComponent(path)
        try! fm.createDirectory(at: u, withIntermediateDirectories: true)
        return u
    }

    static func file(_ dir: URL, _ name: String) -> URL {
        try! fm.createDirectory(at: dir, withIntermediateDirectories: true)
        let u = dir.appendingPathComponent(name)
        try! Data("x".utf8).write(to: u)
        return u
    }

    static func copy(_ outbox: URL, _ name: String) -> URL {
        let d = outbox.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try! fm.createDirectory(at: d, withIntermediateDirectories: true)
        return file(d, name)
    }

    struct Harness {
        let w: WaitingShares
        let store: Store
        let transport: Transport
        let outbox: URL
        let base: URL
        func restart(hosts: WaitingShares.Hosts) -> WaitingShares {
            let w = WaitingShares(outbox: outbox, inbox: base.appendingPathComponent("Inbox"),
                                  temporary: base.appendingPathComponent("Tmp"), records: store, transport: transport.send)
            w.restore(hosts: hosts)
            return w
        }
    }

    static func harness(_ name: String) -> Harness {
        let base = dir(name)
        let outbox = base.appendingPathComponent("Outbox")
        let records = base.appendingPathComponent("Records")
        for d in [outbox, records, base.appendingPathComponent("Inbox"), base.appendingPathComponent("Tmp")] {
            try! fm.createDirectory(at: d, withIntermediateDirectories: true)
        }
        let store = Store(records)
        let transport = Transport()
        let w = WaitingShares(outbox: outbox, inbox: base.appendingPathComponent("Inbox"),
                              temporary: base.appendingPathComponent("Tmp"), records: store, transport: transport.send)
        return Harness(w: w, store: store, transport: transport, outbox: outbox, base: base)
    }

    static func exists(_ u: URL) -> Bool { fm.fileExists(atPath: u.path) }
    static func key(_ u: URL) -> String { u.deletingLastPathComponent().lastPathComponent }
    static func record(_ s: Store, _ u: URL) -> ShareRecord? { s.real.load()?.first { $0.key == key(u) }?.record }
    static func state(_ s: Store, _ u: URL) -> String? { record(s, u)?.state }

    static let a = ShareOwner(id: "mac-a", fp: "fp-a", token: "tok-a")
    static let b = ShareOwner(id: "mac-b", fp: "fp-b", token: "tok-b")
    static let onlyA = WaitingShares.Hosts(connected: a, saved: [a], lastUsed: nil)
    static let onlyB = WaitingShares.Hosts(connected: b, saved: [b], lastUsed: "mac-b")
    static let unreadable = WaitingShares.Hosts(connected: a, saved: nil, lastUsed: nil)

    static func main() {
        root = fm.temporaryDirectory.appendingPathComponent("td-waiting-\(UUID().uuidString)")
        try! fm.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: root) }

        // The record is the state: waiting -> sending (written first) -> deleted only on accept.
        do {
            let h = harness("states")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], hosts: onlyA)
            precondition(state(h.store, u) == "waiting", "a share starts waiting")
            h.store.failPut = [key(u)]
            h.w.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.isEmpty, "no send unless sending was written")
            h.store.failPut = []
            h.w.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.count == 1 && record(h.store, u) == nil, "accepted: sent once, record gone")
            precondition(h.w.rows.isEmpty, "and it leaves the list")
        }

        // Refused: back to waiting. No answer: sending stays, and a restart turns it into choice,
        // never a resend.
        do {
            let h = harness("answers")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], hosts: onlyA)
            h.transport.answer = .refused
            h.w.flush(hosts: onlyA, targets: false)
            precondition(state(h.store, u) == "waiting", "a refused send goes back to waiting")
            h.transport.answer = .noAnswer
            h.w.flush(hosts: onlyA, targets: false)
            precondition(state(h.store, u) == "sending", "no answer leaves sending")
            let w = h.restart(hosts: onlyA)
            precondition(state(h.store, u) == "choice", "a restart makes sending a choice")
            h.transport.answer = .accepted
            w.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.isEmpty, "a choice is never auto-sent")
        }

        // Finding 1: a failed record removal after acceptance leaves sending; a restart makes it
        // choice and it is not sent to the connected computer. A choice never becomes waiting.
        do {
            let h = harness("finding-1")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], hosts: onlyA)
            h.store.failRemove = [key(u)]
            h.w.flush(hosts: onlyA, targets: false)
            precondition(state(h.store, u) == "sending", "a failed delete leaves sending")
            h.store.failRemove = []
            let w = h.restart(hosts: onlyA)
            precondition(state(h.store, u) == "choice", "restart: choice")
            let before = h.transport.sent.count
            w.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.count == before, "never sent to A again without a choice")
        }

        // Finding 2: a refused send's record goes back; a restart sends it once, not twice.
        do {
            let h = harness("finding-2")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], hosts: onlyA)
            h.transport.answer = .refused
            h.w.flush(hosts: onlyA, targets: false)
            let w = h.restart(hosts: onlyA)
            h.transport.answer = .accepted
            w.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.count == 1, "one send after the restart")
            let w2 = h.restart(hosts: onlyA)
            w2.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.count == 1, "and not a second one")
        }

        // Finding 6: an ownerless entry with a Direct computer can be sent and removed.
        do {
            let h = harness("finding-6")
            let u = copy(h.outbox, "u.txt")
            h.w.queueAsking([u])
            precondition(h.w.rows.first?.computerId == "" && h.w.rows.first?.state == "choice")
            h.w.flush(hosts: onlyA, targets: true)
            precondition(h.w.prompt?.files == [u], "the computer is offered")
            precondition(h.w.sendPrompt(target: "", h.transport.send), "it can be sent")
            precondition(h.transport.sent.count == 1 && record(h.store, u) == nil)
            let v = copy(h.outbox, "v.txt")
            h.w.queueAsking([v])
            h.w.remove(v)
            precondition(!exists(v) && record(h.store, v) == nil, "and removed")
        }

        // Finding 7: an unreadable store is not sent; a failed record write for one file changes
        // no other; a restart between deletion and acceptance is a choice.
        do {
            let h = harness("finding-7")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], hosts: unreadable) // the connected A was seen, but not verified
            h.w.flush(hosts: unreadable, targets: false)
            precondition(h.transport.sent.isEmpty, "no send while the owner is unverified")

            let v = copy(h.outbox, "v.txt")
            let z = copy(h.outbox, "z.txt")
            h.store.failPut = [key(v)]
            h.w.queue([v, z], hosts: onlyA)
            precondition(record(h.store, v) == nil && record(h.store, z) != nil, "one failed write changes no other")

            let s = copy(h.outbox, "s.txt")
            h.w.queue([s], hosts: onlyA)
            h.w.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.contains { $0.urls == [s] }, "sent")
            // A sending record left by a crash before the delete.
            _ = h.store.put(ShareOwner.record(file: s.lastPathComponent, owner: a, state: "sending"), for: key(s))
            let w = h.restart(hosts: onlyA)
            precondition(state(h.store, s) == "choice", "may have gone: choice")
            let before = h.transport.sent.count
            w.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.count == before, "and not sent again")
        }

        // Upgrade: an f01e2de9 record (no state) becomes choice; a released Outbox copy with no
        // record becomes choice and is visible.
        do {
            let h = harness("upgrade")
            let u = copy(h.outbox, "old-record.txt")
            _ = h.store.put(ShareRecord(file: u.lastPathComponent, id: a.id, salt: "00112233445566778899aabbccddeeff",
                                        proof: a.proof(salt: "00112233445566778899aabbccddeeff")), for: key(u))
            let v = copy(h.outbox, "old-copy.txt")
            let p = copy(h.outbox, "wrong-pair.txt")
            let wrong = ShareOwner(id: a.id, fp: a.fp, token: "tok-other")
            _ = h.store.put(ShareOwner.record(file: p.lastPathComponent, owner: wrong, state: "waiting"), for: key(p))
            let w = h.restart(hosts: onlyA)
            precondition(state(h.store, u) == "choice", "an old record is a choice")
            precondition(!exists(v), "a released Outbox copy is deleted, never listed")
            precondition(state(h.store, p) == "choice", "the same id with another pairing is not trusted")
            precondition(w.rows.count == 2, "the old record and the untrusted pair are shown")
            w.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.isEmpty, "neither is auto-sent")
        }

        // A read that fails deletes and upgrades nothing.
        do {
            let h = harness("load-fails")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], hosts: onlyA)
            h.store.failLoad = true
            let w = h.restart(hosts: onlyA)
            precondition(exists(u) && record(h.store, u) != nil && w.rows.isEmpty, "an unreadable store changes nothing")
        }

        // The walk: a restart can happen after every step. At every point, no send went to a
        // computer nobody chose for it, and no file was accepted twice.
        do {
            let h = harness("walk")
            var expected: [URL: ShareOwner] = [:]
            var accepted: [URL: Int] = [:]
            var w = h.w
            func check() {
                for s in h.transport.sent {
                    for u in s.urls {
                        precondition(s.host == expected[u], "sent only where it was chosen: \(u.lastPathComponent)")
                        accepted[u, default: 0] += 1
                        precondition(accepted[u]! <= 1, "never sent twice without a person asking")
                    }
                }
                h.transport.sent = []
            }
            let u = copy(h.outbox, "u.txt")
            expected[u] = a
            h.transport.host = a
            w.queue([u], hosts: onlyA)
            check()
            h.transport.answer = .refused
            w.flush(hosts: onlyA, targets: false); check()
            w = h.restart(hosts: onlyA); check()
            h.transport.answer = .noAnswer
            w.flush(hosts: onlyA, targets: false); check()
            w = h.restart(hosts: onlyA); check()
            h.transport.answer = .accepted
            w.flush(hosts: onlyA, targets: true)
            precondition(w.sendPrompt(target: "", h.transport.send), "the person chooses")
            check()
            w = h.restart(hosts: onlyA); check()
            precondition(accepted[u] == 1, "u went once")

            let g = harness("walk-b")
            let v = copy(g.outbox, "v.txt")
            var wb = g.w
            wb.queue([v], owner: b)
            wb.flush(hosts: WaitingShares.Hosts(connected: a, saved: [a, b], lastUsed: nil), targets: false)
            precondition(g.transport.sent.isEmpty, "B's file never goes to A")
            wb = g.restart(hosts: onlyB)
            g.transport.host = b
            wb.flush(hosts: onlyB, targets: false)
            precondition(g.transport.sent.map(\.urls) == [[v]], "B takes its own once: \(wb.rows)")
        }

        // Rule 1: after acceptance, a restart has no row, no prompt; Remove, Forget and Cancel
        // delete the copy; a copy without a record is deleted at start.
        do {
            let h = harness("rule1")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], hosts: onlyA)
            h.w.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.count == 1)
            let w = h.restart(hosts: onlyA)
            precondition(w.rows.isEmpty && w.prompt == nil, "accepted: nothing comes back")

            let v = copy(h.outbox, "v.txt")
            h.w.queueAsking([v])
            h.w.remove(v)
            precondition(!exists(v) && record(h.store, v) == nil, "Remove deletes the copy")

            let z = copy(h.outbox, "z.txt")
            h.w.queue([z], hosts: onlyA)
            h.w.forget("mac-a")
            precondition(!exists(z) && record(h.store, z) == nil, "Forget deletes the copy")

            let p = copy(h.outbox, "p.txt")
            h.w.queueAsking([p])
            h.w.flush(hosts: onlyA, targets: true)
            h.w.dismissPrompt()
            precondition(!exists(p) && record(h.store, p) == nil, "Cancel deletes the copy")
        }

        // A failed record write is shown as a choice, not left waiting.
        do {
            let h = harness("unsaved")
            let u = copy(h.outbox, "u.txt")
            h.store.failPut = [key(u)]
            h.w.queue([u], hosts: onlyA)
            precondition(h.w.rows.first?.saved == false && h.w.rows.first?.state == "choice", "not saved, not waiting")
        }

        // The exact pairing, and a forgotten session, are checked on a flush too.
        do {
            let h = harness("flush-owner")
            let u = copy(h.outbox, "u.txt")
            let wrong = ShareOwner(id: a.id, fp: a.fp, token: "tok-other")
            h.w.queue([u], owner: wrong)
            h.w.flush(hosts: onlyA, targets: false)
            precondition(state(h.store, u) == "choice", "the same id with another pairing is a choice")

            let v = copy(h.outbox, "v.txt")
            h.w.queue([v], owner: a)
            h.store.failPutOnce = [key(v)] // its owner cannot be demoted to choice now
            let forgotten = WaitingShares.Hosts(connected: a, saved: [b], lastUsed: "mac-b")
            h.w.flush(hosts: forgotten, targets: false)
            h.store.failPut = []
            precondition(h.transport.sent.isEmpty, "a forgotten session gets nothing: \(h.transport.sent.map(\.urls))")
        }

        // Rule 2: with targets, nothing is sent before a person picks; the entry is a choice.
        do {
            let h = harness("rule2")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], hosts: onlyA)
            h.w.flush(hosts: onlyA, targets: true)
            precondition(h.transport.sent.isEmpty, "nothing before the pick")
            precondition(state(h.store, u) == "choice" && h.w.prompt?.files == [u])
            let v = copy(h.outbox, "v.txt")
            let g = harness("rule2-direct")
            g.w.queue([v], hosts: onlyA)
            g.w.flush(hosts: onlyA, targets: false)
            precondition(g.transport.sent.map(\.urls) == [[v]], "no targets: straight to the connected computer")
        }

        // Rule 3: Send… belongs to the computer it names; a target of the sheet works for a
        // re-owned entry.
        do {
            let h = harness("rule3")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], hosts: onlyA)
            h.w.choose(u, owner: b)
            precondition(state(h.store, u) == "choice" && h.w.prompt?.owner == b, "the confirmed computer owns it")
            h.transport.answer = .accepted
            precondition(h.w.sendPrompt(target: "desk_2", h.transport.send), "a target works for it")
            precondition(h.transport.sent.first?.target == "desk_2")
        }

        // Another computer's waiting file is left alone while this one is connected with targets, and
        // still goes by itself when its own is back.
        do {
            let h = harness("other-targets")
            let u = copy(h.outbox, "u.txt")
            let both = { (c: ShareOwner) in WaitingShares.Hosts(connected: c, saved: [a, b], lastUsed: nil) }
            h.w.queue([u], owner: a)
            h.w.flush(hosts: both(b), targets: true)
            precondition(h.w.prompt == nil && state(h.store, u) == "waiting", "B's sheet neither offers nor changes A's file")
            h.w.flush(hosts: both(a), targets: false)
            precondition(h.transport.sent.map(\.urls) == [[u]], "and it goes to A")

            // Not saved: what it was taken for still counts.
            let v = copy(h.outbox, "v.txt")
            h.store.failPut = [key(v)]
            h.w.queue([v], owner: a)
            h.store.failPut = []
            h.w.flush(hosts: both(b), targets: true)
            precondition(h.w.prompt == nil && h.w.rows.map(\.computerId) == ["mac-a"], "B is not offered it, and its row says A")
            h.w.flush(hosts: both(a), targets: true)
            precondition(h.w.prompt?.files == [v], "A is")
        }

        // Send… on a file nobody owns yet: it belongs to the connected computer, the sheet opens,
        // and a failed record write leaves it on the list and blocks nothing.
        do {
            let h = harness("ownerless")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], owner: nil)
            h.store.failPut = [key(u)]
            precondition(!h.w.choose(u, owner: b) && h.w.prompt == nil && h.w.rows.count == 1, "a failed write changes nothing")
            h.store.failPut = []
            precondition(h.w.choose(u, owner: b) && h.w.prompt?.owner == b, "the sheet opens for the connected one")
            h.w.closePrompt()
            h.store.failPut = [key(u)]
            precondition(!h.w.sendNow(u, owner: a) && h.transport.sent.isEmpty, "nothing is sent without its record")
            h.store.failPut = []
            h.transport.answer = .refused
            precondition(!h.w.sendNow(u, owner: a) && h.w.rows.count == 1, "a refusal keeps it")
            h.transport.answer = .accepted
            precondition(h.w.sendNow(u, owner: a) && h.w.rows.isEmpty && record(h.store, u) == nil, "and it goes when it can")
        }

        // Rule 5: a needs-retry is cleared when a flush starts; an unreadable capture is resolved
        // at the next readable flush, to its owner or to choice.
        do {
            let h = harness("rule5")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], hosts: onlyA)
            h.transport.answer = .refused
            h.w.flush(hosts: onlyA, targets: false)
            precondition(h.w.needsRetry)
            h.w.flush(hosts: onlyA, targets: true)
            precondition(!h.w.needsRetry, "a flush starts clean")

            let v = copy(h.outbox, "v.txt")
            h.w.queue([v], hosts: unreadable) // the seen A is written, not verified
            h.w.flush(hosts: WaitingShares.Hosts(connected: b, saved: [b], lastUsed: "mac-b"), targets: false)
            precondition(state(h.store, v) == "choice", "unproved owner becomes a choice")
        }

        // Rule 6: a damaged record with its file there is a choice row, not a silent delete.
        do {
            let h = harness("damaged")
            let dir = h.outbox.appendingPathComponent(UUID().uuidString, isDirectory: true)
            try! fm.createDirectory(at: dir, withIntermediateDirectories: true)
            let u = file(dir, "d.txt")
            try! Data("{not json".utf8).write(to: h.base.appendingPathComponent("Records/\(dir.lastPathComponent).json"))
            let w = h.restart(hosts: onlyA)
            precondition(w.rows.first?.state == "choice" && exists(u), "shown as a choice")
        }

        // Files wires the list and the decisions; ShareIn and DropIn keep the capture.
        let root = URL(fileURLWithPath: fm.currentDirectoryPath)
        let files = (try? String(contentsOf: root.appendingPathComponent("ios/TwinDesk/Core/Files.swift"), encoding: .utf8)) ?? ""
        let view = (try? String(contentsOf: root.appendingPathComponent("ios/TwinDesk/UI/FilesView.swift"), encoding: .utf8)) ?? ""
        let shareIn = (try? String(contentsOf: root.appendingPathComponent("ios/TwinDesk/Core/ShareIn.swift"), encoding: .utf8)) ?? ""
        let dropIn = (try? String(contentsOf: root.appendingPathComponent("ios/TwinDesk/UI/DropIn.swift"), encoding: .utf8)) ?? ""
        precondition(files.contains("waiting.restore(") && files.contains("waiting.flush("), "Files runs the model")
        precondition(files.contains("outboxCopies ? { [weak self] in self?.waiting.discard(it.0) }"), "the transfer owns the copy")
        precondition(files.components(separatedBy: "outboxCopies: true) else").count == 3, "also when it was picked in the sheet, with or without a target")
        precondition(files.contains("No computer is connected."), "offline Send… says why")
        precondition(files.contains("fileRouteSessionCurrent"), "a prompt send survives a transport move")
        precondition(files.contains("waiting.forget("), "Forget reaches the waiting list")
        precondition(view.contains("Waiting to send") && view.contains("Choose a computer"), "the list is on the Files page")
        precondition(shareIn.contains("queue(files, owner: s.owner)") && shareIn.contains("queueAsking(files)"), "ShareIn keeps the capture")
        precondition(shareIn.contains("s.owner = st.2") && shareIn.contains("s.ownerKnown = st.3"), "ShareIn keeps what hello captured")
        precondition(dropIn.contains("adopt(u, owner: capture.owner)") && dropIn.contains("adoptAsking(u)"), "DropIn keeps the capture")
        print("waiting shares: record states, failed steps, restart, upgrade, and the two rules at every step")
    }
}

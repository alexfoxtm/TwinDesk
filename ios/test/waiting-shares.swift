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

        // The record is the state: waiting -> sending (written first) -> deleted only at files.done.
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
            precondition(h.transport.sent.count == 1, "accepted: sent once")
            precondition(state(h.store, u) == "sending" && exists(u), "the record and copy stay until files.done")
            h.w.finished([u], ok: true)
            precondition(record(h.store, u) == nil && !exists(u), "files.done with ok ends it")
            precondition(h.w.rows.isEmpty, "and it leaves the list")
        }

        // Refused: a choice with its copy kept. No answer: sending stays, and a restart turns it
        // into choice, never a resend.
        do {
            let h = harness("answers")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], hosts: onlyA)
            h.transport.answer = .refused
            h.w.flush(hosts: onlyA, targets: false)
            precondition(state(h.store, u) == "choice" && exists(u), "a refused send is a choice, its copy kept")
            h.transport.answer = .noAnswer
            precondition(!h.w.sendNow(u, owner: a), "no answer: nothing is confirmed")
            precondition(state(h.store, u) == "sending", "no answer leaves sending")
            let w = h.restart(hosts: onlyA)
            precondition(state(h.store, u) == "choice" && exists(u), "a restart makes sending a choice, copy kept")
            h.transport.answer = .accepted
            w.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.isEmpty, "a choice is never auto-sent")
        }

        // Finding 1: a failed record removal at files.done leaves sending; a restart drops it
        // with its copy gone, and it is never sent again. A choice never becomes waiting.
        do {
            let h = harness("finding-1")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], hosts: onlyA)
            h.w.flush(hosts: onlyA, targets: false)
            h.store.failRemove = [key(u)]
            h.w.finished([u], ok: true)
            precondition(state(h.store, u) == "sending", "a failed delete leaves sending")
            h.store.failRemove = []
            let w = h.restart(hosts: onlyA)
            precondition(!w.rows.contains { $0.id == u }, "its copy went with ok: no row comes back")
            let before = h.transport.sent.count
            w.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.count == before, "never sent again without a choice")
        }

        // Finding 2: a refused send's record is a choice; a person's send goes once, not twice.
        do {
            let h = harness("finding-2")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], hosts: onlyA)
            h.transport.answer = .refused
            h.w.flush(hosts: onlyA, targets: false)
            let w = h.restart(hosts: onlyA)
            h.transport.answer = .accepted
            precondition(w.sendNow(u, owner: a), "the person sends it")
            precondition(h.transport.sent.count == 1, "one send")
            w.finished([u], ok: true)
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
            precondition(h.transport.sent.count == 1)
            h.w.finished([u], ok: true)
            precondition(record(h.store, u) == nil && !exists(u), "files.done with ok ends it")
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
            precondition(h.transport.sent.flatMap(\.urls).contains(s), "sent")
            // A sending record left by a crash before the delete.
            _ = h.store.put(ShareOwner.record(file: s.lastPathComponent, owner: a, state: "sending"), for: key(s))
            let w = h.restart(hosts: onlyA)
            precondition(state(h.store, s) == "choice", "may have gone: choice")
            let before = h.transport.sent.count
            w.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.count == before, "and not sent again")
        }

        // Upgrade: an f01e2de9 record (no state) becomes choice; a released Outbox copy with no
        // record is deleted at start, never listed (3.3.4 wrote no records).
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

        // Rule 1: once files.done says ok, a restart has no row, no prompt; Remove, Forget and
        // Cancel delete the copy; a copy without a record is deleted at start.
        do {
            let h = harness("rule1")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], hosts: onlyA)
            h.w.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.count == 1)
            h.w.finished([u], ok: true)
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
            h.w.finished([u], ok: true)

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
            precondition(h.w.sendNow(u, owner: a), "and it goes when it can")
            h.w.finished([u], ok: true)
            precondition(h.w.rows.isEmpty && record(h.store, u) == nil, "files.done with ok ends it")
        }

        // Rule 5: an unreadable capture is resolved at the next readable flush, to its owner or to
        // choice; a refusal is a choice, so there is nothing to retry.
        do {
            let h = harness("rule5")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], hosts: onlyA)
            h.transport.answer = .refused
            h.w.flush(hosts: onlyA, targets: false)
            precondition(!h.w.needsRetry && state(h.store, u) == "choice", "a refusal needs no retry")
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

        // Lane 745-1: an unreadable record keeps its copy and record; the read after unlock
        // restores it.
        do {
            let h = harness("unreadable-kept")
            let dir = h.outbox.appendingPathComponent("K1", isDirectory: true)
            try! fm.createDirectory(at: dir, withIntermediateDirectories: true)
            let u = file(dir, "u.txt")
            // A record that cannot be read now: a folder where its file should be.
            try! fm.createDirectory(at: h.base.appendingPathComponent("Records/K1.json"), withIntermediateDirectories: true)
            let w = h.restart(hosts: onlyA)
            precondition(exists(u), "an unreadable record never deletes its copy")
            precondition(w.rows.isEmpty, "and nothing is shown yet")
            // Unlocked: the record can be read, and restore runs again.
            try! fm.removeItem(at: h.base.appendingPathComponent("Records/K1.json"))
            _ = h.store.put(ShareOwner.record(file: "u.txt", owner: a, state: "waiting"), for: "K1")
            w.restore(hosts: onlyA)
            precondition(w.rows.count == 1 && w.rows.first?.computerId == "mac-a", "after unlock it is read")
            h.transport.answer = .accepted
            w.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.map(\.urls) == [[u]], "and can go")
        }

        // Lane 745-3: a send keeps its record and copy until files.done with ok; a kill turns it
        // into a choice, never a resend, and the copy can go again.
        do {
            let h = harness("until-done")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], hosts: onlyA)
            h.w.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.map(\.urls) == [[u]], "sent")
            precondition(exists(u) && state(h.store, u) == "sending", "kept while it is on its way")
            let w = h.restart(hosts: onlyA) // a kill before files.done
            precondition(state(h.store, u) == "choice", "a kill makes it a choice")
            precondition(exists(u), "and the copy is still there to go again")
            w.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.count == 1, "never resent by itself")
            precondition(w.sendNow(u, owner: a), "the person may send it again")
            precondition(h.transport.sent.count == 2, "once more")
            w.finished([u], ok: true)
            precondition(!exists(u) && record(h.store, u) == nil, "only files.done with ok ends it")
        }

        // A sending entry is held: it cannot be chosen or sent again, and its record and copy
        // stay as they are until files.done.
        do {
            let h = harness("sending-hold")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], hosts: onlyA)
            h.w.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.count == 1 && state(h.store, u) == "sending", "on its way")
            precondition(!h.w.choose(u, owner: a) && h.w.prompt == nil, "a sending entry is not chosen")
            precondition(!h.w.sendNow(u, owner: a), "nor sent again")
            precondition(h.transport.sent.count == 1, "no second send")
            precondition(exists(u) && state(h.store, u) == "sending", "its record and copy are untouched")
            h.w.finished([u], ok: true)
        }

        // Lane 745-3: a batch that failed or was cancelled keeps its copy and is a choice.
        do {
            let h = harness("failed-done")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], hosts: onlyA)
            h.w.flush(hosts: onlyA, targets: false)
            h.w.finished([u], ok: false)
            precondition(state(h.store, u) == "choice" && exists(u), "a failed files.done keeps the copy as a choice")
            let w = h.restart(hosts: onlyA)
            precondition(w.rows.count == 1, "it is still listed")
        }

        // Lane 745-4: a share made before any computer was paired goes to the first connected
        // saved computer, and that owner is written before the send.
        do {
            let h = harness("no-owner")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], owner: nil)
            precondition(h.w.rows.first?.computerId == "", "nobody owns it yet")
            h.w.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.map(\.urls) == [[u]], "the first connected saved computer takes it")
            precondition(record(h.store, u)?.id == a.id, "its owner was written")
        }

        // Lane 745-5: re-pairing the same computer keeps its id on the choice record and drops
        // only the proof; Forget of it still finds the file.
        do {
            let h = harness("re-pair")
            let u = copy(h.outbox, "u.txt")
            h.w.queue([u], owner: a)
            let a2 = ShareOwner(id: a.id, fp: "fp-2", token: "tok-2")
            let hosts = WaitingShares.Hosts(connected: a2, saved: [a2], lastUsed: nil)
            h.w.flush(hosts: hosts, targets: false)
            precondition(state(h.store, u) == "choice", "the other pairing is a choice")
            precondition(record(h.store, u)?.id == a.id && record(h.store, u)?.proof == "", "the id stays, only the proof goes")
            let w = h.restart(hosts: hosts)
            precondition(w.rows.first?.computerId == a.id, "a restart still shows the computer")
            w.forget(a.id)
            precondition(!exists(u) && record(h.store, u) == nil, "Forget still sees the file")
        }

        // Lane 745-6: several waiting files are one record each, but one send call.
        do {
            let h = harness("one-call")
            let u = [copy(h.outbox, "u.txt"), copy(h.outbox, "v.txt"), copy(h.outbox, "w.txt")]
            h.w.queue(u, hosts: onlyA)
            h.w.flush(hosts: onlyA, targets: false)
            precondition(h.transport.sent.count == 1 && Set(h.transport.sent[0].urls) == Set(u), "one send call for all")
            for f in u { precondition(state(h.store, f) == "sending", "each keeps its own record") }
        }

        // Files wires the list and the decisions; ShareIn and DropIn keep the capture.
        let root = URL(fileURLWithPath: fm.currentDirectoryPath)
        let files = (try? String(contentsOf: root.appendingPathComponent("ios/TwinDesk/Core/Files.swift"), encoding: .utf8)) ?? ""
        let view = (try? String(contentsOf: root.appendingPathComponent("ios/TwinDesk/UI/FilesView.swift"), encoding: .utf8)) ?? ""
        let shareIn = (try? String(contentsOf: root.appendingPathComponent("ios/TwinDesk/Core/ShareIn.swift"), encoding: .utf8)) ?? ""
        let dropIn = (try? String(contentsOf: root.appendingPathComponent("ios/TwinDesk/UI/DropIn.swift"), encoding: .utf8)) ?? ""
        precondition(files.contains("waiting.restore(") && files.contains("waiting.flush("), "Files runs the model")
        precondition(!files.contains("waiting.discard(it.0)"), "the transfer never deletes the Outbox copy")
        precondition(files.contains("endOutbox(id, ok: true)") && files.contains("endOutbox(batch, ok: false)"), "files.done ok, or a close, cancel or refusal, ends it")
        precondition(files.contains("protectedDataDidBecomeAvailableNotification"), "the list is read again after unlock")
        precondition(files.components(separatedBy: "outboxCopies: true) else").count == 3, "also when it was picked in the sheet, with or without a target")
        precondition(files.contains("No computer is connected."), "offline Send… says why")
        precondition(files.contains("fileRouteSessionCurrent"), "a prompt send survives a transport move")
        precondition(files.contains("waiting.forget("), "Forget reaches the waiting list")
        precondition(view.contains("Waiting to send") && view.contains("Choose a computer"), "the list is on the Files page")
        if let hold = view.range(of: "if row.state == \"sending\""),
           let send = view.range(of: "Button(tr(\"Send…\"))"),
           let remove = view.range(of: "Button(tr(\"Remove\"), role: .destructive)") {
            precondition(hold.lowerBound < send.lowerBound && hold.lowerBound < remove.lowerBound
                         && view[hold.upperBound..<send.lowerBound].contains("} else {"),
                         "a sending row offers neither Send nor Remove")
        } else {
            preconditionFailure("the waiting row hides Send and Remove while sending")
        }
        precondition(shareIn.contains("queue(files, owner: s.owner)") && shareIn.contains("queueAsking(files)"), "ShareIn keeps the capture")
        precondition(shareIn.contains("s.owner = st.2") && shareIn.contains("s.ownerKnown = st.3"), "ShareIn keeps what hello captured")
        precondition(dropIn.contains("adopt(u, owner: capture.owner)") && dropIn.contains("adoptAsking(u)"), "DropIn keeps the capture")
        print("waiting shares: record states, kept until files.done, failed steps, restart, upgrade, and the two rules at every step")
    }
}

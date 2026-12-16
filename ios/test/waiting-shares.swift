// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The waiting shares' decisions run as the app runs them: a recording transport, a fake host
// store and a real temporary folder, with no device, session or Keychain. Run from the
// repository root:
//   swiftc ios/TwinDesk/Core/ShareOwner.swift ios/TwinDesk/Core/ShareRecords.swift ios/TwinDesk/Core/WaitingShares.swift ios/test/waiting-shares.swift -o /tmp/waiting-shares && /tmp/waiting-shares
import Foundation

@main
struct WaitingSharesTest {
    static let fm = FileManager.default
    static var root: URL!

    final class Store: ShareRecordSink {
        let real: ShareRecordStore
        var failPut = false
        var failRemove = false
        var failRemoveKeys = Set<String>()
        init(_ dir: URL) { real = ShareRecordStore(dir: dir) }
        func load() -> [ShareRecordStore.Found] { real.load() }
        func put(_ record: ShareRecord, for key: String) -> Bool { failPut ? false : real.put(record, for: key) }
        func remove(_ key: String) -> Bool {
            failRemove || failRemoveKeys.contains(key) ? false : real.remove(key)
        }
    }

    final class Transport {
        var sent: [[URL]] = []
        var ok = true
        func send(_ urls: [URL]) -> Bool {
            guard ok else { return false }
            sent.append(urls)
            return true
        }
    }

    static func dir(_ path: String) -> URL {
        let u = root.appendingPathComponent(path)
        try! fm.createDirectory(at: u, withIntermediateDirectories: true)
        return u
    }

    static func file(_ dir: URL, _ name: String, _ text: String = "x") -> URL {
        try! fm.createDirectory(at: dir, withIntermediateDirectories: true)
        let u = dir.appendingPathComponent(name)
        try! Data(text.utf8).write(to: u)
        return u
    }

    static func copy(_ outbox: URL, _ name: String) -> URL {
        let d = outbox.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try! fm.createDirectory(at: d, withIntermediateDirectories: true)
        return file(d, name)
    }

    static func harness(_ name: String) -> (WaitingShares, Store, Transport, URL, URL) {
        let base = dir(name)
        let outbox = base.appendingPathComponent("Outbox")
        let records = base.appendingPathComponent("Records")
        let inbox = base.appendingPathComponent("Inbox")
        let tmp = base.appendingPathComponent("Tmp")
        for d in [outbox, records, inbox, tmp] { try! fm.createDirectory(at: d, withIntermediateDirectories: true) }
        let store = Store(records)
        let transport = Transport()
        let w = WaitingShares(outbox: outbox, inbox: inbox, temporary: tmp, records: store, transport: transport.send)
        return (w, store, transport, outbox, base)
    }

    static func exists(_ u: URL) -> Bool { fm.fileExists(atPath: u.path) }

    static func key(_ u: URL) -> String { u.deletingLastPathComponent().lastPathComponent }

    static func record(_ s: Store, _ u: URL) -> ShareRecord? { s.load().first { $0.key == key(u) }?.record }

    static func main() {
        root = fm.temporaryDirectory.appendingPathComponent("td-waiting-\(UUID().uuidString)")
        try! fm.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: root) }

        let a = ShareOwner(id: "mac-a", fp: "fp-a", token: "tok-a")
        let b = ShareOwner(id: "mac-b", fp: "fp-b", token: "tok-b")
        let onlyA = WaitingShares.Hosts(connected: a, saved: [a], lastUsed: nil)
        let unreadable = WaitingShares.Hosts(connected: a, saved: nil, lastUsed: nil)
        let staleConnected = WaitingShares.Hosts(connected: a, saved: [b], lastUsed: "mac-b")

        // 1. A failed or stale choice never turns into another recipient: it prompts again, and
        //    with no targets it waits instead of auto-sending.
        do {
            let (w, store, transport, outbox, _) = harness("stale")
            let u = copy(outbox, "one.txt")
            w.queue([u], hosts: onlyA)
            w.flush(hosts: onlyA, targets: true)
            precondition(w.prompt?.files == [u], "the sheet offers the waiting file")
            transport.ok = false
            precondition(!w.sendPrompt(transport.send), "the chosen target is gone")
            precondition(transport.sent.isEmpty, "nothing was sent")
            precondition(w.prompt == nil, "the old prompt is gone")
            precondition(w.waitingCount == 1, "it still waits in memory for a new choice")
            transport.ok = true
            w.flush(hosts: onlyA, targets: false)
            precondition(transport.sent.isEmpty, "a failed choice never auto-sends to the connected computer")
            w.flush(hosts: onlyA, targets: true)
            precondition(w.prompt?.files == [u], "it asks again for a new choice")
            let kept = record(store, u)
            precondition(kept?.ask == true && kept?.id == "mac-a", "the choice need is written with its owner, for a restart")
        }

        // 2. adopt moves only disposable staging files; a person's own file is copied, so Cancel
        //    or Forget never deletes their only copy.
        do {
            let (w, _, _, outbox, base) = harness("adopt")
            let person = file(base.appendingPathComponent("Documents/Received"), "keep.txt", "mine")
            let inbox = file(base.appendingPathComponent("Inbox"), "stage.txt", "ours")
            let p = w.adopt(person, hosts: onlyA)
            let i = w.adopt(inbox, hosts: onlyA)
            precondition(p != nil && i != nil)
            precondition(exists(person), "the person's file stays where it was")
            precondition(!exists(inbox), "the Inbox staging file is moved, not left behind")
            precondition(p!.path.hasPrefix(outbox.path + "/") && i!.path.hasPrefix(outbox.path + "/"))
            w.forget("mac-a")
            precondition(!exists(p!) && !exists(i!), "our copies go with Forget")
            precondition(exists(person), "never the person's only copy")
            w.discard(person)
            precondition(exists(person), "discard deletes nothing outside Outbox")

            let (w2, _, _, _, base2) = harness("dismiss")
            let mine = file(base2.appendingPathComponent("Documents/Received"), "keep2.txt", "mine")
            let d = w2.adopt(mine, hosts: onlyA)!
            w2.flush(hosts: onlyA, targets: true)
            precondition(w2.prompt?.files == [d])
            w2.dismissPrompt()
            precondition(!exists(d), "Cancel deletes our copy")
            precondition(exists(mine), "never the person's file")
        }

        // 3. A prompt already open (or a transfer already offered) is not restored a second time.
        do {
            let (w, _, _, outbox, _) = harness("restore-live")
            let u = copy(outbox, "p.txt")
            w.queue([u], hosts: onlyA)
            w.flush(hosts: onlyA, targets: true)
            precondition(w.prompt?.files == [u])
            w.restore(hosts: onlyA)
            precondition(w.waitingCount == 0, "a prompted file is not queued again")
            precondition(w.prompt?.files == [u], "and the prompt stays")

            let v = copy(outbox, "t.txt")
            let store = (w.records as! Store)
            _ = store.put(ShareOwner.record(file: v.lastPathComponent, owner: a), for: key(v))
            w.restore(alsoLive: [v], hosts: onlyA)
            precondition(w.waitingCount == 0, "a file already in a transfer is not queued again")
        }

        // 4. An unreadable pairing store deletes nothing, claims no owner, and is retried. The same
        //    at adoption: it does not make the share ownerless.
        do {
            let (w, store, transport, outbox, base) = harness("unreadable")
            let u = copy(outbox, "u.txt")
            w.queue([u], owner: nil)
            let r = record(store, u)
            let w2 = WaitingShares(outbox: outbox, inbox: base.appendingPathComponent("Inbox"),
                                  temporary: base.appendingPathComponent("Tmp"), records: store, transport: transport.send)
            w2.restore(hosts: unreadable)
            precondition(exists(u) && record(store, u) == r, "an unreadable store deletes nothing")
            w2.flush(hosts: unreadable, targets: false)
            precondition(transport.sent.isEmpty, "nor sends under a guessed owner")
            w2.flush(hosts: onlyA, targets: false)
            precondition(transport.sent == [[u]], "a later readable flush sends it to A")

            let mine = file(base.appendingPathComponent("Documents"), "taken.txt", "mine")
            let w3 = WaitingShares(outbox: outbox, inbox: base.appendingPathComponent("Inbox"),
                                   temporary: base.appendingPathComponent("Tmp"), records: store, transport: transport.send)
            let c = w3.adopt(mine, hosts: unreadable)!
            precondition(record(store, c)?.id == "mac-a", "an unreadable store keeps the computer seen, never ownerless")
            w3.flush(hosts: onlyA, targets: true)
            precondition(record(store, c)?.id == "mac-a", "once readable, it is still A")
        }

        // 5. An ownerless share shown in A's prompt becomes A's on its record too.
        do {
            let (w, store, _, outbox, _) = harness("acquire")
            let u = copy(outbox, "o.txt")
            w.queue([u], owner: nil)
            precondition(record(store, u)?.id == "", "it starts ownerless")
            w.flush(hosts: onlyA, targets: true)
            precondition(w.prompt?.owner == a)
            let r = record(store, u)
            precondition(r?.id == "mac-a" && a.owns(r!), "the acquired owner is written")
        }

        // 6. After Forget the session may still name the forgotten computer: a new share is not
        //    bound to it, and nothing is sent to it.
        do {
            let (w, _, transport, outbox, _) = harness("forgotten")
            let u = copy(outbox, "f.txt")
            w.queue([u], hosts: staleConnected)
            w.flush(hosts: staleConnected, targets: false)
            precondition(transport.sent.isEmpty, "the forgotten session gets nothing")
            let bNow = WaitingShares.Hosts(connected: b, saved: [b], lastUsed: "mac-b")
            w.flush(hosts: bNow, targets: false)
            precondition(transport.sent == [[u]], "it waits for the saved pairing instead")
        }

        // 7. A send that the transport refuses stays waiting while connected, and a later flush
        //    retries it (no route is involved: the ordinary send is the transport itself).
        do {
            let (w, _, transport, outbox, _) = harness("retry")
            let u = copy(outbox, "r.txt")
            w.queue([u], hosts: onlyA)
            transport.ok = false
            w.flush(hosts: onlyA, targets: false)
            precondition(w.waitingCount == 1 && w.needsRetry, "a refused send is kept and asks for a retry")
            transport.ok = true
            w.flush(hosts: onlyA, targets: false)
            precondition(transport.sent == [[u]] && w.waitingCount == 0 && !w.needsRetry, "the next flush retries and sends")
        }

        // 8. Records that cannot be removed stop a send (never two after a restart); one that
        //    cannot be written keeps today's in-memory behaviour.
        do {
            let (w, store, transport, outbox, _) = harness("records-fail")
            let u = copy(outbox, "x.txt")
            w.queue([u], hosts: onlyA)
            w.flush(hosts: onlyA, targets: true)
            store.failRemove = true
            precondition(!w.sendPrompt(transport.send), "no send while its record would stay")
            precondition(transport.sent.isEmpty && w.prompt != nil, "the prompt stays")

            let (w2, store2, transport2, outbox2, _) = harness("records-put")
            let v = copy(outbox2, "y.txt")
            store2.failPut = true
            w2.queue([v], hosts: onlyA)
            precondition(store2.load().isEmpty, "nothing was recorded")
            w2.flush(hosts: onlyA, targets: false)
            precondition(transport2.sent == [[v]], "in memory it still sends, as today")

            // An ownerless record that can be neither rewritten nor removed is not prompted:
            // a restart could otherwise give it to another computer.
            let (w3, store3, _, outbox3, _) = harness("records-ownerless")
            let z = copy(outbox3, "z.txt")
            w3.queue([z], owner: nil)
            store3.failPut = true
            store3.failRemove = true
            w3.flush(hosts: onlyA, targets: true)
            precondition(w3.prompt == nil, "no prompt while its owner cannot be written")
        }

        // A share taken on one computer is queued for that one, even if another is connected now.
        do {
            let (w, _, transport, outbox, _) = harness("captured")
            let u = copy(outbox, "c.txt")
            w.queue([u], owner: b)
            w.flush(hosts: onlyA, targets: false)
            precondition(transport.sent.isEmpty, "the connected A does not take B's share")
            w.flush(hosts: WaitingShares.Hosts(connected: b, saved: [b], lastUsed: "mac-b"), targets: false)
            precondition(transport.sent == [[u]], "B takes its own")
        }

        // The choice need survives a closed prompt, a dropped connection and a restart; only a
        // successful choice clears it.
        do {
            let (w, store, transport, outbox, base) = harness("ask-restart")
            let u = copy(outbox, "a.txt")
            w.queue([u], hosts: onlyA)
            w.flush(hosts: onlyA, targets: true)
            transport.ok = false
            precondition(!w.sendPrompt(transport.send))
            w.closePrompt() // as onClosed does
            let w2 = WaitingShares(outbox: outbox, inbox: base.appendingPathComponent("Inbox"),
                                   temporary: base.appendingPathComponent("Tmp"), records: store, transport: transport.send)
            w2.restore(hosts: onlyA)
            precondition(record(store, u)?.ask == true, "the need is still recorded")
            transport.ok = true
            w2.flush(hosts: onlyA, targets: false)
            precondition(transport.sent.isEmpty, "a restored need never auto-sends")
            w2.flush(hosts: onlyA, targets: true)
            precondition(w2.prompt?.files == [u], "it asks again after the restart")
        }

        // An unreadable store at capture keeps the computer seen (Forget removes it), or asks when
        // there was none: a computer that connects later never takes it.
        do {
            let (w, store, _, outbox, base) = harness("capture")
            let seen = file(base.appendingPathComponent("Documents"), "seen.txt", "mine")
            let c = w.adopt(seen, hosts: unreadable)!
            precondition(record(store, c)?.id == "mac-a", "the computer seen is kept")
            w.forget("mac-a")
            precondition(!exists(c), "Forget of that computer removes it")

            let none = file(base.appendingPathComponent("Documents"), "none.txt", "mine")
            let w2 = WaitingShares(outbox: outbox, inbox: base.appendingPathComponent("Inbox"),
                                   temporary: base.appendingPathComponent("Tmp"), records: store, transport: { _ in true })
            let d = w2.adopt(none, hosts: WaitingShares.Hosts(connected: nil, saved: nil, lastUsed: nil))!
            precondition(record(store, d)?.id == "" && record(store, d)?.ask == true,
                         "no identity is claimed, only the need to choose")
            w2.flush(hosts: WaitingShares.Hosts(connected: b, saved: [b], lastUsed: "mac-b"), targets: false)
            precondition(w2.waitingCount == 1, "a computer that connects later does not take it")
        }

        // A send refused before acceptance leaves the durable record, same owner, and a failed
        // choice leaves the choice need too: a restart restores both.
        do {
            let (w, store, transport, outbox, base) = harness("refused-record")
            let u = copy(outbox, "x.txt")
            w.queue([u], hosts: onlyA)
            transport.ok = false
            w.flush(hosts: onlyA, targets: false)
            precondition(record(store, u)?.id == "mac-a" && record(store, u)?.ask != true, "the record is back after a refused send")
            let w2 = WaitingShares(outbox: outbox, inbox: base.appendingPathComponent("Inbox"),
                                   temporary: base.appendingPathComponent("Tmp"), records: store, transport: transport.send)
            w2.restore(hosts: onlyA)
            precondition(w2.waitingCount == 1, "a restart restores it")
            transport.ok = true
            w2.flush(hosts: onlyA, targets: false)
            precondition(transport.sent == [[u]], "and sends it once the transport accepts")
        }

        // One failed removal in a batch puts back the records already removed.
        do {
            let (w, store, transport, outbox, _) = harness("batch-remove")
            let u = copy(outbox, "b1.txt")
            let v = copy(outbox, "b2.txt")
            w.queue([u, v], hosts: onlyA)
            store.failRemoveKeys = [key(v)]
            w.flush(hosts: onlyA, targets: false)
            precondition(transport.sent.isEmpty, "the batch does not go")
            precondition(record(store, u) != nil && record(store, v) != nil, "no record is lost")
            precondition(w.waitingCount == 2, "both stay waiting")
        }

        // An entry that needs a choice waits on its own: ordinary shares still go.
        do {
            let (w, _, transport, outbox, _) = harness("separate")
            let u = copy(outbox, "ask.txt")
            let v = copy(outbox, "go.txt")
            w.queueAsking([u])
            w.queue([v], hosts: onlyA)
            w.flush(hosts: onlyA, targets: false)
            precondition(transport.sent == [[v]], "the choice need does not hold back the other")
            precondition(w.waitingCount == 1)
            w.flush(hosts: onlyA, targets: true)
            precondition(w.prompt?.files == [u], "the one needing a choice is asked")
        }

        // Restore drops a record whose copy is gone.
        do {
            let (w, _, _, outbox, base) = harness("restore-missing")
            let missing = copy(outbox, "m.txt")
            w.queue([missing], hosts: onlyA)
            try! fm.removeItem(at: missing)
            let w2 = WaitingShares(outbox: outbox, inbox: base.appendingPathComponent("Inbox"),
                                   temporary: base.appendingPathComponent("Tmp"), records: w.records)
            w2.restore(hosts: onlyA)
            precondition(w2.waitingCount == 0, "a missing copy is not restored")
        }

        // Restore drops another pairing's record and deletes only its copy.
        do {
            let (w, _, _, outbox, base) = harness("restore-proof")
            let other = copy(outbox, "o.txt")
            w.queue([other], owner: b)
            let w2 = WaitingShares(outbox: outbox, inbox: base.appendingPathComponent("Inbox"),
                                   temporary: base.appendingPathComponent("Tmp"), records: w.records)
            w2.restore(hosts: onlyA)
            precondition(w2.waitingCount == 0 && !exists(other), "another pairing is never restored")
        }

        // A sent entry's record is gone, so a restart does not send it again.
        do {
            let (w, _, _, outbox, base) = harness("restore-sent")
            let sent = copy(outbox, "s.txt")
            w.queue([sent], hosts: onlyA)
            w.flush(hosts: onlyA, targets: false)
            let w2 = WaitingShares(outbox: outbox, inbox: base.appendingPathComponent("Inbox"),
                                   temporary: base.appendingPathComponent("Tmp"), records: w.records)
            w2.restore(hosts: onlyA)
            precondition(w2.waitingCount == 0, "a sent copy is not sent twice after a restart")
        }

        // Files.swift is the adapter: it restores at start, sends ordinary shares without a route
        // (fast transfer, and a transport move keeps the batch), and keeps the pairing check.
        let files = (try? String(contentsOf: URL(fileURLWithPath: fm.currentDirectoryPath)
            .appendingPathComponent("ios/TwinDesk/Core/Files.swift"), encoding: .utf8)) ?? ""
        precondition(files.contains("waiting.restore("), "Files restores the waiting list at start")
        precondition(files.contains("waiting.flush("), "Files asks the waiting decisions")
        precondition(!files.contains("send(list, route: route)"), "an ordinary flush passes no route")
        precondition(files.contains("fileRouteSessionCurrent"), "a prompt send survives a transport move")
        precondition(files.contains("waiting.forget(") && files.contains("waiting.dismissPrompt("),
                     "Forget and Cancel reach the waiting list")
        precondition(files.contains("flushShares() // new targets"), "new targets flush")
        let shareIn = (try? String(contentsOf: URL(fileURLWithPath: fm.currentDirectoryPath)
            .appendingPathComponent("ios/TwinDesk/Core/ShareIn.swift"), encoding: .utf8)) ?? ""
        let dropIn = (try? String(contentsOf: URL(fileURLWithPath: fm.currentDirectoryPath)
            .appendingPathComponent("ios/TwinDesk/UI/DropIn.swift"), encoding: .utf8)) ?? ""
        precondition(shareIn.contains("queueAsking(files)") && !shareIn.contains("queue(files)"),
                     "ShareIn asks on an unknown capture instead of resolving again")
        precondition(dropIn.contains("adoptAsking(u)") && !dropIn.contains("adopt(u)"),
                     "DropIn asks on an unknown capture instead of resolving again")
        let link = (try? String(contentsOf: URL(fileURLWithPath: fm.currentDirectoryPath)
            .appendingPathComponent("ios/TwinDesk/Core/Link.swift"), encoding: .utf8)) ?? ""
        precondition(link.contains("func fileSession()"), "the owner and route are read together")
        precondition(files.contains("if waiting.needsRetry && core.connected && sharePrompt == nil {\n            retryFlushAfterAMoment()"), "a refused send is retried while connected")
        precondition(shareIn.contains("queue(files, owner: s.owner)"), "ShareIn uses the captured owner")
        precondition(dropIn.contains("adopt(u, owner: capture.owner)"), "DropIn uses the captured owner")
        print("waiting shares: stale choice re-asks, adopt copies, restore once, unreadable keeps, owner written, forgotten not used, retry, record failures")
    }
}

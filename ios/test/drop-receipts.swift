// TwinDesk — GPL-3.0, see LICENSE.
// Compiled with the production Drop body by run-drop-receipts.py in a disposable directory.
import Foundation

@main
struct DropReceiptsTests {
    static func deliver(_ drop: Drop, _ core: Core, _ t: String, _ m: JSON) {
        var m = m
        m["_filesRoute"] = core.link.route
        precondition(drop.onMessage(t, m))
        _ = drop.view() // serial queue barrier
    }

    static func incoming(_ core: Core, id: String = "incoming-note", text: String = "Code retained") -> JSON {
        ["id": id, "from": "mac-a", "name": "Mac", "os": "mac", "to": core.store.deviceId, "at": 1_800_000_000_000, "text": text]
    }

    static func prepare(_ core: Core) -> Drop {
        try! FileManager.default.createDirectory(at: testRoot, withIntermediateDirectories: true)
        let drop = Drop(core)
        drop.setOn(true)
        drop.onWelcome(Computer(), [:])
        deliver(drop, core, Drop.WHO, ["members": [["id": "mac-a", "name": "Mac", "os": "mac", "online": true]]])
        return drop
    }

    static func deliveryPersistenceAndRetry() {
        testRoot = testBase.appendingPathComponent("main")
        let core = Core()
        let drop = prepare(core)
        let item = incoming(core)
        deliver(drop, core, Drop.MSG, ["item": item])
        precondition(drop.unread() == 1)
        let ack = core.link.frames.last { $0.str("t") == Drop.ACK }!
        precondition(ack.str("id") == "incoming-note" && ack.str("to") == "mac-a" && ack.str("by") == "ipad")
        let stored = try! JSONSerialization.jsonObject(with: Data(contentsOf: testRoot.appendingPathComponent("room.json"))) as! JSON
        precondition((stored["items"] as! [JSON]).contains { $0.str("id") == "incoming-note" })
        core.link.frames.removeAll()
        deliver(drop, core, Drop.HI, ["ids": ["incoming-note"]])
        precondition(core.link.frames.filter { $0.str("t") == Drop.ACK }.count == 1)
        precondition(!core.link.frames.contains { $0.str("t") == Drop.MSGS })
        deliver(drop, core, Drop.MSG, ["item": item])
        precondition(drop.view().count == 1 && drop.unread() == 1)
        let bytes = Data("retained attachment".utf8)
        var attachment = incoming(core, id: "incoming-file", text: "")
        attachment["file"] = ["name": "receipt.txt", "size": bytes.count, "mime": "text/plain", "data": bytes.base64EncodedString()]
        deliver(drop, core, Drop.MSG, ["item": attachment])
        let file = drop.view().first { $0.id == "incoming-file" }!
        precondition((try! Data(contentsOf: drop.fileURL(file)!)) == bytes)
        let fileAcks = core.link.frames.filter { $0.str("t") == Drop.ACK }.count
        var replaced = attachment
        replaced["file"] = ["name": "receipt.txt", "size": bytes.count, "mime": "text/plain", "data": Data(repeating: 65, count: bytes.count).base64EncodedString()]
        deliver(drop, core, Drop.MSG, ["item": replaced])
        precondition(core.link.frames.filter { $0.str("t") == Drop.ACK }.count == fileAcks)
        precondition((try! Data(contentsOf: drop.fileURL(file)!)) == bytes)
        core.link.frames.removeAll()
        deliver(drop, core, Drop.HI, ["ids": ["incoming-file"]])
        precondition(core.link.frames.filter { $0.str("t") == Drop.ACK }.count == 1)
        precondition(core.link.frames.last!.str("id") == "incoming-file")
        precondition(!core.link.frames.contains { $0.str("t") == Drop.MSGS })
        precondition(drop.post(to: "mac-a", text: "Reply"))
        let outgoing = drop.view().last { $0.from == "ipad" }!
        precondition(!outgoing.delivered && drop.canRetry(outgoing))
        let before = core.link.frames.filter { $0.str("t") == Drop.MSG }.count
        precondition(drop.retry(outgoing.id))
        precondition(core.link.frames.filter { $0.str("t") == Drop.MSG }.count == before + 1)
        precondition(core.link.frames.last!.obj("item")!.str("id") == outgoing.id)
        deliver(drop, core, Drop.ACK, ["id": outgoing.id, "to": "ipad", "by": "mac-a"])
        precondition(drop.view().last { $0.id == outgoing.id }!.delivered)
        precondition(!drop.retry(outgoing.id))
        precondition(Drop(core).view().last { $0.id == outgoing.id }!.delivered)
        print("PASS deliveryPersistenceAndRetry")
    }

    static func refusesStaleWrongOrUnretainedReceipts() {
        testRoot = testBase.appendingPathComponent("failure")
        let core = Core()
        let drop = prepare(core)
        precondition(drop.post(to: "mac-a", text: "Pending"))
        let outgoing = drop.view().last!
        deliver(drop, core, Drop.ACK, ["id": outgoing.id, "to": "ipad", "by": "other-mac"])
        precondition(!drop.view().last!.delivered)
        let stale = core.link.route!
        core.link.route = Link.FileRoute(session: UUID(), transport: UUID())
        var ack: JSON = ["id": outgoing.id, "to": "ipad", "by": "mac-a", "_filesRoute": stale]
        precondition(drop.onMessage(Drop.ACK, ack))
        precondition(!drop.view().last!.delivered && !drop.retry(outgoing.id))
        drop.onWelcome(Computer(), [:])
        deliver(drop, core, Drop.WHO, ["members": [["id": "mac-a", "name": "Mac", "os": "mac", "online": true]]])
        let item = incoming(core)
        deliver(drop, core, Drop.MSG, ["item": item])
        let count = core.link.frames.filter { $0.str("t") == Drop.ACK }.count
        var changed = item; changed["text"] = "Different contents"
        deliver(drop, core, Drop.MSG, ["item": changed])
        var broadcast = item; broadcast["id"] = "broadcast-note"; broadcast["to"] = "*"
        deliver(drop, core, Drop.MSG, ["item": broadcast])
        precondition(core.link.frames.filter { $0.str("t") == Drop.ACK }.count == count)
        let room = testRoot.appendingPathComponent("room.json")
        try! FileManager.default.removeItem(at: room)
        try! FileManager.default.createDirectory(at: room, withIntermediateDirectories: true)
        core.link.frames.removeAll()
        deliver(drop, core, Drop.MSG, ["item": incoming(core, id: "unretained-note")])
        precondition(!core.link.frames.contains { $0.str("t") == Drop.ACK })
        try! FileManager.default.removeItem(at: room)
        deliver(drop, core, Drop.HI, ["ids": ["unretained-note"]])
        precondition(core.link.frames.contains { $0.str("t") == Drop.ACK && $0.str("id") == "unretained-note" })
        ack["_filesRoute"] = core.link.route
        drop.setOn(false)
        precondition(drop.onMessage(Drop.ACK, ack))
        precondition(!drop.view().first { $0.id == outgoing.id }!.delivered)
        print("PASS refusesStaleWrongOrUnretainedReceipts")
    }

    // A received name is cleaned as shared/drop.js cleans it: invisible direction marks and
    // zero-width marks go, and a control such as DEL becomes "_", so a name cannot read as
    // another. The file's bytes are kept under that cleaned name.
    static func cleansIncomingNames() {
        testRoot = testBase.appendingPathComponent("names")
        let core = Core()
        let drop = prepare(core)
        let bytes = Data("named".utf8)
        var item = incoming(core, id: "incoming-name", text: "")
        item["file"] = ["name": "invoice\u{202E}fdp\u{200B}.txt\u{007F}", "size": bytes.count,
                        "mime": "text/plain", "data": bytes.base64EncodedString()]
        deliver(drop, core, Drop.MSG, ["item": item])
        let saved = drop.view().first { $0.id == "incoming-name" }!
        precondition(saved.file?.name == "invoicefdp.txt_", "cleaned name, got \(saved.file?.name ?? "nil")")
        precondition((try! Data(contentsOf: drop.fileURL(saved)!)) == bytes)
        print("PASS cleansIncomingNames")
    }

    static func main() {
        deliveryPersistenceAndRetry()
        refusesStaleWrongOrUnretainedReceipts()
        cleansIncomingNames()
        try! hubAndDropPaths()
    }
}

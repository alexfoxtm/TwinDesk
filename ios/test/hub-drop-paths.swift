// TwinDesk — GPL-3.0, see LICENSE.
// run-drop-receipts.py supplies the production Hub file methods and Drop, with disposable roots.
import Foundation

final class Files {
    var sent: [URL] = [], paths: [String] = [], targets: [URL] = []
    func send(_ urls: [URL], rels: [String]) { sent += urls; paths += rels }
    func expect(_ batch: String, into dir: URL, done: @escaping (Bool) -> Void) { targets.append(dir) }
    static func affectsReceivedActivity(_ url: URL) -> Bool { false }
    func receivedActivityChanged() {}
}

extension DropReceiptsTests {
    static func hubAndDropPaths() throws {
        let fm = FileManager.default, core = Core()
        testRoot = testBase.appendingPathComponent("Documents", isDirectory: true)
        let hub = Hub(core)
        let outside = testBase.appendingPathComponent("outside", isDirectory: true)
        let bytes = Data("kept".utf8)
        let kept = outside.appendingPathComponent("kept")
        try fm.createDirectory(at: outside, withIntermediateDirectories: true)
        try bytes.write(to: kept)
        try fm.createDirectory(at: testRoot, withIntermediateDirectories: true)
        let folder = testRoot.appendingPathComponent("Folder", isDirectory: true)
        precondition(hub.fsDo(["a": "mkdir", "path": "", "name": "Folder"]).bool("ok"))
        precondition(!hub.fsDo(["a": "mkdir", "path": "", "name": "Folder"]).bool("ok"))
        try bytes.write(to: folder.appendingPathComponent("old"))
        precondition(hub.fsDo(["a": "rename", "path": "Folder/old", "name": "new"]).bool("ok"))
        let file = folder.appendingPathComponent("new")
        try Data().write(to: folder.appendingPathComponent("other"))
        for (name, target) in [("link", outside), ("dangling", outside.appendingPathComponent("missing")), ("alias", kept)] {
            try fm.createSymbolicLink(at: folder.appendingPathComponent(name), withDestinationURL: target)
            let path = "Folder/" + name
            precondition(hub.fsList(["path": path])["error"] != nil)
            precondition(!hub.fsDo(["a": "mkdir", "path": path, "name": "child"]).bool("ok"))
            precondition(!hub.fsDo(["a": "rename", "path": "Folder/new", "name": name]).bool("ok"))
            hub.fsSave([path, path + "/kept"])
            hub.fsExpect("bad", path)
        }
        let list = hub.fsList(["path": "Folder"])["items"] as! [JSON]
        precondition(Set(list.map { $0.str("name") }) == ["new", "other"])
        for path in ["Folder/link/kept", "../outside/kept", "Folder/new\0", "Folder/dangling/sub"] {
            precondition(!hub.fsDo(["a": "delete", "paths": [path]]).bool("ok"))
            precondition(!hub.fsDo(["a": "rename", "path": path, "name": "lost"]).bool("ok"))
            hub.fsExpect("bad", path)
        }
        precondition(!hub.fsDo(["a": "delete", "paths": ["."]]).bool("ok"))
        precondition(!hub.fsDo(["a": "rename", "path": ".", "name": "other"]).bool("ok"))
        precondition(!hub.fsDo(["a": "move", "path": "Folder/new", "to": "Folder/link"]).bool("ok"))
        precondition(!hub.fsDo(["a": "rename", "path": "Folder/new", "name": "other"]).bool("ok"))
        precondition(!hub.fsDo(["a": "mkdir", "path": "Folder", "name": "link/\u{301}child"]).bool("ok"))
        hub.fsSave(["Folder", "Folder/new"])
        precondition(Set(core.files.paths) == ["Folder/new", "Folder/other", "new"] && core.files.sent.count == 3)
        hub.fsExpect("good", "Folder")
        precondition(core.files.targets.map(\.path) == [folder.path])
        precondition(hub.fsDo(["a": "delete", "paths": ["Folder/link", "Folder/dangling"]]).bool("ok"))
        precondition((try? fm.destinationOfSymbolicLink(atPath: folder.appendingPathComponent("link").path)) == nil)
        precondition((try! Data(contentsOf: file)) == bytes && (try! Data(contentsOf: kept)) == bytes)
        precondition((try! fm.contentsOfDirectory(atPath: outside.path)) == ["kept"])
        print("PASS Hub file paths")

        testRoot = testBase.appendingPathComponent("drop-paths", isDirectory: true)
        let drop = prepare(core)
        func attachment(_ id: String, _ name: String) -> JSON {
            var item = incoming(core, id: id, text: "")
            item["file"] = ["name": name, "size": bytes.count, "data": bytes.base64EncodedString()]
            return item
        }
        let invalid = [attachment(String(repeating: "x", count: 64) + "/extra", "bad"),
                       attachment("../outside", "bad"), attachment("bad/path", "bad")]
        for item in invalid { deliver(drop, core, Drop.MSG, ["item": item]) }
        precondition(drop.view().isEmpty)
        deliver(drop, core, Drop.MSG, ["item": attachment("incoming-file", " .. ")])
        let stored = drop.view().first!
        precondition(stored.file?.name == "_")
        let url = drop.fileURL(stored)!
        precondition((try! Data(contentsOf: url)) == bytes)
        let files = testRoot.appendingPathComponent("files", isDirectory: true)
        try fm.createSymbolicLink(at: files.appendingPathComponent("linked-id"), withDestinationURL: outside)
        deliver(drop, core, Drop.MSG, ["item": attachment("linked-id", "kept")])
        let occupied = files.appendingPathComponent("occupied", isDirectory: true)
        try fm.createDirectory(at: occupied, withIntermediateDirectories: false)
        try Data().write(to: occupied.appendingPathComponent("kept"))
        deliver(drop, core, Drop.MSG, ["item": attachment("occupied", "kept")])
        precondition(drop.view().map(\.id) == ["incoming-file"])
        precondition((try! Data(contentsOf: occupied.appendingPathComponent("kept"))).isEmpty)
        try fm.removeItem(at: url)
        try fm.createSymbolicLink(at: url, withDestinationURL: kept)
        precondition(drop.fileURL(stored) == nil)
        let badNames = ["../kept", "..", ".", "a/b", "a\\b", "a\0b", "a\u{85}b", ""]
        var rows = invalid + badNames.enumerated().map { attachment("invalid-\($0.offset)", $0.element) }
        rows.append(attachment("incoming-file", "_"))
        try JSONSerialization.data(withJSONObject: ["items": rows]).write(to: testRoot.appendingPathComponent("room.json"))
        let loaded = Drop(core)
        precondition(loaded.view().map(\.id) == ["incoming-file"])
        try fm.removeItem(at: files)
        try fm.createDirectory(at: outside.appendingPathComponent("incoming-file"), withIntermediateDirectories: false)
        try fm.createSymbolicLink(at: files, withDestinationURL: outside)
        loaded.clear()
        precondition(fm.fileExists(atPath: outside.appendingPathComponent("incoming-file").path))
        precondition((try! Data(contentsOf: kept)) == bytes)
        print("PASS Drop attachment paths")
    }
}

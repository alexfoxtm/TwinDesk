// TwinDesk — GPL-3.0, see LICENSE.
// Compiled with the production Files body by run-files-received.py in a disposable directory.
import Foundation
import CryptoKit

@main
struct FilesReceivedTests {
    static func exists(_ url: URL) -> Bool { FileManager.default.fileExists(atPath: url.path) }
    static func read(_ url: URL) -> Data? { try? Data(contentsOf: url) }

    static func transfer(_ files: Files, _ core: Core, id: String, batch: String, rel: String, _ text: String) {
        let bytes = Data(text.utf8)
        precondition(files.onMessage(Proto.T.fileOffer,
            ["id": id, "batch": batch, "rel": rel, "size": bytes.count, "count": 1, "drop": "send"]))
        precondition(files.onMessage(Proto.T.fileChunk, ["id": id, "seq": 0, "data": bytes.base64EncodedString()]))
        let sha = Data(SHA256.hash(data: bytes)).hex
        precondition(files.onMessage(Proto.T.fileEnd, ["id": id, "sha256": sha]))
    }

    static func main() {
        let base = testBase.appendingPathComponent("Received")
        testRoot = base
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
        print("files received: a repeated relative path keeps both files")
    }
}

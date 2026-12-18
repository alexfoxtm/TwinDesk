// TwinDesk — GPL-3.0, see LICENSE.
// Compiled with the production Files body by run-files-received.py in a disposable directory.
import Foundation
import CryptoKit

@main
struct FilesReceivedTests {
    static func exists(_ url: URL) -> Bool { FileManager.default.fileExists(atPath: url.path) }
    static func read(_ url: URL) -> Data? { try? Data(contentsOf: url) }
    static func fileSize(_ url: URL) -> Int64? { ((try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize).map(Int64.init) }

    static func accept(_ core: Core, _ id: String) -> JSON? {
        core.sent.last { ($0["t"] as? String) == Proto.T.fileAccept && ($0["id"] as? String) == id }
    }

    static func resumeHashes(_ core: Core, _ id: String) -> [String]? {
        accept(core, id)?["resume"] as? [String]
    }

    static func transfer(_ files: Files, _ core: Core, id: String, batch: String, rel: String, _ text: String) {
        let bytes = Data(text.utf8)
        precondition(files.onMessage(Proto.T.fileOffer,
            ["id": id, "batch": batch, "rel": rel, "size": bytes.count, "count": 1, "drop": "send"]))
        precondition(files.onMessage(Proto.T.fileChunk, ["id": id, "seq": 0, "data": bytes.base64EncodedString()]))
        let sha = Data(SHA256.hash(data: bytes)).hex
        precondition(files.onMessage(Proto.T.fileEnd, ["id": id, "sha256": sha]))
    }

    // A kept receive paused or dropped before the computer answers file.resume: off and have
    // are still empty, so only the proposal in file.accept names the bytes already in the file.
    // They must survive a pause and a dropped session, be proposed again, and never name a
    // range the file no longer holds (a flipped byte, or a file truncated by an answer of 0).
    static func keptPrefix() {
        let base = testRoot
        let size: Int64 = (9 << 20) + 1 // more than one range in the fx2 plan
        let ranges = Fx2.plan(size)
        precondition(ranges.count > 1)
        let rel = "big.bin"
        let url = base.appendingPathComponent(rel)
        let core = Core()
        let files = core.files
        let mac = core.link.host

        func offer(_ id: String, _ batch: String, _ otherRel: String? = nil, _ otherSize: Int64? = nil) {
            let r = otherRel ?? rel, s = otherSize ?? size
            precondition(files.onMessage(Proto.T.fileOffer,
                ["id": id, "batch": batch, "rel": r, "size": s, "count": 1, "drop": "send"]))
        }
        func fill(_ id: String, _ upto: Int64) {
            var at: Int64 = 0
            var seq = 0
            while at < upto {
                let n = Int(min(Int64(Proto.fileChunkBytes), upto - at))
                let d = Data((0..<n).map { UInt8(truncatingIfNeeded: (at + Int64($0)) &* 31 &+ 7) })
                precondition(files.onMessage(Proto.T.fileChunk, ["id": id, "seq": seq, "data": d.base64EncodedString()]))
                at += Int64(n)
                seq += 1
            }
        }

        // One whole leading range arrives, then the computer pauses: it is kept.
        offer("k1", "kb1")
        fill("k1", ranges[0].len)
        precondition(files.onMessage(Proto.T.fileCancel, ["id": "k1", "pause": true]))
        precondition(exists(url), "a paused receive with a whole range is kept")
        let h0 = Fx2.hashRanges(url, ranges, 1)!.hashes

        // The next offer proposes it. No file.resume comes, so off and have are still empty,
        // and the computer pauses again: the file must stay, with the same proposal.
        offer("k2", "kb2")
        precondition(resumeHashes(core, "k2") == h0, "a kept prefix is proposed in file.accept")
        precondition(files.onMessage(Proto.T.fileCancel, ["id": "k2", "pause": true]))
        precondition(exists(url), "a pause before file.resume keeps the proposed prefix")

        // A dropped session keeps it too (onClosed).
        offer("k3", "kb3")
        precondition(resumeHashes(core, "k3") == h0)
        files.onClosed()
        precondition(exists(url), "a dropped session keeps the proposed prefix")

        // Another relative path, size or computer is not this prefix: it starts at 0.
        offer("k4", "kb4", "other.bin")
        precondition(resumeHashes(core, "k4") == nil, "another relative path starts at 0")
        offer("k5", "kb5", rel, size + 1)
        precondition(resumeHashes(core, "k5") == nil, "a different size starts at 0")
        core.link.host = Computer(id: "mac-b", name: "Other")
        offer("k6", "kb6")
        precondition(resumeHashes(core, "k6") == nil, "another computer starts at 0")
        core.link.host = mac

        // The prefix is proposed again, and what is kept is read from the file: a flipped byte
        // changes the proposal, so it can never name bytes the file no longer has.
        offer("k7", "kb7")
        precondition(resumeHashes(core, "k7") == h0, "the prefix is proposed again")
        let fh = try! FileHandle(forUpdating: url)
        try! fh.seek(toOffset: 3)
        let old = try! fh.read(upToCount: 1)!
        try! fh.seek(toOffset: 3)
        try! fh.write(contentsOf: Data([old[0] ^ 0xff]))
        try! fh.close()
        precondition(files.onMessage(Proto.T.fileCancel, ["id": "k7", "pause": true]))
        offer("k8", "kb8")
        guard let flipped = resumeHashes(core, "k8") else { fatalError("the flipped prefix is still a prefix") }
        precondition(flipped != h0, "a flipped byte is hashed again, not trusted from the old proposal")

        // The computer answers 0: the file is truncated, and the old prefix is not proposed again.
        precondition(files.onMessage("file.resume", ["id": "k8", "off": 0]))
        precondition(fileSize(url) == 0, "the answer 0 truncates the file")
        precondition(files.onMessage(Proto.T.fileCancel, ["id": "k8", "pause": true]))
        offer("k9", "kb9")
        precondition(resumeHashes(core, "k9") == nil, "a truncated prefix is not resurrected")
    }

    // #83: a kept partial nobody continues does not stay in Received for good. Past keptMs it
    // goes at the next offer, and one an earlier run of the app kept goes at the launch sweep.
    // A finished file is never removed, and this run's kept file stays for its continuation.
    static func keptExpiry() {
        let base = testRoot
        let size: Int64 = (9 << 20) + 1 // more than one range in the fx2 plan
        let ranges = Fx2.plan(size)
        let core = Core()
        let files = core.files

        func offer(_ id: String, _ rel: String) {
            precondition(files.onMessage(Proto.T.fileOffer,
                ["id": id, "batch": "e-" + id, "rel": rel, "size": size, "count": 1, "drop": "send"]))
        }
        func pause(_ id: String) {
            precondition(files.onMessage(Proto.T.fileCancel, ["id": id, "pause": true]))
        }
        // One whole leading range arrives, then the computer pauses: the file is kept.
        func keepOneRange(_ id: String, _ rel: String) -> URL {
            offer(id, rel)
            var at: Int64 = 0
            var seq = 0
            while at < ranges[0].len {
                let n = Int(min(Int64(Proto.fileChunkBytes), ranges[0].len - at))
                let d = Data((0..<n).map { UInt8(truncatingIfNeeded: (at + Int64($0)) &* 13 &+ 1) })
                precondition(files.onMessage(Proto.T.fileChunk, ["id": id, "seq": seq, "data": d.base64EncodedString()]))
                at += Int64(n)
                seq += 1
            }
            pause(id)
            let url = base.appendingPathComponent(rel)
            precondition(exists(url), "a paused receive with a whole range is kept")
            return url
        }

        // A finished file carries no partial mark.
        transfer(files, core, id: "e0", batch: "eb0", rel: "done.bin", "finished")
        let done = base.appendingPathComponent("done.bin")
        precondition(Files.partialRun(done) == nil, "a finished file is not marked partial")

        // Within keptMs the kept file stays and is still proposed.
        let expire = keepOneRange("e1", "expire.bin")
        precondition(Files.partialRun(expire) == Files.runID, "a kept file carries this run's mark")
        files.now = { Date().addingTimeInterval(Files.keptMs - 60) }
        offer("e2", "other.bin")
        pause("e2") // less than one range: the file goes
        precondition(exists(expire), "a kept file younger than keptMs stays")

        // Past keptMs the next offer removes it, and the same file starts at 0 under its own name.
        files.now = { Date().addingTimeInterval(Files.keptMs + 60) }
        offer("e3", "other.bin")
        pause("e3")
        precondition(!exists(expire), "a kept file not continued within keptMs is removed")
        offer("e4", "expire.bin")
        precondition(resumeHashes(core, "e4") == nil, "an expired prefix is not proposed")
        precondition(exists(expire) && !exists(base.appendingPathComponent("expire 2.bin")), "a resend lands under the real name")
        pause("e4")
        files.now = Date.init

        // A relaunch: kept is gone, the file is not. This run's sweep leaves it for its
        // continuation; the next run's sweep removes it and nothing finished.
        let relaunch = keepOneRange("e5", "relaunch.bin")
        Files.sweepPartials(in: base, run: Files.runID)
        precondition(exists(relaunch), "this run's kept file stays for its continuation")
        Files.sweepPartials(in: base, run: "next-launch")
        precondition(!exists(relaunch), "a partial an earlier run kept is removed at launch")
        precondition(read(done) == Data("finished".utf8), "a finished file is never removed")
        precondition(exists(base.appendingPathComponent("Photos/a.txt")) && exists(base.appendingPathComponent("flat 2.txt")),
                     "earlier finished files stay")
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
        keptPrefix()
        keptExpiry()
        print("files received: a repeated relative path keeps both files, and a kept prefix survives a pause or a drop")
    }
}

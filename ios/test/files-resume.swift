// TwinDesk — GPL-3.0, see LICENSE.
// Compiled with the production Fx2 helpers: a resumed send starts after the ranges the computer
// checked, a resumed receive is written at the offset the computer answered, and anything that
// does not check out starts the file at 0.
import Foundation
import CryptoKit

// Fx2 pins the computer's certificate through Link in the app; this test never connects.
enum Link {
    static func leafFingerprint(_ trust: SecTrust) -> String? { nil }
}

final class Flag { var value = false }

@main
struct FilesResumeTests {
    static func make(_ dir: URL, _ size: Int64) -> URL {
        let url = dir.appendingPathComponent("source.bin")
        var d = Data()
        var x: UInt32 = 12345
        for _ in 0..<size {
            x = x &* 1664525 &+ 1013904223
            d.append(UInt8(x >> 24))
        }
        try! d.write(to: url)
        return url
    }

    static func main() {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("td-files-resume-" + UUID().uuidString)
        try! FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let size: Int64 = (9 << 20) + 1 // four ranges of the fx2 plan
        let ranges = Fx2.plan(size)
        precondition(ranges.count == 4, "the test file plans as four ranges")
        let url = make(dir, size)

        guard let d = Fx2.hashRanges(url, ranges, 2) else { fatalError("hash the first two ranges") }
        let proposal = d.hashes

        // The sender checks the proposal against its own file and starts after the kept ranges.
        guard let v = Fx2.verify(url, size: size, proposal: proposal) else { fatalError("a matching proposal resumes") }
        precondition(v.off == ranges[2].off, "a resumed send starts after the checked ranges, not at 0")
        precondition(v.hashes == proposal)

        // The fast path asks for the rest only.
        let missing = Fx2.missing(proposal, of: size)
        precondition(missing.count == 2 && missing[0].off == ranges[2].off, "fx2 skips the ranges already there")

        // The receive side writes at the answered offset, never at 0.
        let answer = ranges[2].off
        precondition(Fx2.resumeOffset(answer, proposal: proposal, size: size) == answer, "a resumed receive writes at the answered offset")
        precondition(Fx2.resumeOffset(answer + 1, proposal: proposal, size: size) == 0, "another offset starts over")
        precondition(Fx2.resumeOffset(nil, proposal: proposal, size: size) == 0, "no answer starts over")

        // What is kept for a continuation: fx2 finishes ranges out of order and pre-sizes the
        // file, so only the contiguous finished prefix counts, never a byte count or the length.
        precondition(Fx2.leading(of: size, off: 0, got: 0, fx2: [0: proposal[0]], have: []) == 1, "a finished leading range is kept")
        precondition(Fx2.leading(of: size, off: 0, got: 0, fx2: [1: proposal[1]], have: []) == 0, "a hole is not a prefix")
        precondition(Fx2.leading(of: size, off: 0, got: 0, fx2: [1: proposal[1]], have: [proposal[0]]) == 2, "a resumed fx2 goes on from its prefix")
        precondition(Fx2.leading(of: size, off: answer, got: ranges[2].len, fx2: [:], have: proposal) == 3, "the chunk path counts the bytes it wrote")
        precondition(Fx2.leading(of: size, off: 0, got: 0, fx2: [0: "a", 1: "b", 2: "c", 3: "d"], have: []) == ranges.count - 1, "the whole file is not kept")

        // A finished leading range is visible to leading (got == 0) as soon as the range's
        // completion calls rangeDone on its connection queue: the hash is recorded on that
        // caller queue, before the hop to the job's queue and before any main callback. A pause
        // or a dropped session calls keep() on main in that gap and must still see the prefix.
        let finished = Fx2.Finished()
        finished.start(1)
        let hopped = Flag()
        let jobQ = DispatchQueue(label: "td.fx2.job.test")
        jobQ.suspend() // the hop cannot run: a record made only inside it would be missing
        let connQ = DispatchQueue(label: "td.fx2.conn.test")
        connQ.async {
            Fx2.rangeFinished(0, proposal[0], record: { i, h in finished.record(i, h, 1) }, hop: jobQ, job: { hopped.value = true })
        }
        connQ.sync {} // the connection-queue call has returned; the job queue is not synced
        precondition(finished.snapshot()[0] == proposal[0], "the range is recorded on the caller queue, before the hop")
        precondition(Fx2.leading(of: size, off: 0, got: 0, fx2: finished.snapshot(), have: []) == 1, "a finished leading range is kept before any main callback")
        precondition(!hopped.value, "the job hop has not run")
        jobQ.resume()
        jobQ.sync {}
        precondition(hopped.value, "the hop runs after the record")

        // The job ended (an early failure: moved is still 0) before a sibling range's record:
        // the hash is not stored, so keep() cannot count a range whose bytes were cut off.
        let ended = Fx2.Finished()
        ended.start(2)
        ended.end(2)
        precondition(!ended.record(2, proposal[0], 2), "a range the ended job rejects is not stored")
        precondition(ended.snapshot().isEmpty, "nothing is stored after the job ended")

        // A file truncated to the resume prefix, with a stale hash of a later range still named,
        // keeps the prefix it still holds: the result is the prefix count, not the delete path.
        let truncated = dir.appendingPathComponent("truncated.bin")
        try! Data(try! Data(contentsOf: url).prefix(Int(ranges[2].off))).write(to: truncated)
        let keptPrefix = Fx2.keepable(truncated, size: size, off: ranges[2].off, got: 0, fx2: [2: "stale"], have: proposal)
        precondition(keptPrefix?.k == 2, "a stale range past the shortened file is forgotten")
        precondition(keptPrefix?.hashes == proposal, "the prefix inside off is kept, with its hashes")
        try! Data().write(to: truncated)
        precondition(Fx2.keepable(truncated, size: size, off: ranges[2].off, got: 0, fx2: [2: "stale"], have: proposal) == nil, "less than one complete range is not kept")

        // The computer went another way: the ranges went with the truncation back to the prefix.
        finished.stop()
        precondition(finished.snapshot().isEmpty, "a stopped fetch forgets its ranges")
        precondition(!finished.record(1, proposal[1], 1), "an older attempt is not recorded")
        precondition(Fx2.leading(of: size, off: 0, got: 0, fx2: finished.snapshot(), have: []) == 0, "less than one complete range is not kept")

        // The first chunk of a resumed send repeats where it starts: without off the receiver
        // restarts and drops the prefix. Later chunks do not repeat it.
        let first = Fx2.chunkFields(id: "f", seq: 0, data: Data("x".utf8), off: answer)
        precondition(first["off"] as? Int64 == answer, "a resumed send's first chunk says off")
        precondition(Fx2.chunkFields(id: "f", seq: 1, data: Data("x".utf8), off: answer)["off"] == nil, "later chunks do not")

        // A proposal for the whole file, or none, is not a resume.
        precondition(Fx2.propose([], of: size) == nil)
        precondition(Fx2.propose(Array(repeating: String(repeating: "a", count: 64), count: ranges.count), of: size) == nil)
        precondition(Fx2.propose(proposal, of: size) == proposal)

        // A flipped byte, a different size, or another transfer's hashes starts at 0.
        var bytes = try! Data(contentsOf: url)
        bytes[Int(ranges[1].off) + 7] ^= 0xff
        try! bytes.write(to: url)
        precondition(Fx2.verify(url, size: size, proposal: proposal) == nil, "a flipped byte starts at 0")
        bytes[Int(ranges[1].off) + 7] ^= 0xff
        try! bytes.write(to: url)
        precondition(Fx2.verify(url, size: size - 1, proposal: proposal) == nil, "a different size starts at 0")
        let other = [String(repeating: "b", count: 64), String(repeating: "c", count: 64)]
        precondition(Fx2.verify(url, size: size, proposal: other) == nil, "another transfer's proposal starts at 0")

        print("files resume: a send goes on after the checked ranges and a receive is written at the answered offset")
    }
}

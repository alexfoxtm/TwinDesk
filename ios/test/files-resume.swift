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

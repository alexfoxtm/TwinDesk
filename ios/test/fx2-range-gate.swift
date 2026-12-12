// TwinDesk — GPL-3.0, see LICENSE.
// Compiled with the production Fx2RangeGate by run-fx2-range-gate.py in a disposable directory.
// Real concurrent writes on a range queue, halted from another queue: the healthy path writes,
// and no write may land after halt() returns, so a fallback may reuse the file.
import Foundation

@main
struct Fx2RangeGateTests {
    static func main() throws {
        let base = URL(fileURLWithPath: CommandLine.arguments[1])
        try FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        let url = base.appendingPathComponent("range")
        precondition(FileManager.default.createFile(atPath: url.path, contents: nil))
        let handle = try FileHandle(forWritingTo: url)

        let rq = DispatchQueue(label: "td.fx2.range.fixture")
        let gate = Fx2RangeGate(rq)
        let byte = Data([0x5a])

        // Open and write on the range queue, as production does: the healthy path lands bytes.
        rq.sync {
            precondition(gate.open(handle))
            precondition(gate.write(byte))
        }
        // A writer that holds the queue for a moment, then more writes, then halt from here (another
        // queue). A halt that only asked the writer to stop would return during the hold.
        rq.async {
            _ = gate.write(byte)
            usleep(150_000)
            _ = gate.write(byte)
        }
        let queued = 2000
        for _ in 0..<queued { rq.async { _ = gate.write(byte) } }
        gate.halt()

        // After halt returns: writes and opens are refused, and the file does not grow again.
        let sizeAtHalt = try Data(contentsOf: url).count
        rq.sync {
            precondition(!gate.write(byte))
            precondition(!gate.open(handle))
        }
        rq.sync {}
        let sizeAtJoin = try Data(contentsOf: url).count
        precondition(sizeAtHalt == sizeAtJoin, "a write landed after halt")
        precondition(sizeAtJoin == 1 + 2 + queued, "the healthy writes did not all land")

        FileHandle.standardError.write(Data("fx2 range gate: ok (\(sizeAtJoin) bytes)\n".utf8))
    }
}

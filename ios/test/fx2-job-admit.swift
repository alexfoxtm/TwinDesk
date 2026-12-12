// TwinDesk — GPL-3.0, see LICENSE.
// Compiled with the production Fx2RangeGate and the Job members by run-fx2-job-admit.py in a
// disposable directory. A job opens its ranges one by one; another range's failure may end it in
// between. A range opened after that must never start, and every range that did start must be
// cancelled and halted, so a fallback may reuse the file.
import Foundation

// Stands in for NWConnection: only cancel() matters to the job.
final class NWConnection {
    var cancelled = false
    func cancel() { cancelled = true }
}

// Stands in for Fx2.Failure.
struct Failure: Error {
    let early: Bool
    let why: String
}

// __FX2_RANGE_GATE__

// Stands in for Fx2.Job: the same stored properties the production members touch, plus the two
// hooks that reach their private methods.
final class Job {
    let q = DispatchQueue(label: "td.fx2.job.fixture")
    var put = false
    var ended = false
    var moved: Int64 = 0
    var left = 0
    var hashes: [String?] = []
    var unreported: Int64 = 0
    var reportAt = Date.distantPast
    var conns: [NWConnection] = []
    var gates: [(q: DispatchQueue, gate: Fx2RangeGate)] = []
    var progress: (Int64) -> Void = { _ in }
    var done: (Result<[String], Failure>) -> Void = { _ in }

    // __JOB_MEMBERS__

    func admitPublic(_ c: NWConnection, _ rq: DispatchQueue, _ gate: Fx2RangeGate) -> Bool {
        admit(c, rq, gate)
    }

    func failPublic(_ why: String) { fail(why) }
}

@main
struct Fx2JobAdmitTests {
    static func main() throws {
        let base = URL(fileURLWithPath: CommandLine.arguments[1])
        try FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        let byte = Data([0x5a])

        func staging(_ name: String) throws -> URL {
            let url = base.appendingPathComponent(name)
            precondition(FileManager.default.createFile(atPath: url.path, contents: nil))
            return url
        }

        // 1. Healthy GET: every range is admitted, kept, and can write through its gate.
        do {
            let url = try staging("healthy")
            let job = Job()
            var failures: [Failure] = []
            job.done = { if case .failure(let f) = $0 { failures.append(f) } }
            let queues = (0..<4).map { _ in DispatchQueue(label: "td.fx2.range.healthy") }
            let gates = queues.map { Fx2RangeGate($0) }
            let conns = (0..<4).map { _ in NWConnection() }
            for i in 0..<4 { precondition(job.admitPublic(conns[i], queues[i], gates[i])) }
            precondition(job.conns.count == 4, "the healthy job did not keep every connection")
            precondition(job.gates.count == 4, "the healthy job did not keep every gate")
            for i in 0..<4 {
                let h = try FileHandle(forWritingTo: url)
                try h.seek(toOffset: UInt64(i))
                queues[i].sync {
                    precondition(gates[i].open(h))
                    precondition(gates[i].write(byte))
                    gates[i].close()
                }
            }
            RunLoop.main.run(until: Date().addingTimeInterval(0.1))
            precondition(failures.isEmpty, "the healthy job posted a failure")
            let size = try Data(contentsOf: url).count
            precondition(size == 4, "the healthy gates did not all write")
        }

        // 2. A failure from range 0 while start() is still opening: later ranges are refused.
        do {
            let url = try staging("failure")
            let job = Job()
            var failures: [Failure] = []
            job.done = { if case .failure(let f) = $0 { failures.append(f) } }
            let queues = (0..<4).map { _ in DispatchQueue(label: "td.fx2.range.failure") }
            let gates = queues.map { Fx2RangeGate($0) }
            let conns = (0..<4).map { _ in NWConnection() }
            let h = try FileHandle(forWritingTo: url)
            precondition(job.admitPublic(conns[0], queues[0], gates[0]))
            queues[0].sync {
                precondition(gates[0].open(h))
                job.failPublic("early") // as .failed would, on the range queue
            }
            job.q.sync {} // the failure block has run: the job is ended
            for i in 1..<4 {
                precondition(!job.admitPublic(conns[i], queues[i], gates[i]), "a range was admitted after the job ended")
            }
            let stopped = DispatchSemaphore(value: 0)
            DispatchQueue.global().async {
                job.stop()
                stopped.signal()
            }
            precondition(stopped.wait(timeout: .now() + 5) == .success, "stop() did not return")
            precondition(job.conns.count == 1 && job.conns[0].cancelled, "a started range was not cancelled")
            queues[0].sync {
                precondition(!gates[0].open(h), "a halted gate opened")
                precondition(!gates[0].write(byte), "a halted gate wrote")
            }
            let size = try Data(contentsOf: url).count
            usleep(300_000)
            let later = try Data(contentsOf: url).count
            precondition(later == size, "the staging file grew after the job ended")
            RunLoop.main.run(until: Date().addingTimeInterval(0.2))
            precondition(failures.count == 1 && failures[0].early, "the early failure did not reach main once")
        }

        // 3. PUT: the same order. It has no gate, so a late range is refused and none is kept.
        do {
            let job = Job()
            job.put = true
            var failures: [Failure] = []
            job.done = { if case .failure(let f) = $0 { failures.append(f) } }
            let queues = (0..<4).map { _ in DispatchQueue(label: "td.fx2.range.put") }
            let gates = queues.map { Fx2RangeGate($0) }
            let conns = (0..<4).map { _ in NWConnection() }
            precondition(job.admitPublic(conns[0], queues[0], gates[0]))
            queues[0].sync { job.failPublic("early") }
            job.q.sync {}
            for i in 1..<4 {
                precondition(!job.admitPublic(conns[i], queues[i], gates[i]), "a PUT range was admitted after the job ended")
            }
            precondition(job.gates.isEmpty, "a PUT registered a gate")
            precondition(job.conns.count == 1 && job.conns[0].cancelled, "a started PUT range was not cancelled")
            RunLoop.main.run(until: Date().addingTimeInterval(0.2))
            precondition(failures.count == 1 && failures[0].early, "the early PUT failure did not reach main once")
        }

        FileHandle.standardError.write(Data("fx2 job admit: ok\n".utf8))
    }
}

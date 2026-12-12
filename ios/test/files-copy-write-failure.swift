// TwinDesk — GPL-3.0, see LICENSE.
// Compiled with the production Files.copy body by run-files-copy-write-failure.py in a disposable
// directory. A sink over a real file throws at chosen writes and refuses chosen restores, the way a
// full disk and a handle that cannot be rewound do, without a crash or a device.
import Foundation
import CryptoKit

enum CopyFailure: Error { case refused }

// Stands in for the destination handle in the extracted copy (the runner swaps the parameter type
// only). Every operation goes to a real file unless the case under test refuses it.
final class Sink {
    let handle: FileHandle
    var failWriteAt = 0        // the 1-based write call that throws; 0 never
    var refuseTruncate = false
    var refuseSeek = false
    var refuseOffset = false
    private var writes = 0
    init(_ handle: FileHandle) { self.handle = handle }
    func offset() throws -> UInt64 {
        if refuseOffset { throw CopyFailure.refused }
        return try handle.offset()
    }
    func write(contentsOf d: Data) throws {
        writes += 1
        if writes == failWriteAt { throw CopyFailure.refused }
        try handle.write(contentsOf: d)
    }
    func truncate(atOffset o: UInt64) throws {
        if refuseTruncate { throw CopyFailure.refused }
        try handle.truncate(atOffset: o)
    }
    func seek(toOffset o: UInt64) throws {
        if refuseSeek { throw CopyFailure.refused }
        try handle.seek(toOffset: o)
    }
}

extension Files {
    private static func classify(_ outcome: Files.CopyOutcome) -> String {
        switch outcome {
        case .done: return "done"
        case .retry: return "retry"
        case .retire: return "retire"
        }
    }

    private static func classify(_ next: Files.CopyNext) -> String {
        switch next {
        case .accept: return "accept"
        case .replay: return "replay"
        case .retire: return "retire"
        }
    }

    // The receipt end() would send: it trusts the logical count and the chunks' hash, not the file.
    private static func acknowledges(_ outcome: Files.CopyOutcome) -> Bool {
        if case .done = outcome { return true }
        return false
    }

    static func runCopyWriteFailureTests(_ base: URL) throws {
        try FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        let source = base.appendingPathComponent("source")
        // Two writes: the first 1 MiB succeeds, the second (100 bytes) is the one a case may fail.
        let payload = Data((0..<(1 << 20) + 100).map { UInt8($0 % 251) })
        try payload.write(to: source)
        let want = Data(SHA256.hash(data: payload))
        let size = Int64(payload.count)

        func destination(_ name: String, _ prior: Data = Data()) throws -> (URL, FileHandle, Sink) {
            let url = base.appendingPathComponent(name)
            precondition(FileManager.default.createFile(atPath: url.path, contents: prior))
            let handle = try FileHandle(forWritingTo: url)
            return (url, handle, Sink(handle))
        }

        // Fast path: every byte is copied and hashed, and the file holds exactly them.
        let (happyURL, happyHandle, happy) = try destination("happy")
        let done = Files.copy(source, into: happy)
        try happyHandle.close()
        guard case .done(let h, let n) = done, n == size, Data(h.finalize()) == want,
              try Data(contentsOf: happyURL) == payload else { preconditionFailure("fast path") }
        precondition(acknowledges(done))

        // Any refused restore step must retire the file: truncate, seek, or the offset check that
        // verifies them. After a partial copy it is dirty at a nonzero offset and holds a stale
        // prefix, so a chunk replay would be acknowledged as complete.
        let refusals: [(String, (Sink) -> Void)] = [
            ("truncate", { $0.refuseTruncate = true }),
            ("seek", { $0.refuseSeek = true }),
            ("offset", { $0.refuseOffset = true }),
        ]
        for (name, refuse) in refusals {
            let (url, handle, sink) = try destination("restore-\(name)")
            sink.failWriteAt = 2
            refuse(sink)
            let outcome = Files.copy(source, into: sink)
            let offset = try handle.offset()
            try handle.close()
            let bytes = try Data(contentsOf: url)
            precondition(classify(outcome) == "retire", name)
            precondition(!acknowledges(outcome), name)
            // A refused truncate keeps the prefix at a nonzero offset, so a replay would be
            // acknowledged as complete. A refused seek or offset check cannot be verified: retire.
            if name == "truncate" { precondition(offset != 0 && !bytes.isEmpty && bytes != payload) }
        }

        // A partial copy restored to a verified empty file may be replayed by the chunk way, and
        // the replay lands exactly the payload.
        let (retryURL, retryHandle, retry) = try destination("retry")
        retry.failWriteAt = 2
        let retryOutcome = Files.copy(source, into: retry)
        let retryOffset = try retryHandle.offset()
        let retryBytes = try Data(contentsOf: retryURL)
        precondition(classify(retryOutcome) == "retry")
        precondition(retryOffset == 0)
        precondition(retryBytes.isEmpty)
        try retryHandle.write(contentsOf: payload) // the chunk way's replay
        try retryHandle.close()
        let replayed = try Data(contentsOf: retryURL)
        precondition(replayed == payload)

        // After the copy: a finished download or an end already held retires instead of asking for
        // a replay the computer has already retired; a failure with neither still takes the early
        // chunk fallback.
        for downloaded in [true, false] {
            for ended in [true, false] {
                precondition(classify(Files.next(done, downloaded: downloaded, ended: ended)) == "accept")
                precondition(classify(Files.next(.retire, downloaded: downloaded, ended: ended)) == "retire")
            }
        }
        precondition(classify(Files.next(.retry, downloaded: false, ended: false)) == "replay")
        precondition(classify(Files.next(.retry, downloaded: false, ended: true)) == "retire")
        precondition(classify(Files.next(.retry, downloaded: true, ended: false)) == "retire")
        precondition(classify(Files.next(.retry, downloaded: true, ended: true)) == "retire")
    }
}

@main
struct FilesCopyWriteFailureTests {
    static func main() throws {
        try Files.runCopyWriteFailureTests(URL(fileURLWithPath: CommandLine.arguments[1]))
        FileHandle.standardError.write(Data("files copy write failure: ok\n".utf8))
    }
}

// TwinDesk — GPL-3.0, see LICENSE.
// Compiled with the production Files.copy body by run-files-copy-write-failure.py in a disposable
// directory. A read-only handle makes the write throw the way a full disk does, without a crash.
import Foundation
import CryptoKit

extension Files {
    static func runCopyWriteFailureTests(_ base: URL) throws {
        try FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        let source = base.appendingPathComponent("source")
        let payload = Data((0..<4096).map { UInt8($0 % 251) })
        try payload.write(to: source)

        // Writable: the legitimate receive still copies every byte and hashes them.
        let out = base.appendingPathComponent("out")
        precondition(FileManager.default.createFile(atPath: out.path, contents: nil))
        let w = try FileHandle(forWritingTo: out)
        let copied = Files.copy(source, into: w)
        try w.close()
        precondition(copied?.1 == Int64(payload.count))
        let written = try Data(contentsOf: out)
        precondition(written == payload)
        precondition(copied != nil && Data(copied!.0.finalize()) == Data(SHA256.hash(data: payload)))

        // Read-only: the first write throws. The copy reports failure and leaves the handle and
        // the file's prior content as they were, so the chunk fallback starts at byte 0.
        let kept = base.appendingPathComponent("kept")
        let prior = Data("prior".utf8)
        try prior.write(to: kept)
        let ro = try FileHandle(forReadingFrom: kept)
        let before = try ro.offset()
        precondition(Files.copy(source, into: ro) == nil)
        let afterWrite = try ro.offset()
        precondition(afterWrite == before)
        try ro.close()
        let after = try Data(contentsOf: kept)
        precondition(after == prior)
    }
}

@main
struct FilesCopyWriteFailureTests {
    static func main() throws {
        try Files.runCopyWriteFailureTests(URL(fileURLWithPath: CommandLine.arguments[1]))
        FileHandle.standardError.write(Data("files copy write failure: ok\n".utf8))
    }
}

// TwinDesk — GPL-3.0, see LICENSE.
// Compiled by run-io-buffers.py with the production BLE, file copy and resume loops.
import Foundation
import CryptoKit

enum Probe {
    static var buffers = 0
    static var previous: UInt?
    static func reset() { buffers = 0; previous = nil }
    static func fill(_ raw: UnsafeMutableRawBufferPointer) {
        let address = UInt(bitPattern: raw.baseAddress!)
        if previous != address { buffers += 1 }
        previous = address
    }
}
extension FileHandle {
    func countedRead(upToCount n: Int) throws -> Data? {
        let d = try read(upToCount: n)
        if let d, !d.isEmpty { Probe.buffers += 1 }
        return d
    }
}
extension Data {
    var hex: String { map { String(format: "%02x", $0) }.joined() }
}

@main
enum Buffers {
    static func main() throws {
        let mode = CommandLine.arguments[1]
        // Nonzero startIndex, full-size socket read, and short last fragment.
        let input = Data((0..<8199).map { UInt8(truncatingIfNeeded: $0) }).dropFirst(7)
        for mtu in [20, 182, 512] {
            let pipe = Pipe()
            pipe.split(input, mtu)
            precondition(pipe.inflight == pipe.writes.count && pipe.notes.allSatisfy { $0.4 == 3 })
            for (direction, parts) in [("UP", pipe.writes), ("DOWN", pipe.notes.map { $0.1 })] {
                var offset = 0, copied = 0
                input.withUnsafeBytes { source in
                    for part in parts {
                        precondition(part.count == min(mtu, input.count - offset))
                        part.withUnsafeBytes { bytes in
                            if bytes.baseAddress != source.baseAddress! + offset { copied += bytes.count }
                        }
                        offset += part.count
                    }
                }
                precondition(Data(parts.joined()) == input)
                if mode != "before" { precondition(copied <= 14) } // possible inline tail
                print("\(mode) BLE \(direction) limit \(mtu), \(parts.count) fragments, \(copied) copied bytes")
            }
            pipe.notes.removeAll()
        }

        let src = URL(fileURLWithPath: "source"), dst = URL(fileURLWithPath: "copy")
        let count = mode == "test" ? 3 : 64
        var payload = Data()
        for i in 0..<count { payload.append(Data(repeating: UInt8(i), count: Fx2.ioBytes)) }
        payload.append(input)
        try payload.write(to: src)
        try Data().write(to: dst)
        let output = try FileHandle(forWritingTo: dst)
        Probe.reset()
        let result = Files.copy(src, into: output)!
        try output.close()
        let copy = try Data(contentsOf: dst)
        let hash = SHA256.hash(data: payload)
        precondition(copy == payload && result.1 == payload.count && result.0.finalize() == hash)
        print("\(mode) download \(result.1) bytes, \(Probe.buffers) payload buffers")
        if mode != "before" { precondition(Probe.buffers == 1) }

        // Benchmark two completed 32 MiB ranges. Exercise unaligned boundaries in the test.
        let cut = mode == "test" ? payload.count / 2 + 11 : 32 << 20
        let end = mode == "test" ? payload.count - 19 : 64 << 20
        let ranges = [Fx2.Range(i: 0, off: 0, len: Int64(cut)),
                      Fx2.Range(i: 1, off: Int64(cut), len: Int64(end - cut))]
        Probe.reset()
        let resumed = Fx2.hashRanges(src, ranges, 2)!
        precondition(resumed.hashes == [payload[..<cut], payload[cut..<end]].map { Data(SHA256.hash(data: $0)).hex })
        precondition(resumed.whole.finalize() == SHA256.hash(data: payload[..<end]))
        print("\(mode) resume \(end) bytes, \(Probe.buffers) payload buffers")
        if mode != "before" { precondition(Probe.buffers == 1) }
        try payload.prefix(end - 1).write(to: src)
        precondition(Fx2.hashRanges(src, ranges, 2) == nil, "short final range must fail")
    }
}

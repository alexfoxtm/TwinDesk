// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Converts a CMBlockBuffer containing 4-byte length-prefixed AVCC NALUs into an Annex-B stream
// (00 00 00 01 start codes). Handles multi-segment (non-contiguous) CMBlockBuffers via
// CMBlockBufferCopyDataBytes and bounds-checks every NALU length before reading.
import CoreMedia
import Foundation

func annexB(from block: CMBlockBuffer) -> Data? {
    let totalLen = CMBlockBufferGetDataLength(block)
    if totalLen == 0 { return Data() }
    var atOffset = 0
    var totalOut = 0
    var ptr: UnsafeMutablePointer<CChar>?
    if CMBlockBufferGetDataPointer(block, atOffset: 0, lengthAtOffsetOut: &atOffset, totalLengthOut: &totalOut, dataPointerOut: &ptr) == kCMBlockBufferNoErr,
       let base = ptr, totalOut == totalLen, atOffset >= totalLen {
        return base.withMemoryRebound(to: UInt8.self, capacity: totalLen) { b in
            annexB(from: UnsafeBufferPointer(start: b, count: totalLen))
        }
    }
    var copy = [UInt8](repeating: 0, count: totalLen)
    let status = copy.withUnsafeMutableBytes { raw -> OSStatus in
        guard let dst = raw.baseAddress else { return kCMBlockBufferBadPointerParameterErr }
        return CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: totalLen, destination: dst)
    }
    guard status == kCMBlockBufferNoErr else { return nil }
    return copy.withUnsafeBufferPointer { annexB(from: $0) }
}

func annexB(from bytes: UnsafeBufferPointer<UInt8>) -> Data {
    let len = bytes.count
    guard let base = bytes.baseAddress else { return Data() }
    var d = Data(capacity: len + 16)
    var off = 0
    while off + 4 <= len {
        let n = Int((UInt32(base[off]) << 24) | (UInt32(base[off + 1]) << 16) | (UInt32(base[off + 2]) << 8) | UInt32(base[off + 3]))
        off += 4
        if n <= 0 || n > len - off { break }
        d.append(contentsOf: [0, 0, 0, 1])
        d.append(base + off, count: n)
        off += n
    }
    return d
}

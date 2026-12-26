// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
import CoreMedia
import Foundation

let packetHeaderSize = 12

// Both video and codec config reserve their scrcpy header in the outgoing buffer.
func setPacketHeader(_ packet: inout Data, flags: UInt64, pts: UInt64) {
    guard packet.count >= packetHeaderSize else { return }
    let v = flags | (pts & ((1 << 61) - 1))
    packet.withUnsafeMutableBytes { bytes in
        bytes.storeBytes(of: v.bigEndian, as: UInt64.self)
        bytes.storeBytes(of: UInt32(bytes.count - packetHeaderSize).bigEndian, toByteOffset: 8, as: UInt32.self)
    }
}

// AVCC lengths and Annex-B start codes are both four bytes. Copy even split
// NALUs directly to their final position, then replace valid lengths in place.
func annexB(from block: CMBlockBuffer, reservingPacketHeader: Bool = false) -> Data? {
    let length = CMBlockBufferGetDataLength(block)
    guard length > 0 else { return Data() }
    let start = reservingPacketHeader ? packetHeaderSize : 0
    guard length <= Int.max - start, let storage = malloc(start + length) else { return nil }
    guard CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: length,
                                     destination: storage + start) == kCMBlockBufferNoErr else {
        free(storage)
        return nil
    }
    let bytes = UnsafeMutableRawBufferPointer(start: storage, count: start + length)
    var off = start
    while bytes.count - off >= 4 {
        let n = Int(UInt32(bigEndian: bytes.loadUnaligned(fromByteOffset: off, as: UInt32.self)))
        guard n > 0, n <= bytes.count - off - 4 else { break }
        bytes.storeBytes(of: UInt32(1).bigEndian, toByteOffset: off, as: UInt32.self)
        off += 4 + n
    }
    // A malformed suffix keeps the valid prefix. Never emit a header alone.
    guard off > start else {
        free(storage)
        return Data()
    }
    if start > 0 { memset(storage, 0, start) }
    return Data(bytesNoCopy: storage, count: off, deallocator: .free)
}

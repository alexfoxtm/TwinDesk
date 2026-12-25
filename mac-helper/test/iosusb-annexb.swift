// TwinDesk — GPL-3.0, see LICENSE.
// Length-prefixed AVCC CMBlockBuffer -> Annex-B conversion (macshare-iosusb): handles
// multi-segment (non-contiguous) CMBlockBuffers without OOB reads and rejects truncated/malformed
// NALU lengths. Run from mac-helper/:
//   xcrun swiftc -framework CoreMedia -o /tmp/iosusb-annexb \
//     Sources/macshare-iosusb/AnnexB.swift test/iosusb-annexb.swift && /tmp/iosusb-annexb
import CoreMedia
import Foundation

var failures = 0
func expect(_ condition: Bool, _ what: String) {
  if !condition {
    failures += 1
    FileHandle.standardError.write(Data("iosusb-annexb: \(what)\n".utf8))
  }
}

/// Builds a non-contiguous CMBlockBuffer from separate heap allocations (one per segment).
func withMultiSegmentBlock(_ segments: [[UInt8]], _ body: (CMBlockBuffer) -> Void) {
  var block: CMBlockBuffer?
  let st = CMBlockBufferCreateEmpty(
    allocator: kCFAllocatorDefault,
    capacity: UInt32(segments.count),
    flags: 0,
    blockBufferOut: &block
  )
  precondition(st == kCMBlockBufferNoErr, "CMBlockBufferCreateEmpty failed: \(st)")
  guard let block else { fatalError("nil CMBlockBuffer") }

  var allocs: [UnsafeMutableRawPointer] = []
  defer { for p in allocs { p.deallocate() } }

  for seg in segments {
    let raw = UnsafeMutableRawPointer.allocate(byteCount: max(1, seg.count), alignment: 1)
    allocs.append(raw)
    if !seg.isEmpty {
      seg.withUnsafeBytes { raw.copyMemory(from: $0.baseAddress!, byteCount: seg.count) }
    }
    let appendSt = CMBlockBufferAppendMemoryBlock(
      block,
      memoryBlock: raw,
      length: seg.count,
      blockAllocator: kCFAllocatorNull,
      customBlockSource: nil,
      offsetToData: 0,
      dataLength: seg.count,
      flags: 0
    )
    precondition(appendSt == kCMBlockBufferNoErr, "CMBlockBufferAppendMemoryBlock failed: \(appendSt)")
  }
  body(block)
}

func makeContiguousBlock(_ bytes: [UInt8]) -> CMBlockBuffer {
  var block: CMBlockBuffer?
  let st = CMBlockBufferCreateWithMemoryBlock(
    allocator: kCFAllocatorDefault,
    memoryBlock: nil,
    blockLength: max(1, bytes.count),
    blockAllocator: kCFAllocatorDefault,
    customBlockSource: nil,
    offsetToData: 0,
    dataLength: bytes.count,
    flags: 0,
    blockBufferOut: &block
  )
  precondition(st == kCMBlockBufferNoErr, "CMBlockBufferCreateWithMemoryBlock failed: \(st)")
  guard let block else { fatalError("nil CMBlockBuffer") }
  if !bytes.isEmpty {
    let replaceSt = bytes.withUnsafeBytes {
      CMBlockBufferReplaceDataBytes(with: $0.baseAddress!, blockBuffer: block, offsetIntoDestination: 0, dataLength: bytes.count)
    }
    precondition(replaceSt == kCMBlockBufferNoErr, "CMBlockBufferReplaceDataBytes failed: \(replaceSt)")
  }
  return block
}

@main
struct IosUsbAnnexBTest {
  static func main() {
    // 1. Two-segment non-contiguous CMBlockBuffer with a NALU payload spanning the boundary.
    withMultiSegmentBlock([
      [0x00, 0x00, 0x00, 0x06, 0x65, 0x88],
      [0x84, 0x21, 0xAA, 0xBB],
    ]) { block in
      var atOffset = 0
      var totalLen = 0
      var ptr: UnsafeMutablePointer<CChar>?
      let st = CMBlockBufferGetDataPointer(block, atOffset: 0, lengthAtOffsetOut: &atOffset, totalLengthOut: &totalLen, dataPointerOut: &ptr)
      expect(st == kCMBlockBufferNoErr, "CMBlockBufferGetDataPointer should succeed on 2-segment block")
      expect(atOffset == 6 && totalLen == 10 && atOffset < totalLen,
             "2-segment block must be non-contiguous (atOffset=\(atOffset), totalLen=\(totalLen))")
      let out = annexB(from: block)
      let expected = Data([0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84, 0x21, 0xAA, 0xBB])
      expect(out == expected, "2-segment NALU payload spanning boundary converts to exact Annex-B")
    }

    // 2. Two-segment non-contiguous CMBlockBuffer splitting the 4-byte length prefix itself.
    withMultiSegmentBlock([
      [0x00, 0x00],
      [0x00, 0x03, 0x61, 0x9A, 0x42],
    ]) { block in
      let out = annexB(from: block)
      let expected = Data([0x00, 0x00, 0x00, 0x01, 0x61, 0x9A, 0x42])
      expect(out == expected, "2-segment split length header converts to exact Annex-B")
    }

    // 3. Multiple NALUs spanning two segments.
    withMultiSegmentBlock([
      [0x00, 0x00, 0x00, 0x02, 0x67, 0x42, 0x00, 0x00, 0x00],
      [0x04, 0x68, 0xCE, 0x3C, 0x80],
    ]) { block in
      let out = annexB(from: block)
      let expected = Data([
        0x00, 0x00, 0x00, 0x01, 0x67, 0x42,
        0x00, 0x00, 0x00, 0x01, 0x68, 0xCE, 0x3C, 0x80,
      ])
      expect(out == expected, "multiple NALUs across 2 segments convert cleanly")
    }

    // 4. Single contiguous CMBlockBuffer (zero-copy fast path).
    do {
      let block = makeContiguousBlock([
        0x00, 0x00, 0x00, 0x02, 0x65, 0x01,
        0x00, 0x00, 0x00, 0x03, 0x41, 0x02, 0x03,
      ])
      let out = annexB(from: block)
      let expected = Data([
        0x00, 0x00, 0x00, 0x01, 0x65, 0x01,
        0x00, 0x00, 0x00, 0x01, 0x41, 0x02, 0x03,
      ])
      expect(out == expected, "contiguous block converts multiple NALUs")
    }

    // 5. Truncated NALU length (single-segment and multi-segment) must not read OOB.
    withMultiSegmentBlock([
      [0x00, 0x00, 0x00, 0x64], // claims 100 bytes
      [0x65, 0x88, 0x84],       // only 3 bytes present
    ]) { block in
      expect(annexB(from: block) == Data(), "truncated 2-segment NALU stops without OOB read")
    }

    // 6. Valid NALU followed by a truncated NALU keeps the valid one and stops safely.
    do {
      let block = makeContiguousBlock([
        0x00, 0x00, 0x00, 0x02, 0x65, 0xAA,
        0x00, 0x00, 0x00, 0x10, 0x61, 0xBB, // claims 16 bytes, only 2 present
      ])
      let expected = Data([0x00, 0x00, 0x00, 0x01, 0x65, 0xAA])
      expect(annexB(from: block) == expected, "valid NALU before truncated NALU is preserved")
    }

    // 7. Huge 0xFFFFFFFF length, zero-length NALU, short trailing bytes, and empty block.
    do {
      let huge = makeContiguousBlock([0xFF, 0xFF, 0xFF, 0xFF, 0x65, 0x01])
      expect(annexB(from: huge) == Data(), "0xFFFFFFFF length stops safely without overflow/OOB")

      let zero = makeContiguousBlock([0x00, 0x00, 0x00, 0x00, 0x65, 0x01])
      expect(annexB(from: zero) == Data(), "zero-length NALU stops safely")

      let short = makeContiguousBlock([0x00, 0x00, 0x01])
      expect(annexB(from: short) == Data(), "fewer than 4 bytes yields empty data")

      var empty: CMBlockBuffer?
      let st = CMBlockBufferCreateEmpty(allocator: kCFAllocatorDefault, capacity: 0, flags: 0, blockBufferOut: &empty)
      precondition(st == kCMBlockBufferNoErr)
      expect(annexB(from: empty!) == Data(), "empty CMBlockBuffer yields empty data")
    }

    if failures > 0 { exit(1) }
    print("iosusb annexb: ok")
  }
}

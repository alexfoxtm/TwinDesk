#!/bin/sh
# TwinDesk — GPL-3.0, see LICENSE.
# Feed synthetic CoreMedia samples to the USB encoder's packet writer without opening a device.
set -eu
cd "$(dirname "$0")/.."
mkdir -p .build
tmp=$(mktemp -d .build/helper-hot-paths5.XXXXXX)
trap 'rm -rf "$tmp"' EXIT
{
cat <<'SWIFT'
import CoreMedia
import Foundation
SWIFT
sed -n '/^func withMultiSegmentBlock(/,/^}/p; /^func makeContiguousBlock(/,/^}/p' test/iosusb-annexb.swift
cat <<'SWIFT'
final class Sink {
    var packets = [NSData]()
    func write(_ data: Data) { packets.append(data as NSData) }
}
final class Encoder {
    let out = Sink()
    let t0 = CMTime.zero
    var sentConfig: Data?
SWIFT
sed -n '/^    func encoded(/,/^    }/p' Sources/macshare-iosusb/main.swift
cat <<'SWIFT'
}

let sps: [UInt8] = [0x67, 0x42, 0, 0x0a, 0xf8, 0x41, 0xa2]
let pps: [UInt8] = [0x68, 0xce, 0x38, 0x80]
var format: CMFormatDescription?
let status = sps.withUnsafeBufferPointer { s in
    pps.withUnsafeBufferPointer { p in
        CMVideoFormatDescriptionCreateFromH264ParameterSets(allocator: nil, parameterSetCount: 2,
            parameterSetPointers: [s.baseAddress!, p.baseAddress!], parameterSetSizes: [s.count, p.count],
            nalUnitHeaderLength: 4, formatDescriptionOut: &format)
    }
}
precondition(status == noErr)
let encoder = Encoder()
func send(_ block: CMBlockBuffer) {
    var size = CMBlockBufferGetDataLength(block)
    var timing = CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: CMTime(value: 1, timescale: 2),
                                    decodeTimeStamp: .invalid)
    var sample: CMSampleBuffer?
    precondition(CMSampleBufferCreateReady(allocator: nil, dataBuffer: block, formatDescription: format,
        sampleCount: 1, sampleTimingEntryCount: 1, sampleTimingArray: &timing,
        sampleSizeEntryCount: 1, sampleSizeArray: &size, sampleBufferOut: &sample) == noErr)
    encoder.encoded(sample!)
}

// Split length, unaligned second length, repeated config, and a truncated suffix.
let avcc: [UInt8] = [0,0,0,1,0x65, 0,0,0,2,0x61,0xaa]
withMultiSegmentBlock([Array(avcc.prefix(2)), Array(avcc.dropFirst(2))]) { send($0) }
send(makeContiguousBlock(avcc + [0,0,0,3,0xff]))
send(makeContiguousBlock([0xff,0xff,0xff,0xff,0]))
send(makeContiguousBlock([0]))
let config = Data([0x40,0,0,0,0,0,0,0, 0,0,0,19, 0,0,0,1] + sps + [0,0,0,1] + pps)
let frame = Data([0x20,0,0,0,0,7,0xa1,0x20, 0,0,0,11, 0,0,0,1,0x65, 0,0,0,1,0x61,0xaa])
precondition(encoder.out.packets.map { $0 as Data } == [config, frame, frame])

for n in [0, 1, 11, 12, 13, 255, 256, 65536, 1 << 20] {
    let original = Data(repeating: 0xa5, count: n + 3) as NSData
    var slice = (original as Data).dropFirst(3)
    setPacketHeader(&slice, flags: 0, pts: .max)
    var expected = Data(repeating: 0xa5, count: n)
    if n >= 12 {
        expected.replaceSubrange(0..<8, with: [0x1f,255,255,255,255,255,255,255])
        withUnsafeBytes(of: UInt32(n - 12).bigEndian) { expected.replaceSubrange(8..<12, with: $0) }
    }
    precondition(slice == expected && original as Data == Data(repeating: 0xa5, count: n + 3))
}
print("helper USB Annex-B packets and config: ok")
SWIFT
} > "$tmp/main.swift"
swiftc -O -swift-version 5 -warnings-as-errors Sources/macshare-iosusb/AnnexB.swift "$tmp/main.swift" -o "$tmp/test"
"$tmp/test"

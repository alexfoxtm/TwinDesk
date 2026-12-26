// TwinDesk — GPL-3.0, see LICENSE.
// Run with mac-helper/dev/native-hot-paths.sh. The runner inserts the production queue below.
import Foundation
import CoreMedia
import AudioToolbox
import ScreenCaptureKit

func measure(_ name: String, _ iterations: Int, _ run: () -> Void) {
  guard CommandLine.arguments.contains("--bench") else { return }
  run()
  let samples = (0..<9).map { _ -> Double in
    let start = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
    for _ in 0..<iterations { run() }
    return Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - start) / Double(iterations)
  }
  print(name, "median ns", samples.sorted()[4], samples)
}

func log(_ message: String) {}

func sample(_ frames: Int, _ channels: Int, _ planar: Bool) -> (CMSampleBuffer, [Float]) {
  let stride = UInt32(4 * (planar ? 1 : channels))
  var asbd = AudioStreamBasicDescription(mSampleRate: 48000, mFormatID: kAudioFormatLinearPCM,
    mFormatFlags: kAudioFormatFlagsNativeFloatPacked | (planar ? kAudioFormatFlagIsNonInterleaved : 0),
    mBytesPerPacket: stride, mFramesPerPacket: 1, mBytesPerFrame: stride,
    mChannelsPerFrame: UInt32(channels), mBitsPerChannel: 32, mReserved: 0)
  var desc: CMAudioFormatDescription?
  precondition(CMAudioFormatDescriptionCreate(allocator: nil, asbd: &asbd, layoutSize: 0, layout: nil,
    magicCookieSize: 0, magicCookie: nil, extensions: nil, formatDescriptionOut: &desc) == noErr)
  let left = (0..<frames).map { Float($0 + 1) / 2048 }
  let right = channels == 1 ? left : left.map { -$0 }
  let stereo = zip(left, right).flatMap { [$0, $1] }
  let values = channels == 1 ? left : (planar ? left + right : stereo)
  var block: CMBlockBuffer?
  let bytes = values.count * 4
  precondition(CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: bytes, blockAllocator: nil,
    customBlockSource: nil, offsetToData: 0, dataLength: bytes, flags: 0, blockBufferOut: &block) == noErr)
  values.withUnsafeBytes { p in
    precondition(CMBlockBufferReplaceDataBytes(with: p.baseAddress!, blockBuffer: block!, offsetIntoDestination: 0, dataLength: bytes) == noErr)
  }
  var sb: CMSampleBuffer?
  precondition(CMAudioSampleBufferCreateReadyWithPacketDescriptions(allocator: nil, dataBuffer: block!,
    formatDescription: desc!, sampleCount: frames, presentationTimeStamp: .zero, packetDescriptions: nil, sampleBufferOut: &sb) == noErr)
  return (sb!, stereo)
}

// Vary packet sizes and layouts on a single capture. Check exact fd 3 bytes before timing to /dev/null.
let capture = AudioCapture()
let sink = dup(3)
precondition(sink >= 0)
for (name, channels, planar) in [("mono", 1, false), ("planar", 2, true), ("stereo", 2, false)] {
  for frames in [480, 1024] {
    let (sb, expected) = sample(frames, channels, planar)
    let pipe = Pipe()
    precondition(dup2(pipe.fileHandleForWriting.fileDescriptor, 3) == 3)
    capture.receive(didOutputSampleBuffer: sb, of: .screen)
    capture.receive(didOutputSampleBuffer: sb, of: .audio)
    precondition(dup2(sink, 3) == 3)
    pipe.fileHandleForWriting.closeFile()
    let actual = pipe.fileHandleForReading.readDataToEndOfFile()
    precondition(actual == expected.withUnsafeBytes { Data($0) }, "wrong PCM output")
    measure("PCM \(name) \(frames)", 10000) {
      capture.receive(didOutputSampleBuffer: sb, of: .audio)
    }
  }
}

final class CBMutableCharacteristic {}
final class Central { var maximumUpdateValueLength = 20 }
var sent = 0
func emit(_ event: [String: Any]) {
  precondition(event["event"] as? String == "ble.sent")
  sent += event["bytes"] as! Int
}

final class Radio {
  var slots = 0
  var record = true
  var delivered = [(CBMutableCharacteristic, Data)]()
  @inline(never) func updateValue(_ chunk: Data, for chr: CBMutableCharacteristic, onSubscribedCentrals: [Central]) -> Bool {
    guard slots > 0 else { return false }
    slots -= 1
    if record { delivered.append((chr, chunk)) }
    return true
  }
}

final class Harness {
  let pm: Radio? = Radio()
  let down = CBMutableCharacteristic()
  let ctrl = CBMutableCharacteristic()
  let id = UUID()
  let c = Central()
  var centrals = [UUID: Central]()
  init() { centrals[id] = c }
  func send(_ bytes: Data, ctrl: Bool = false) { enqueue(dev: id.uuidString, chr: ctrl ? self.ctrl : down, data: bytes) }
  func ready(_ slots: Int) { pm!.slots = slots; pump(id) }
  var pending: Bool { out[id] != nil }
  // Insert BLE queue here.
}

// Refill a partially drained queue, including control traffic. Refusals must leave the head intact.
let h = Harness()
let radio = h.pm!
let first = Data(0..<85)
h.send(first)
precondition(sent == 0 && radio.delivered.isEmpty)
h.ready(3)
precondition(sent == 60 && h.pending)
h.send(Data([200, 201]), ctrl: true)
h.send(Data([202]))
h.ready(0)
precondition(sent == 60 && radio.delivered.count == 3)
h.ready(3)
precondition(sent == 85 && h.pending && radio.delivered.last!.0 === h.ctrl)
h.ready(1)
precondition(sent == 86 && !h.pending && radio.delivered.last!.0 === h.down)
precondition(radio.delivered.reduce(Data()) { $0 + $1.1 } == first + Data([200, 201, 202]))
print("PCM layouts and BLE backpressure passed")

radio.record = false
let bytes = Data(repeating: 13, count: 65536) // shared/blepipe.js high water
for (mtu, batch, n) in [(20, 4, 2), (185, 4, 25), (244, 1, 15), (512, 4, 80), (244, 10000, 100)] {
  h.c.maximumUpdateValueLength = mtu
  measure("BLE \(mtu) \(batch)", n) {
    sent = 0
    radio.slots = 0
    h.send(bytes)
    while h.pending { h.ready(batch) }
    precondition(sent == bytes.count)
  }
}

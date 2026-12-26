// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Pointer lines are the helper's hottest IPC. mac/helper.js sendMove and a plain phone
// move (JSON.stringify of ev, bounds, cmd) have one fixed spelling. Matching that spelling
// skips the nested object graph. The numbers themselves still go through JSONSerialization:
// strtod and Swift's Double parser disagree with it by 1 ulp, which changes Int64(dx.rounded())
// once a delta is large. Any other byte returns nil and the caller uses the general parser.
import Foundation
import Darwin

struct HelperInjectMove {
  var dx: Double
  var dy: Double
}

struct HelperInputMove {
  var x: Double
  var y: Double
  var minX: Double
  var minY: Double
  var width: Double
  var height: Double
}

private let injectPrefix = Array("{\"ev\":{\"t\":\"k.mm\",\"dx\":".utf8)
private let injectDy = Array(",\"dy\":".utf8)
private let injectSuffix = Array("},\"cmd\":\"inject\"}".utf8)

private let inputPrefix = Array("{\"ev\":{\"t\":\"in.mm\",\"x\":".utf8)
private let inputY = Array(",\"y\":".utf8)
private let inputBounds = Array("},\"bounds\":{\"x\":".utf8)
private let inputWidth = Array(",\"width\":".utf8)
private let inputHeight = Array(",\"height\":".utf8)
private let inputSuffix = Array("},\"cmd\":\"input\"}".utf8)

private struct Scan {
  let bytes: UnsafeBufferPointer<UInt8>
  var i = 0

  mutating func take(_ literal: [UInt8]) -> Bool {
    let n = i + literal.count
    guard n <= bytes.count else { return false }
    for k in literal.indices where bytes[i + k] != literal[k] { return false }
    i = n
    return true
  }

  // JSON number, no leading plus and no leading zero. At most 63 bytes: longer than any
  // finite double's JSON spelling, so a longer token falls back instead of being truncated.
  mutating func takeNumber() -> Range<Int>? {
    let start = i
    let n = bytes.count
    if i < n, bytes[i] == UInt8(ascii: "-") { i += 1 }
    guard i < n, bytes[i].isDigit else { return nil }
    if bytes[i] == UInt8(ascii: "0") {
      i += 1
    } else {
      while i < n, bytes[i].isDigit { i += 1 }
    }
    if i < n, bytes[i] == UInt8(ascii: ".") {
      i += 1
      let frac = i
      while i < n, bytes[i].isDigit { i += 1 }
      if i == frac { return nil }
    }
    if i < n, bytes[i] == UInt8(ascii: "e") || bytes[i] == UInt8(ascii: "E") {
      i += 1
      if i < n, bytes[i] == UInt8(ascii: "+") || bytes[i] == UInt8(ascii: "-") { i += 1 }
      let exp = i
      while i < n, bytes[i].isDigit { i += 1 }
      if i == exp { return nil }
    }
    if i - start >= 64 { return nil }
    return start..<i
  }
}

private extension UInt8 {
  var isDigit: Bool { self >= UInt8(ascii: "0") && self <= UInt8(ascii: "9") }
}

private func jsonDoubles(_ bytes: UnsafeBufferPointer<UInt8>, _ parts: [Range<Int>]) -> [Double]? {
  var n = 2
  for part in parts { n += part.count }
  var wrapped = [UInt8]()
  wrapped.reserveCapacity(n)
  wrapped.append(UInt8(ascii: "["))
  for (index, part) in parts.enumerated() {
    if index > 0 { wrapped.append(UInt8(ascii: ",")) }
    wrapped.append(contentsOf: bytes[part])
  }
  wrapped.append(UInt8(ascii: "]"))
  guard let values = try? JSONSerialization.jsonObject(with: Data(wrapped)) as? [NSNumber],
        values.count == parts.count else { return nil }
  return values.map { $0.doubleValue }
}

func helperInjectMove(_ line: String) -> HelperInjectMove? {
  line.utf8.withContiguousStorageIfAvailable { bytes -> HelperInjectMove? in
    var scan = Scan(bytes: bytes)
    guard scan.take(injectPrefix), let dx = scan.takeNumber(), scan.take(injectDy), let dy = scan.takeNumber(),
          scan.take(injectSuffix), scan.i == bytes.count else { return nil }
    guard let values = jsonDoubles(bytes, [dx, dy]), values.count == 2 else { return nil }
    return HelperInjectMove(dx: values[0], dy: values[1])
  } ?? nil
}

func helperInputMove(_ line: String) -> HelperInputMove? {
  line.utf8.withContiguousStorageIfAvailable { bytes -> HelperInputMove? in
    var scan = Scan(bytes: bytes)
    guard scan.take(inputPrefix), let x = scan.takeNumber(), scan.take(inputY), let y = scan.takeNumber(),
          scan.take(inputBounds), let minX = scan.takeNumber(), scan.take(inputY), let minY = scan.takeNumber(),
          scan.take(inputWidth), let width = scan.takeNumber(), scan.take(inputHeight), let height = scan.takeNumber(),
          scan.take(inputSuffix), scan.i == bytes.count else { return nil }
    guard let v = jsonDoubles(bytes, [x, y, minX, minY, width, height]), v.count == 6 else { return nil }
    return HelperInputMove(x: v[0], y: v[1], minX: v[2], minY: v[3], width: v[4], height: v[5])
  } ?? nil
}

private let pointerHead = Array("{\"event\":\"ev\",\"ev\":{\"dx\":".utf8)
private let pointerMid = Array(",\"dy\":".utf8)
private let pointerTail = Array(",\"t\":\"k.mm\"}}".utf8)

/// Bytes of {"event":"ev","ev":{"dx":..,"dy":..,"t":"k.mm"}}. Nil when a number is not finite.
/// Key order is not part of the wire: JSONSerialization already reorders dictionary keys.
func helperPointerMoveJSON(dx: Double, dy: Double) -> Data? {
  guard dx.isFinite, dy.isFinite,
        let pair = try? JSONSerialization.data(withJSONObject: [dx, dy]) else { return nil }
  let nums = pair.dropFirst().dropLast()
  guard let comma = nums.firstIndex(of: UInt8(ascii: ",")) else { return nil }
  var out = [UInt8]()
  out.reserveCapacity(pointerHead.count + pointerMid.count + pointerTail.count + nums.count)
  out += pointerHead
  out += nums[..<comma]
  out += pointerMid
  out += nums[nums.index(after: comma)...]
  out += pointerTail
  return Data(out)
}

/// Awake time in seconds, the clock behind ProcessInfo.systemUptime, without the singleton.
func helperUptime() -> Double {
  Double(clock_gettime_nsec_np(CLOCK_UPTIME_RAW)) * 1e-9
}

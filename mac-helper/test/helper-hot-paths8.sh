#!/bin/sh
# TwinDesk — GPL-3.0, see LICENSE.
# Pointer-line scan, captured-move JSON, and the awake uptime clock.
# Compiles in a temp directory under ~/orca/tmp and removes it on the way out.
set -eu
cd "$(dirname "$0")/.."
mkdir -p "$HOME/orca/tmp"
tmp=$(mktemp -d "$HOME/orca/tmp/helper-hot-paths8.XXXXXX")
trap 'rm -rf "$tmp"' EXIT

cat > "$tmp/main.swift" <<'SWIFT'
import Foundation
import Darwin

func bits(_ value: Double) -> UInt64 { value.bitPattern }

func fail(_ message: String) -> Never {
  fputs(message + "\n", stderr)
  preconditionFailure(message)
}

func jsonToken(_ value: Double) -> String {
  guard let data = try? JSONSerialization.data(withJSONObject: [value]),
        let text = String(data: data.dropFirst().dropLast(), encoding: .utf8), !text.isEmpty else {
    fail("number token")
  }
  return text
}

func oldInject(_ line: String) -> (dx: Double, dy: Double) {
  guard let data = line.data(using: .utf8),
        let msg = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
        msg["cmd"] as? String == "inject",
        let ev = msg["ev"] as? [String: Any],
        ev["t"] as? String == "k.mm" else { fail("old inject \(line)") }
  return ((ev["dx"] as? NSNumber)?.doubleValue ?? 0, (ev["dy"] as? NSNumber)?.doubleValue ?? 0)
}

func oldInput(_ line: String) -> (x: Double, y: Double, minX: Double, minY: Double, width: Double, height: Double) {
  guard let data = line.data(using: .utf8),
        let msg = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
        msg["cmd"] as? String == "input",
        let ev = msg["ev"] as? [String: Any],
        ev["t"] as? String == "in.mm",
        let bounds = msg["bounds"] as? [String: Any],
        let minX = (bounds["x"] as? NSNumber)?.doubleValue,
        let minY = (bounds["y"] as? NSNumber)?.doubleValue,
        let width = (bounds["width"] as? NSNumber)?.doubleValue,
        let height = (bounds["height"] as? NSNumber)?.doubleValue else { fail("old input \(line)") }
  return ((ev["x"] as? NSNumber)?.doubleValue ?? 0, (ev["y"] as? NSNumber)?.doubleValue ?? 0,
          minX, minY, width, height)
}

func sameDelta(_ old: Double, _ got: Double) -> Bool {
  if bits(old) != bits(got) { return false }
  // Int64(_:) traps past the range moveRel can post. Inside it, the posted delta is the rounded value.
  let limit = Double(Int64.max)
  let rounded = old.rounded()
  if rounded >= -limit && rounded < limit && Int64(rounded) != Int64(got.rounded()) { return false }
  return true
}

func checkInject(_ line: String) {
  guard let got = helperInjectMove(line) else { fail("rejected \(line)") }
  let old = oldInject(line)
  if !sameDelta(old.dx, got.dx) || !sameDelta(old.dy, got.dy) { fail("inject bits \(line)") }
}

func checkInput(_ line: String) {
  guard let got = helperInputMove(line) else { fail("rejected \(line)") }
  let old = oldInput(line)
  let same = bits(old.x) == bits(got.x) && bits(old.y) == bits(got.y) &&
    bits(old.minX) == bits(got.minX) && bits(old.minY) == bits(got.minY) &&
    bits(old.width) == bits(got.width) && bits(old.height) == bits(got.height)
  if !same { fail("input bits \(line)") }
}

func injectLine(_ dx: Double, _ dy: Double) -> String {
  "{\"ev\":{\"t\":\"k.mm\",\"dx\":\(jsonToken(dx)),\"dy\":\(jsonToken(dy))},\"cmd\":\"inject\"}"
}

func inputLine(_ x: Double, _ y: Double, _ minX: Double, _ minY: Double, _ width: Double, _ height: Double) -> String {
  "{\"ev\":{\"t\":\"in.mm\",\"x\":\(jsonToken(x)),\"y\":\(jsonToken(y))},\"bounds\":{\"x\":\(jsonToken(minX)),\"y\":\(jsonToken(minY)),\"width\":\(jsonToken(width)),\"height\":\(jsonToken(height))},\"cmd\":\"input\"}"
}

// The lines mac/helper.js sendMove and JSON.stringify actually write.
let jsInject = [
  "{\"ev\":{\"t\":\"k.mm\",\"dx\":1,\"dy\":2},\"cmd\":\"inject\"}",
  "{\"ev\":{\"t\":\"k.mm\",\"dx\":-0.5,\"dy\":3.25},\"cmd\":\"inject\"}",
  "{\"ev\":{\"t\":\"k.mm\",\"dx\":1e-7,\"dy\":-1e+21},\"cmd\":\"inject\"}",
  "{\"ev\":{\"t\":\"k.mm\",\"dx\":0.30000000000000004,\"dy\":0},\"cmd\":\"inject\"}",
  "{\"ev\":{\"t\":\"k.mm\",\"dx\":0,\"dy\":0},\"cmd\":\"inject\"}",
  "{\"ev\":{\"t\":\"k.mm\",\"dx\":-0.00006439608301424569,\"dy\":0.00007191070010195935},\"cmd\":\"inject\"}",
  "{\"ev\":{\"t\":\"k.mm\",\"dx\":-0,\"dy\":-0},\"cmd\":\"inject\"}",
]
for line in jsInject { checkInject(line) }

var state: UInt64 = 0x9E3779B97F4A7C15
func nextUnit() -> Double {
  state = state &* 6364136223846793005 &+ 1
  return Double(state >> 11) / Double(UInt64(1) << 53)
}
for i in 0..<240 {
  let mag = Double((i % 41) - 20)
  let dx = (i % 2 == 0 ? 1.0 : -1.0) * (0.05 + nextUnit()) * pow(10, mag)
  let dy = (i % 3 == 0 ? -1.0 : 1.0) * (0.05 + nextUnit()) * pow(10, Double((i % 17) - 8))
  if dx.isFinite && dy.isFinite { checkInject(injectLine(dx, dy)) }
  checkInject(injectLine(Double(i - 120), Double(i) / 7))
}

let jsInput = [
  "{\"ev\":{\"t\":\"in.mm\",\"x\":0,\"y\":0},\"bounds\":{\"x\":-800,\"y\":-200,\"width\":800,\"height\":600},\"cmd\":\"input\"}",
  "{\"ev\":{\"t\":\"in.mm\",\"x\":0.30000000000000004,\"y\":1e-7},\"bounds\":{\"x\":-1e-7,\"y\":0,\"width\":1920,\"height\":1080},\"cmd\":\"input\"}",
  "{\"ev\":{\"t\":\"in.mm\",\"x\":1,\"y\":1},\"bounds\":{\"x\":0,\"y\":0,\"width\":1,\"height\":1},\"cmd\":\"input\"}",
  "{\"ev\":{\"t\":\"in.mm\",\"x\":0.5,\"y\":0.25},\"bounds\":{\"x\":-1440.5,\"y\":0.25,\"width\":1440.5,\"height\":900.25},\"cmd\":\"input\"}",
]
for line in jsInput { checkInput(line) }
for i in 0..<80 {
  checkInput(inputLine(nextUnit(), nextUnit(), Double((i % 5) * 400 - 800), Double((i % 3) * 200 - 200),
                       Double(800 + i), Double(600 + (i % 17))))
}

let rejects = [
  "{\"ev\":{\"t\":\"k.mm\",\"dx\":1,\"dy\":2},\"cmd\":\"inject\",\"id\":1}",
  "{\"cmd\":\"inject\",\"ev\":{\"t\":\"k.mm\",\"dx\":1,\"dy\":2}}",
  "{\"ev\":{\"t\":\"k.md\",\"b\":0},\"cmd\":\"inject\"}",
  "{\"ev\":{\"t\":\"k.mm\",\"dx\":1,\"dy\":2},\"cmd\":\"inject\"} ",
  "{\"ev\":{\"t\":\"k.mm\",\"dx\":01,\"dy\":2},\"cmd\":\"inject\"}",
  "{\"ev\":{\"t\":\"k.mm\",\"dx\":+1,\"dy\":2},\"cmd\":\"inject\"}",
  "{\"ev\":{\"t\":\"k.mm\",\"dx\":1.,\"dy\":2},\"cmd\":\"inject\"}",
  "{\"ev\":{\"t\":\"k.mm\",\"dx\":1,\"dy\":2} ,\"cmd\":\"inject\"}",
  " {\"ev\":{\"t\":\"k.mm\",\"dx\":1,\"dy\":2},\"cmd\":\"inject\"}",
  "{\"ev\":{\"t\":\"k.mm\",\"dx\":\(String(repeating: "1", count: 64)),\"dy\":1},\"cmd\":\"inject\"}",
  "{\"ev\":{\"t\":\"in.mm\",\"x\":0.5,\"y\":0.25,\"pen\":{}},\"bounds\":{\"x\":0,\"y\":0,\"width\":1920,\"height\":1080},\"cmd\":\"input\"}",
  "{\"ev\":{\"t\":\"in.mm\",\"x\":0.5,\"y\":0.25},\"bounds\":{\"x\":0,\"y\":0,\"width\":1920,\"height\":1080},\"cmd\":\"input\",\"id\":1}",
  "{\"ev\":{\"t\":\"in.mm\",\"x\":0.5,\"y\":0.25},\"bounds\":{\"x\":0,\"y\":0,\"width\":1920,\"height\":1080},\"meshScreen\":1,\"cmd\":\"input\"}",
  "{\"ev\":{\"t\":\"in.mm\",\"x\":0.5,\"y\":0.25},\"bounds\":{\"x\":0,\"y\":0,\"width\":1920,\"height\":1080},\"virtualDisplay\":{},\"cmd\":\"input\"}",
  "{\"ev\":{\"t\":\"in.md\",\"x\":0.5,\"y\":0.25},\"bounds\":{\"x\":0,\"y\":0,\"width\":1920,\"height\":1080},\"cmd\":\"input\"}",
  "{\"cmd\":\"input\",\"ev\":{\"t\":\"in.mm\",\"x\":0.5,\"y\":0.25},\"bounds\":{\"x\":0,\"y\":0,\"width\":1920,\"height\":1080}}",
  "",
]
for line in rejects {
  if helperInjectMove(line) != nil && line.contains("\"k.mm\"") { fail("inject accepted \(line)") }
  if helperInputMove(line) != nil && line.contains("\"in.mm\"") { fail("input accepted \(line)") }
  if helperInjectMove(line) != nil || (line.contains("\"in.mm\"") && helperInputMove(line) != nil) {
    fail("accepted \(line)")
  }
}

struct Emitted: Equatable {
  var dx: UInt64
  var dy: UInt64
  var t: String
  var event: String
  var evCount: Int
  var topCount: Int
}

func parseEmitted(_ data: Data) -> Emitted? {
  guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
        let event = obj["event"] as? String,
        let ev = obj["ev"] as? [String: Any],
        let t = ev["t"] as? String,
        let dx = (ev["dx"] as? NSNumber)?.doubleValue,
        let dy = (ev["dy"] as? NSNumber)?.doubleValue else { return nil }
  return Emitted(dx: bits(dx), dy: bits(dy), t: t, event: event, evCount: ev.count, topCount: obj.count)
}

let samples: [Double] = [0, -0.0, 1, -1, 0.5, -0.5, 3.25, 1e-7, -1e21, 0.1 + 0.2,
                         Double.leastNonzeroMagnitude, -Double.leastNonzeroMagnitude,
                         Double.greatestFiniteMagnitude, -.pi, 1920, -1440, 0.30000000000000004]
for dx in samples {
  for dy in [0.0, -0.0, 1.0, -2.0, dx] {
    guard let old = try? JSONSerialization.data(withJSONObject: ["event": "ev", "ev": ["t": "k.mm", "dx": dx, "dy": dy]]),
          let newer = helperPointerMoveJSON(dx: dx, dy: dy),
          let a = parseEmitted(old), let b = parseEmitted(newer), a == b else {
      fail("emit \(dx) \(dy)")
    }
  }
}
if helperPointerMoveJSON(dx: .infinity, dy: 1) != nil || helperPointerMoveJSON(dx: 1, dy: .nan) != nil {
  fail("non-finite encode")
}

var drift = 0.0
for _ in 0..<32 {
  let before = ProcessInfo.processInfo.systemUptime
  let mid = helperUptime()
  let after = ProcessInfo.processInfo.systemUptime
  drift = max(drift, before - mid, mid - after)
}
if drift > 0.001 { fail("uptime drift \(drift)") }

print("helper hot paths 8: ok")
SWIFT

swiftc -O -warnings-as-errors -swift-version 5 \
  Sources/macshare-helper/HelperFastPath.swift "$tmp/main.swift" -o "$tmp/test"
"$tmp/test"

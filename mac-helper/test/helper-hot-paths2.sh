#!/bin/sh
# TwinDesk — GPL-3.0, see LICENSE.
# Run directly. Compile the Swift dispatch paths against recording sinks, without posting input
# or linking a radio/network runtime. The C header supplies the real lane callback ABI.
set -eu
cd "$(dirname "$0")/.."
mkdir -p .build
tmp=$(mktemp -d .build/helper-hot-paths2.XXXXXX)
trap 'rm -rf "$tmp"' EXIT
{
cat <<'SWIFT'
import Cocoa

var messages = [[String: Any]]()
func emit(_ message: [String: Any]) { messages.append(message) }
func log(_ text: String) {}

final class Capture {
  static let shared = Capture()
  var pin: CGPoint?
  func injectedPointer(at p: CGPoint) { pin = p }
}

final class Injector {
  var remoteOverview = false
  var heldButtons = Set<Int>()
  var clickCount = [Int: Int64]()
  var pen: Injector { self }
  var current: [String: Any]?
  func arrive(_ value: [String: Any]) -> Bool { value["out"] as? Bool != true }
  var tapRelease: Injector { self }
  func injected(_ ev: [String: Any], posted: Bool) { precondition(posted) }
  var moves = [CGPoint]()
  var posted: CGPoint?
  func mouse(_ type: CGEventType, at p: CGPoint, button: Int, clickState: Int64? = nil) {
    precondition(p == Capture.shared.pin)
    posted = p
  }
  func button(_ b: Int, down: Bool, at p: CGPoint) -> Bool {
    precondition(p == Capture.shared.pin)
    posted = p
    return true
  }
  func scroll(dx: Double, dy: Double, lines: Bool, at p: CGPoint?) { posted = p }
  func key(_ code: String, down: Bool, mods: Int?) {}
  func type(_ text: String) {}
  func moveRel(_ x: Double, _ y: Double) { moves.append(CGPoint(x: x, y: y)) }
SWIFT
sed -n '/^  static func clampedPoint(/,/^  }/p; /^  static func point(/,/^  }/p; /^  func input(/,/^  }/p' Sources/macshare-helper/Inject.swift
echo '}'
echo 'let injector = Injector()'
sed -n '/^private let pendLock = /,/^#endif/{ /^#endif/!p; }' Sources/macshare-helper/Lane.swift
cat <<'SWIFT'

let bounds = CGRect(x: -1440, y: 80, width: 1440, height: 900)
for kind in ["in.mm", "in.md", "in.mu", "in.wh"] {
  for (x, y, expected) in [(-1.0, 2.0, CGPoint(x: -1440, y: 979)),
                           (0.5, 0.25, CGPoint(x: -720, y: 305)),
                           (1.0, 0.0, CGPoint(x: -1, y: 80))] {
    Capture.shared.pin = nil
    injector.posted = nil
    injector.input(["t": kind, "x": x, "y": y], bounds: bounds)
    precondition(injector.posted == expected)
    precondition(Capture.shared.pin == (kind == "in.wh" ? nil : expected))
  }
}
injector.input(["t": "in.wh", "x": 1], bounds: bounds)
precondition(injector.posted == nil)
// Pen proximity ended. Update the pin first, without delivering a mouse event.
injector.input(["t": "in.mm", "pen": ["out": true]], bounds: bounds)
precondition(Capture.shared.pin == bounds.origin && injector.posted == nil)

// Queue both moves before the main drain. Only non-move messages carry a lane tag.
let lane = UnsafeMutableRawPointer(bitPattern: 37)
laneCallback(nil, Int32(TD_MOVE), -2.5, 3, nil, 0)
laneCallback(lane, Int32(TD_MOVE), 1, -4, nil, 0)
laneCallback(nil, Int32(TD_UP), 8, 0, nil, 0)
laneCallback(lane, Int32(TD_DOWN), 0, 0, nil, 0)
laneCallback(lane, Int32(TD_EVENT), 0, 0, nil, 0)
Array(#"{"es":5}"#.utf8).withUnsafeBufferPointer {
  laneCallback(lane, Int32(TD_EVENT), 0, 0, $0.baseAddress, $0.count)
}
DispatchQueue.main.async {
  precondition(injector.moves == [CGPoint(x: -1.5, y: -1)])
  let expected: [[String: Any]] = [
    ["event": "lane", "up": true, "rtt": 8.0],
    ["event": "lane", "up": false, "lane": 37],
    ["event": "laneEv", "msg": ["es": 5], "lane": 37],
  ]
  precondition(messages as NSArray == expected as NSArray)
  print("helper pointer and lane dispatch: ok")
  exit(0)
}
dispatchMain()
SWIFT
} > "$tmp/main.swift"
swiftc -O -swift-version 5 -import-objc-header ../native/tdfast/tdfast.h "$tmp/main.swift" -o "$tmp/test"
"$tmp/test"

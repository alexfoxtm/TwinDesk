#!/bin/sh
# TwinDesk — GPL-3.0, see LICENSE.
# Probe portal geometry and edge resistance without an event tap or a real display.
set -eu
cd "$(dirname "$0")/.."
mkdir -p .build
tmp=$(mktemp -d .build/helper-hot-paths3.XXXXXX)
trap 'rm -rf "$tmp"' EXIT
{
cat <<'SWIFT'
import Foundation

let display = CGRect(x: -1440, y: 0, width: 1440, height: 900)
let neighbor = CGRect(x: 0, y: 0, width: 1280, height: 720)
var reads = 0
func screens() -> [CGRect] {
  reads += 1
  return [display, neighbor]
}
func hit(_ x: CGFloat, _ y: CGFloat) -> PortalEdgeHit? {
  portalSharedEdgeHit(from: CGPoint(x: -8, y: y), to: CGPoint(x: x, y: y),
                      display: display, side: "right", range: 0.25...0.75, displays: screens())
}
precondition(hit(-1, 450) == nil && hit(5, 675) == nil && hit(.infinity, 450) == nil)
precondition(reads == 0)
let crossing = hit(5, 450)
precondition(crossing?.offset == 0.5 && crossing?.pin == CGPoint(x: -2, y: 450) && reads == 1)

var clocks = 0
func now() -> Double { clocks += 1; return 10 }
enum Screens {
  static func isOuterEdge(_ p: CGPoint, side: String) -> Bool { preconditionFailure("unexpected display read") }
  static func offset(_ p: CGPoint, side: String) -> Double { 0.5 }
}
SWIFT
sed -n '/^struct Zone {/,/^}/p' Sources/macshare-helper/Capture.swift
cat <<'SWIFT'
struct Fixture {
  let lastCross = 0.0, cooldown = 0.25, guardWindow = 0.5, dwell = 0.0
  let arrival: PortalArrivalGuard? = nil
SWIFT
sed -n '/^  private func push(/,/^  }/p' Sources/macshare-helper/Capture.swift
cat <<'SWIFT'
  func run() {
    var state = (push: 0.0, at: 0.0, since: 0.0)
    func move(_ dx: Double, _ edge: Bool?) -> Double? {
      push(&state, .zero, dx, 0, "right", 10, nil, edgeOverride: edge, fastReturn: true)
    }
    precondition(move(6, true) == nil && state.push == 6)
    precondition(move(5, false) == nil && state.push == 0 && clocks == 1)
    precondition(move(6, true) == nil && state.push == 6)
    precondition(move(-1, nil) == nil && state.push == 0 && clocks == 2)
    precondition(move(6, true) == nil && move(4, true) == 0.5 && state.push == 0)
  }
}
Fixture().run()
print("helper portal geometry and interrupted pushes: ok")
SWIFT
} > "$tmp/main.swift"
swiftc -O -swift-version 5 Sources/macshare-helper/PortalEdge.swift "$tmp/main.swift" -o "$tmp/test"
"$tmp/test"

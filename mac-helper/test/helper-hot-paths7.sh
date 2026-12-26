#!/bin/sh
# TwinDesk — GPL-3.0, see LICENSE.
# Pointer-sample display cache, return-portal modifier mask, and shake uptime.
# No WindowServer writes: geometry uses an explicit display list, and the live
# cache is only read and invalidated.
set -eu
cd "$(dirname "$0")/.."
mkdir -p .build
tmp=$(mktemp -d .build/helper-hot-paths7.XXXXXX)
trap 'rm -rf "$tmp"' EXIT

cat > "$tmp/main.swift" <<'SWIFT'
import CoreGraphics
import Foundation

enum InputSources { static func selectableCount() -> Int { 1 } }
func emit(_ obj: [String: Any]) {}

// The previous shake detector: Double seconds from the same nanosecond clock.
final class ShakeOracle {
  private let STROKE: Double, REVERSALS: Int, WINDOW: Double, GAP: Double, COOLDOWN = 1.0
  private var dir = 0, run = 0.0, last = 0.0, quiet = 0.0
  private var turns: [Double], nTurns = 0, head = 0
  init(stroke: Double, reversals: Int, window: Double, gap: Double) {
    STROKE = stroke; REVERSALS = reversals; WINDOW = window; GAP = gap
    turns = [Double](repeating: 0, count: reversals)
  }
  func reset() { dir = 0; run = 0; nTurns = 0 }
  func feed(_ dx: Double, _ dy: Double, now: Double) -> Bool {
    if now < quiet { return false }
    if now - last >= GAP { reset() }
    last = now
    if abs(dx) < 1 || abs(dy) > abs(dx) * 2 { return false }
    let d = dx > 0 ? 1 : -1
    if d == dir { run += abs(dx); return false }
    if dir != 0 && run >= STROKE {
      turns[head] = now
      head = (head + 1) % REVERSALS
      nTurns = min(nTurns + 1, REVERSALS)
    } else if dir != 0 { nTurns = 0 }
    dir = d
    run = abs(dx)
    if nTurns == REVERSALS && now - turns[head] <= WINDOW {
      reset()
      quiet = now + COOLDOWN
      return true
    }
    return false
  }
}

func ns(_ seconds: Double) -> UInt64 { UInt64((seconds * 1_000_000_000).rounded()) }

func checkShake(stroke: Double, reversals: Int, window: Double, gap: Double,
                events: [(Double, Double, UInt64)]) -> [Bool] {
  let live = ShakeDetector(stroke: stroke, reversals: reversals, window: window, gap: gap)
  let old = ShakeOracle(stroke: stroke, reversals: reversals, window: window, gap: gap)
  var got: [Bool] = []
  for (dx, dy, now) in events {
    let a = live.feed(dx, dy, nowNs: now)
    let b = old.feed(dx, dy, now: Double(now) / 1e9)
    precondition(a == b, "shake diverged at \(now) dx \(dx) dy \(dy): \(a) vs \(b)")
    got.append(a)
  }
  return got
}

let homeShake: [(Double, Double, UInt64)] = [
  (100, 0, ns(1.00)),
  (-100, 0, ns(1.05)),
  (100, 0, ns(1.10)),
  (-100, 0, ns(1.15)),
  (100, 0, ns(1.20)),
  (-100, 0, ns(1.30)),
  (100, 0, ns(2.20)),
]
let home = checkShake(stroke: 80, reversals: 4, window: 0.8, gap: 0.2, events: homeShake)
precondition(home == [false, false, false, false, true, false, false], "home shake fires once, then waits out the cooldown")

let shelf = checkShake(stroke: 120, reversals: 4, window: 0.75, gap: 0.18, events: [
  (130, 1, ns(3)), (-130, -1, ns(3.05)), (130, 0, ns(3.10)), (-130, 0, ns(3.15)), (130, 0, ns(3.20)),
  (130, 0, ns(3.20 + 0.18)),
])
precondition(shelf[4], "shelf stroke reaches a shake")
precondition(!shelf[5], "a gap at the shelf limit starts over instead of extending the shake")

// Gap, window and cooldown boundaries, including a backwards tick. Later samples show a reset.
func boundary(_ label: String, _ events: [(Double, Double, UInt64)]) {
  _ = checkShake(stroke: 80, reversals: 4, window: 0.8, gap: 0.2, events: events)
}

let base = ns(10)
for delta in -2...2 {
  let second = delta < 0 ? base + ns(0.05) - UInt64(-delta) : base + ns(0.05) + UInt64(delta)
  var events: [(Double, Double, UInt64)] = [(100, 0, base), (100, 0, second)]
  var t = second
  for i in 0..<8 {
    t += ns(0.01)
    events.append((i % 2 == 0 ? -100.0 : 100.0, 0, t))
  }
  boundary("gap \(delta)", events)
}
var turns: [(Double, Double, UInt64)] = []
var t = ns(20)
for i in 0..<5 {
  turns.append((i % 2 == 0 ? 100.0 : -100.0, 0, t))
  t += ns(0.20)
}
for delta in -2...2 {
  var events = turns
  let at = delta < 0 ? t - UInt64(-delta) : t + UInt64(delta)
  events.append((-100, 0, at))
  boundary("window \(delta)", events)
}
let shaken = checkShake(stroke: 80, reversals: 4, window: 0.8, gap: 0.2, events: homeShake)
precondition(shaken[4])
let coolAt = ns(1.20)
for delta in -1...1 {
  let at = delta < 0 ? coolAt + ns(1) - UInt64(-delta) : coolAt + ns(1) + UInt64(delta)
  var events = homeShake
  events.append((100, 0.1, at))
  var u = at
  for i in 0..<8 {
    u += ns(0.02)
    events.append((i % 2 == 0 ? -90.0 : 90.0, 0, u))
  }
  boundary("cooldown \(delta)", events)
}
_ = checkShake(stroke: 80, reversals: 4, window: 0.8, gap: 0.2, events: [
  (0.4, 0, ns(4)),
  (10, 40, ns(4.01)),
  (20, 0, ns(4.02)),
  (-10, 0, ns(4.03)),
  (10, 0, ns(4.50)),
])
// A backwards sample still agrees with the Double clock.
_ = checkShake(stroke: 80, reversals: 4, window: 0.8, gap: 0.2, events: [
  (100, 0, ns(8)), (-100, 0, ns(8.05)), (100, 0, ns(8.04)),
])

func expectFlags(_ down: Set<UInt16>) -> CGEventFlags {
  var flags: CGEventFlags = []
  if !down.isDisjoint(with: [0x37, 0x36]) { flags.insert(.maskCommand) }
  if !down.isDisjoint(with: [0x3B, 0x3E]) { flags.insert(.maskControl) }
  if !down.isDisjoint(with: [0x3A, 0x3D]) { flags.insert(.maskAlternate) }
  if !down.isDisjoint(with: [0x38, 0x3C]) { flags.insert(.maskShift) }
  return flags
}

let names = ["", "Command", "Control", "Alt", "Shift", "Meta", "command"]
let chords: [[String]] = names.map { [$0] } + [
  ["Command", "Shift"], ["Control", "Alt"], ["Command", "Control", "Alt", "Shift"],
  ["Command", ""], ["", "Shift"], ["Command", "Meta"], [],
]
let probeKeys: [UInt16?] = [nil, 0x28, 0x37, 0x00]
let vks: [UInt16] = [0x37, 0x36, 0x3B, 0x3E, 0x3A, 0x3D, 0x38, 0x3C, 0x28]
for bits in 0..<(1 << vks.count) {
  var state = PhysicalKeyState()
  var down = Set<UInt16>()
  for i in vks.indices where bits & (1 << i) != 0 {
    state.recordKey(vks[i], down: true)
    down.insert(vks[i])
  }
  precondition(state.modifierFlags == expectFlags(down))
  for mods in chords {
    for key in probeKeys {
      let want = portalReturnAllowed(modifiers: mods, key: key, flags: expectFlags(down), down: down)
      precondition(state.satisfies(modifiers: mods, key: key) == want,
                   "chord \(mods) key \(String(describing: key)) bits \(bits)")
    }
  }
  if bits & 1 != 0 {
    state.recordKey(vks[0], down: false)
    down.remove(vks[0])
    precondition(state.modifierFlags == expectFlags(down))
    precondition(state.satisfies(modifiers: ["Command"], key: nil) ==
                 portalReturnAllowed(modifiers: ["Command"], key: nil, flags: expectFlags(down), down: down))
  }
}

var flags = PhysicalKeyState()
flags.recordFlags(keyCode: 0x37, flags: .maskCommand)
precondition(flags.satisfies(modifiers: ["Command"], key: nil) && flags.modifierFlags.contains(.maskCommand))
flags.recordFlags(keyCode: 0x37, flags: [])
precondition(!flags.satisfies(modifiers: ["Command"], key: nil) && !flags.modifierFlags.contains(.maskCommand))
var right = CGEventFlags.maskCommand
right.insert(CGEventFlags(rawValue: 0x10))
flags.recordFlags(keyCode: 0x36, flags: right)
precondition(flags.satisfies(modifiers: ["Command"], key: 0x28) == false)
precondition(flags.satisfies(modifiers: ["Command"], key: nil))
flags.recordKey(0x28, down: true)
flags.recordFlags(keyCode: 0x28, flags: right)
precondition(flags.satisfies(modifiers: ["Command"], key: 0x28))
flags.recordFlags(keyCode: 0x38, flags: .maskShift)
precondition(flags.satisfies(modifiers: ["Shift"], key: nil))
precondition(!flags.satisfies(modifiers: ["Command"], key: nil), "shift flags drop command when its bit is absent")
flags.sync(trackedKeys: [0x3B, 0x28, 0x38], isKeyDown: { $0 == 0x3B || $0 == 0x28 }, flags: .maskShift)
precondition(flags.satisfies(modifiers: ["Control"], key: 0x28))
precondition(flags.satisfies(modifiers: ["Shift"], key: nil), "sync keeps a flagged modifier the key bitmap missed")
precondition(!flags.satisfies(modifiers: ["Alt"], key: nil))
precondition(flags.firstHeld([
  (id: "alt", modifiers: ["Alt"], key: nil),
  (id: "ctrl", modifiers: ["Control"], key: 0x28),
]) == "ctrl")
let access = portalChordAccess(modifiers: ["Control"], key: 0x28, remoteChordCheck: true,
                               physical: flags, legacyFlags: [], legacyDown: [])
precondition(access == .allowed)
let denied = portalChordAccess(modifiers: ["Command"], key: nil, remoteChordCheck: false,
                               physical: flags, legacyFlags: [], legacyDown: [])
precondition(denied == .denied)

var count: UInt32 = 0
let listed = CGGetActiveDisplayList(0, nil, &count)
let generation = Screens.generation
if listed == .success, count > 0 {
  var ids = [CGDirectDisplayID](repeating: 0, count: Int(count))
  precondition(CGGetActiveDisplayList(count, &ids, &count) == .success)
  let displays = Screens.displays()
  let active = Screens.activeDisplays()
  precondition(displays.count <= active.count && !active.isEmpty)
  precondition(!ids.prefix(Int(count)).contains(.max))
  precondition(Screens.bounds(of: .max) == nil && !Screens.isActive(.max))
  for id in ids.prefix(Int(count)) {
    precondition(Screens.bounds(of: id) == CGDisplayBounds(id))
    precondition(Screens.isActive(id))
  }
  for _ in 0..<32 {
    precondition(Screens.displays() == displays)
    precondition(Screens.activeDisplays() == active)
    precondition(Screens.generation == generation)
    if let p = displays.first {
      let edge = Screens.isOuterEdge(CGPoint(x: p.minX, y: p.midY), side: "left")
      precondition(edge == Screens.isOuterEdge(CGPoint(x: p.minX, y: p.midY), side: "left"))
    }
  }
} else {
  precondition(Screens.displays().isEmpty && Screens.bounds(of: 1) == nil)
}
Screens.invalidate()
precondition(Screens.generation == generation &+ 1)
if listed == .success, count > 0 {
  var ids = [CGDirectDisplayID](repeating: 0, count: Int(count))
  precondition(CGGetActiveDisplayList(count, &ids, &count) == .success)
  for id in ids.prefix(Int(count)) {
    precondition(Screens.bounds(of: id) == CGDisplayBounds(id))
  }
}

let desk = CGRect(x: 0, y: 0, width: 200, height: 100)
let stop = PortalReturnStop(display: desk, side: "right", range: 0...1)
let from = CGPoint(x: 180, y: 40), to = CGPoint(x: 260, y: 40)
precondition(Screens.walk(from: from, to: to, stops: [], portalStops: [stop], displays: [desk]) == CGPoint(x: 199, y: 40))
precondition(Screens.walk(from: from, to: to, stops: [], displays: [desk]) == CGPoint(x: 199, y: 40))
precondition(Screens.walk(from: from, to: CGPoint(x: 150, y: 40), stops: ["right"], displays: [desk]) == CGPoint(x: 150, y: 40))
Shake.feed(1, 0)
print("helper display cache, return modifiers and shake uptime: ok")
SWIFT

swiftc -O -swift-version 5 -warnings-as-errors \
  Sources/macshare-helper/Shake.swift \
  Sources/macshare-helper/Screens.swift \
  Sources/macshare-helper/PortalEdge.swift \
  Sources/macshare-helper/CrossingModifier.swift \
  Sources/macshare-helper/PortalReturnChord.swift \
  Sources/macshare-helper/KeyCodes.swift \
  Sources/macshare-helper/InputSourceShortcut.swift \
  "$tmp/main.swift" \
  -o "$tmp/hot" \
  -framework AppKit -framework CoreGraphics -framework Carbon -framework IOKit
"$tmp/hot"

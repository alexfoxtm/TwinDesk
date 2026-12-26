// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Shake to bring the pointer home: while capturing, a quick left-right shake of this Mac's mouse or
// trackpad emits {"event":"shake"} and Node takes the input back here (kvm.js, kvm.shakeHome).
// Fed after the move has gone (lane or stdout), so it adds nothing in front of it: a few compares,
// no allocation. Same rules in windows-helper Shake.cs and linux-helper shake.c:
// a stroke is STROKE pt one way before it turns; REVERSALS turns within WINDOW s is a shake; a
// pause of GAP s or a short wiggle starts over; after one, COOLDOWN s of the rest doesn't count.
import Foundation

/// One detector's state; Shake.home (while capturing) and ShelfShake's (a file drag here) each own one.
/// The shelf's is firmer (ShelfShake): a file dragged about mustn't open it by chance.
final class ShakeDetector {
  private let STROKE: Double, REVERSALS: Int
  private let windowNs: UInt64, gapNs: UInt64, cooldownNs: UInt64
  private var dir = 0, run = 0.0, last: UInt64 = 0, quiet: UInt64 = 0
  private var turns: [UInt64], nTurns = 0, head = 0

  init(stroke: Double = 80, reversals: Int = 4, window: Double = 0.8, gap: Double = 0.2) {
    STROKE = stroke; REVERSALS = reversals
    windowNs = Self.nanoseconds(window)
    gapNs = Self.nanoseconds(gap)
    cooldownNs = Self.nanoseconds(1.0)
    turns = [UInt64](repeating: 0, count: reversals)
  }

  // CLOCK_UPTIME_RAW is the awake clock behind ProcessInfo.systemUptime, without the singleton hop.
  private static func nanoseconds(_ seconds: Double) -> UInt64 {
    guard seconds.isFinite, seconds > 0 else { return 0 }
    let scaled = seconds * 1_000_000_000
    guard scaled < Double(UInt64.max) else { return UInt64.max }
    return UInt64(scaled.rounded())
  }

  func reset() {
    dir = 0
    run = 0
    nTurns = 0
  }

  /// True once per shake.
  func feed(_ dx: Double, _ dy: Double) -> Bool {
    feed(dx, dy, nowNs: clock_gettime_nsec_np(CLOCK_UPTIME_RAW))
  }

  func feed(_ dx: Double, _ dy: Double, nowNs now: UInt64) -> Bool {
    if now < quiet { return false }
    if now >= last && now - last >= gapNs { reset() }
    last = now
    if abs(dx) < 1 || abs(dy) > abs(dx) * 2 { return false } // mostly up or down: not a shake
    let d = dx > 0 ? 1 : -1
    if d == dir {
      run += abs(dx)
      return false
    }
    if dir != 0 && run >= STROKE {
      turns[head] = now // a ring of the last REVERSALS turns
      head = (head + 1) % REVERSALS
      nTurns = min(nTurns + 1, REVERSALS)
    } else if dir != 0 { nTurns = 0 }
    dir = d
    run = abs(dx)
    // full ring: turns[head] is the oldest of the last REVERSALS
    if nTurns == REVERSALS {
      let oldest = turns[head]
      if now < oldest || now - oldest <= windowNs {
        reset()
        quiet = now > UInt64.max - cooldownNs ? UInt64.max : now + cooldownNs
        return true
      }
    }
    return false
  }
}

enum Shake {
  private static let home = ShakeDetector()
  static func feed(_ dx: Double, _ dy: Double) {
    if home.feed(dx, dy) { emit(["event": "shake"]) }
  }
}

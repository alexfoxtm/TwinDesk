// TwinDesk — GPL-3.0, see LICENSE.
// Slot 0's in-place reshape: a stand-in display keeps its id and its windows when the new size is
// applied in place, and falls back to making the display again (windows to the main display) when
// macOS refuses the apply. No CGVirtualDisplay, no window server.
// Run: swiftc -o /tmp/virtual-display-reshape Sources/macshare-helper/VirtualDisplayReshape.swift test/virtual-display-reshape.swift && /tmp/virtual-display-reshape
import Foundation

final class StandInDisplay: VirtualDisplayReshapeTarget {
  var id: Int
  var size: ReshapePixels
  var envelope: Int
  var live = true
  var windows: [String]
  var mainDisplayWindows: [String] = []
  var refuseApply = false
  var applies = 0
  var makes = 0
  private var nextId: Int

  init(id: Int, size: ReshapePixels, windows: [String]) {
    self.id = id
    self.size = size
    self.windows = windows
    envelope = VirtualDisplayReshape.envelope(for: size)
    nextId = id + 1
  }

  var reshapeEnvelope: Int? { live ? envelope : nil }

  func applyInPlace(_ next: ReshapePixels) -> Bool {
    applies += 1
    if refuseApply { return false }
    size = next
    return true
  }

  // What macOS does when a display goes away: its windows land on the main display.
  func recreate(_ next: ReshapePixels) {
    makes += 1
    mainDisplayWindows += windows
    windows = []
    id = nextId
    nextId += 1
    size = next
    envelope = VirtualDisplayReshape.envelope(for: next)
    live = true
  }
}

@main
struct VirtualDisplayReshapeTest {
  static func main() {
    var failures = 0
    func check(_ ok: Bool, _ name: String) {
      if ok { return }
      failures += 1
      FileHandle.standardError.write(Data("fail: \(name)\n".utf8))
    }
    var logged: [String] = []
    let log = { (line: String) in logged.append(line) }

    // Every device shape slot 0 takes (shared/slot-shape.js, its pixels at 2x), in both orientations.
    let targets = [
      ReshapePixels(width: 2752, height: 2064), // iPad Pro 13" landscape
      ReshapePixels(width: 1080, height: 2520), // Galaxy Z Fold cover
      ReshapePixels(width: 2184, height: 1968), // Galaxy Z Fold inner
      ReshapePixels(width: 1100, height: 1600), // iPhone Duo closed at the 800 pt floor
      ReshapePixels(width: 2852, height: 2006), // iPhone Duo open
      ReshapePixels(width: 2852, height: 942), // iPhone Duo half folded, one pane
      ReshapePixels(width: 1080, height: 2400), // a phone without a hinge
      ReshapePixels(width: 2880, height: 2880), // the largest slot-shape.js gives: 1440 pt square
      ReshapePixels(width: 4320, height: 1440), // the longest side slot-shape.js gives: 2160 pt
    ]
    let small = VirtualDisplayReshape.envelope(for: ReshapePixels(width: 1080, height: 2520))
    for t in targets {
      for p in [t, ReshapePixels(width: t.height, height: t.width)] {
        check(VirtualDisplayReshape.step(envelope: small, next: p) == .reconfigure,
              "\(p.width)x\(p.height) fits the envelope of the smallest first shape")
      }
    }
    check(VirtualDisplayReshape.envelope(for: ReshapePixels(width: 2, height: 2)) == VirtualDisplayReshape.envelopeFloor,
          "a tiny first size still gets the floor")
    check(VirtualDisplayReshape.envelope(for: ReshapePixels(width: 5120, height: 2880)) == 7680,
          "a larger settings size keeps its 1.5x mode")
    check(VirtualDisplayReshape.envelope(for: ReshapePixels(width: 7680, height: 4320)) == VirtualDisplayReshape.envelopeCeiling,
          "the envelope never passes the ceiling")
    check(VirtualDisplayReshape.envelope(for: ReshapePixels(width: 3001, height: 10)) % 2 == 0, "the envelope is even")

    // Rotate twice quickly: the same display both times, its windows stay.
    let iPad = StandInDisplay(id: 7, size: ReshapePixels(width: 2752, height: 2064), windows: ["Mail", "Notes"])
    check(VirtualDisplayReshape.reshape(iPad, to: ReshapePixels(width: 2064, height: 2752), log: log) == .reshaped, "rotate: in place")
    check(VirtualDisplayReshape.reshape(iPad, to: ReshapePixels(width: 2752, height: 2064), log: log) == .reshaped, "rotate back: in place")
    check(iPad.id == 7 && iPad.windows == ["Mail", "Notes"] && iPad.mainDisplayWindows.isEmpty,
          "the display id and its windows stay")
    check(iPad.makes == 0 && iPad.applies == 2 && logged.isEmpty, "nothing made again, nothing logged")

    // Fold cover to inner: in place.
    let fold = StandInDisplay(id: 3, size: ReshapePixels(width: 1080, height: 2520), windows: ["Safari"])
    check(VirtualDisplayReshape.reshape(fold, to: ReshapePixels(width: 2184, height: 1968), log: log) == .reshaped
          && fold.id == 3 && fold.windows == ["Safari"], "fold open keeps the display and its window")

    // macOS refuses the in-place apply: today's recreate, logged.
    let refused = StandInDisplay(id: 9, size: ReshapePixels(width: 2752, height: 2064), windows: ["Xcode"])
    refused.refuseApply = true
    check(VirtualDisplayReshape.reshape(refused, to: ReshapePixels(width: 2064, height: 2752), log: log) == .fellBack, "a refusal falls back")
    check(refused.id != 9 && refused.makes == 1 && refused.size == ReshapePixels(width: 2064, height: 2752),
          "the fallback makes the display again at the new size")
    check(refused.mainDisplayWindows == ["Xcode"], "the fallback is today's path: windows go to the main display")
    check(logged.count == 1 && logged[0].contains("2064x2752"), "the fallback is logged")

    // A size past the envelope is made again without trying in place.
    let past = StandInDisplay(id: 4, size: ReshapePixels(width: 2752, height: 2064), windows: [])
    check(VirtualDisplayReshape.reshape(past, to: ReshapePixels(width: 8000, height: 1000), log: log) == .recreated
          && past.applies == 0 && past.makes == 1, "past the envelope: made again, no in-place try")

    // A display macOS already removed (disconnect during a reshape) is made, not reconfigured.
    let gone = StandInDisplay(id: 5, size: ReshapePixels(width: 2752, height: 2064), windows: [])
    gone.live = false
    check(VirtualDisplayReshape.reshape(gone, to: ReshapePixels(width: 2064, height: 2752), log: log) == .recreated
          && gone.applies == 0, "no live display: made")
    check(VirtualDisplayReshape.step(envelope: 4320, next: ReshapePixels(width: 0, height: 10)) == .create,
          "a zero side never reconfigures")

    if failures != 0 {
      FileHandle.standardError.write(Data("virtual-display-reshape: \(failures) failed\n".utf8))
      exit(1)
    }
    print("virtual-display-reshape: in place keeps the display and its windows; a refusal falls back.")
  }
}

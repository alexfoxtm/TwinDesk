// TwinDesk — GPL-3.0, see LICENSE.
// Slot 0's in-place reshape: a stand-in display keeps its id and its windows when the new size is
// applied in place and macOS then shows the asked mode. It falls back to making the display again
// (windows to the main display) when macOS refuses the apply, the mode never appears, the display
// configuration fails or macOS shows another mode. The mode switch itself (begin, configure, complete, then
// the readback of the mode macOS shows) runs through VirtualDisplayReshape.switchMode with stand-in calls and a
// clock the test turns. No CGVirtualDisplay, no window server.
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
    return !refuseApply
  }

  /// nil: macOS shows the asked mode. Otherwise what the switch reports.
  var modeResult: ((ReshapeMode) -> ModeSwitch)?
  /// Holds the switch open (the mode not listed yet) until the test finishes it.
  var holdSwitch = false
  var held: ((ModeSwitch) -> Void)?
  var switches = 0

  /// Set: the switch runs VirtualDisplayReshape.switchMode over these stand-in calls and this clock.
  var configuration: StandInConfiguration?
  var clock: TestClock?
  var log: (String) -> Void = { _ in }

  func switchMode(to asked: ReshapeMode, done: @escaping (ModeSwitch) -> Void) {
    switches += 1
    let finish = { [self] (result: ModeSwitch) in
      if case .switched(let mode?) = result { size = mode.pixels }
      done(result)
    }
    if let configuration, let clock {
      return VirtualDisplayReshape.switchMode(configuration, to: asked, still: { [self] in live },
                                              after: clock.after, log: log, then: finish)
    }
    if holdSwitch { held = finish; return }
    finish(modeResult?(asked) ?? .switched(asked))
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

/// Time for VirtualDisplayReshape.switchMode's `after`: nothing runs until the test turns it.
final class TestClock {
  private(set) var now = 0.0
  private var queue: [(at: Double, run: () -> Void)] = []

  func after(_ seconds: Double, _ run: @escaping () -> Void) { queue.append((now + seconds, run)) }

  /// Runs everything due, in time order, until nothing is left.
  func run() {
    while let i = queue.indices.min(by: { queue[$0].at < queue[$1].at }) {
      let next = queue.remove(at: i)
      now = next.at
      next.run()
    }
  }
}

/// CoreGraphics' part of one mode switch: each call's code (0 = success) and the mode macOS shows over time.
final class StandInConfiguration: ModeConfiguration {
  var beginCode: Int32 = 0
  var configureCode: Int32 = 0
  var completeCode: Int32 = 0
  var calls: [String] = []
  let clock: TestClock
  let before: ReshapeMode // what macOS shows until showsAt
  let shown: ReshapeMode // what it shows from showsAt on
  let showsAt: Double? // nil: never

  init(clock: TestClock, before: ReshapeMode, shown: ReshapeMode, showsAt: Double?) {
    self.clock = clock
    self.before = before
    self.shown = shown
    self.showsAt = showsAt
  }

  func begin() -> Int32 { calls.append("begin"); return beginCode }
  func configure() -> Int32 { calls.append("configure"); return configureCode }
  func complete() -> Int32 { calls.append("complete"); return completeCode }
  func cancel() { calls.append("cancel") }
  func current() -> ReshapeMode? {
    if let showsAt, clock.now >= showsAt - 1e-9 { return shown }
    return before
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

    // Runs one reshape to `w`x`h` px at 2x; the outcomes it reported (one, unless the switch is held).
    func reshape(_ d: StandInDisplay, _ w: Int, _ h: Int) -> [ReshapeOutcome] {
      var outcomes: [ReshapeOutcome] = []
      VirtualDisplayReshape.reshape(d, to: ReshapeMode(width: w / 2, height: h / 2, pixelWidth: w, pixelHeight: h),
                                    log: log) { outcomes.append($0) }
      return outcomes
    }

    // Rotate twice quickly: the same display both times, its windows stay.
    let iPad = StandInDisplay(id: 7, size: ReshapePixels(width: 2752, height: 2064), windows: ["Mail", "Notes"])
    check(reshape(iPad, 2064, 2752) == [.reshaped], "rotate: in place")
    check(reshape(iPad, 2752, 2064) == [.reshaped], "rotate back: in place")
    check(iPad.id == 7 && iPad.windows == ["Mail", "Notes"] && iPad.mainDisplayWindows.isEmpty,
          "the display id and its windows stay")
    check(iPad.makes == 0 && iPad.applies == 2 && iPad.switches == 2 && logged.isEmpty, "nothing made again, nothing logged")
    check(iPad.size == ReshapePixels(width: 2752, height: 2064), "the mode macOS shows is the asked one")

    // Fold cover to inner: in place.
    let fold = StandInDisplay(id: 3, size: ReshapePixels(width: 1080, height: 2520), windows: ["Safari"])
    check(reshape(fold, 2184, 1968) == [.reshaped] && fold.id == 3 && fold.windows == ["Safari"],
          "fold open keeps the display and its window")

    // macOS refuses the in-place apply: today's recreate, logged.
    let refused = StandInDisplay(id: 9, size: ReshapePixels(width: 2752, height: 2064), windows: ["Xcode"])
    refused.refuseApply = true
    check(reshape(refused, 2064, 2752) == [.fellBack], "a refusal falls back")
    check(refused.id != 9 && refused.makes == 1 && refused.size == ReshapePixels(width: 2064, height: 2752),
          "the fallback makes the display again at the new size")
    check(refused.switches == 0, "a refused list is not switched to")
    check(refused.mainDisplayWindows == ["Xcode"], "the fallback is today's path: windows go to the main display")
    check(logged.count == 1 && logged[0].contains("2064x2752"), "the fallback is logged")

    // The settings list is taken but the asked mode does not take: never listed (the wait timed out),
    // the display configuration failed, or macOS shows another mode. Each one is made again, logged,
    // and reported as not in place, so the Mac does not keep a size the display does not have.
    let rotated = ReshapeMode(width: 1032, height: 1376, pixelWidth: 2064, pixelHeight: 2752)
    let notTaken: [(String, ModeSwitch, String)] = [
      ("the mode never appears", .notListed, "timed out"),
      ("the display configuration fails", .configFailed(1001), "configuration failed (1001)"),
      ("macOS shows the 1x mode", .switched(ReshapeMode(width: 2064, height: 2752, pixelWidth: 2064, pixelHeight: 2752)), "2064x2752 pt"),
      ("macOS shows the same width, another height", .switched(ReshapeMode(width: 1032, height: 774, pixelWidth: 2064, pixelHeight: 1548)), "1032x774 pt"),
      ("macOS shows the old mode", .switched(ReshapeMode(width: 1376, height: 1032, pixelWidth: 2752, pixelHeight: 2064)), "1376x1032 pt"),
      ("macOS reports no mode", .switched(nil), "no mode"),
    ]
    for (name, result, why) in notTaken {
      logged = []
      let d = StandInDisplay(id: 11, size: ReshapePixels(width: 2752, height: 2064), windows: ["Pages"])
      d.modeResult = { _ in result }
      check(reshape(d, 2064, 2752) == [.fellBack], "\(name): falls back, not reshaped")
      check(d.applies == 1 && d.switches == 1 && d.makes == 1 && d.id != 11, "\(name): made again after the in-place try")
      check(d.size == ReshapePixels(width: 2064, height: 2752), "\(name): made at the asked size")
      check(logged.count == 1 && logged[0].contains("not applied") && logged[0].contains(why), "\(name): logged with why")
    }
    check(VirtualDisplayReshape.verdict(.switched(rotated), asked: rotated) == .applied, "the asked mode is applied")
    check(VirtualDisplayReshape.verdict(.superseded, asked: rotated) == .superseded, "superseded is not a failure")

    // The viewer drops (or a later shape comes) while the switch waits for the mode: the display
    // went away or was taken over, so nothing is made here and one outcome is reported, later.
    logged = []
    let inFlight = StandInDisplay(id: 12, size: ReshapePixels(width: 2752, height: 2064), windows: ["Maps"])
    inFlight.holdSwitch = true
    var late: [ReshapeOutcome] = []
    VirtualDisplayReshape.reshape(inFlight, to: rotated, log: log) { late.append($0) }
    check(late.isEmpty && inFlight.held != nil, "no reply while the mode is not listed yet")
    inFlight.live = false
    inFlight.held?(.superseded)
    check(late == [.superseded] && inFlight.makes == 0 && logged.isEmpty, "a display gone mid-switch: superseded, not made again")

    // A size past the envelope is made again without trying in place.
    let past = StandInDisplay(id: 4, size: ReshapePixels(width: 2752, height: 2064), windows: [])
    check(reshape(past, 8000, 1000) == [.recreated] && past.applies == 0 && past.makes == 1,
          "past the envelope: made again, no in-place try")

    // A display macOS already removed (disconnect during a reshape) is made, not reconfigured.
    let gone = StandInDisplay(id: 5, size: ReshapePixels(width: 2752, height: 2064), windows: [])
    gone.live = false
    check(reshape(gone, 2064, 2752) == [.recreated] && gone.applies == 0, "no live display: made")
    check(VirtualDisplayReshape.step(envelope: 4320, next: ReshapePixels(width: 0, height: 10)) == .create,
          "a zero side never reconfigures")

    // The mode switch's own calls (VirtualDisplayReshape.switchMode), the native adapter's seam. Rotating an iPad
    // pane in place: begin, configure, complete, then the readback of the mode macOS shows.
    let landscape = ReshapeMode(width: 1376, height: 1032, pixelWidth: 2752, pixelHeight: 2064)
    func switched(_ setup: (StandInConfiguration) -> Void = { _ in }, showsAt: Double?,
                  shown: ReshapeMode? = nil) -> (StandInDisplay, StandInConfiguration, TestClock, [ReshapeOutcome], Double) {
      logged = []
      let clock = TestClock()
      let config = StandInConfiguration(clock: clock, before: landscape, shown: shown ?? rotated, showsAt: showsAt)
      setup(config)
      let d = StandInDisplay(id: 21, size: landscape.pixels, windows: ["Keynote"])
      d.configuration = config
      d.clock = clock
      d.log = log
      var outcomes: [ReshapeOutcome] = []
      var at = -1.0
      VirtualDisplayReshape.reshape(d, to: rotated, log: log) { outcomes.append($0); at = clock.now }
      clock.run()
      return (d, config, clock, outcomes, at)
    }

    // macOS rejects the configure call, completes an empty configuration, and still shows a mode with the asked
    // geometry (a change of refresh rate only, say): not applied. Cancelled, logged, made again.
    let (rejected, rejectedCalls, _, rejectedOutcome, _) = switched({ $0.configureCode = 1001 }, showsAt: 0)
    check(rejectedOutcome == [.fellBack], "a configure error with the asked geometry shown: not reshaped")
    check(rejected.makes == 1 && rejected.id != 21, "a configure error: made again")
    check(rejectedCalls.calls == ["begin", "configure", "cancel"], "a configure error cancels the configuration, nothing completed")
    check(logged.contains { $0.contains("configure 1001") } &&
          logged.contains { $0.contains("not applied") && $0.contains("configuration failed (1001)") },
          "a configure error is logged with its code")

    // Begin or complete failing is configFailed too, as before.
    let (_, beginCalls, _, beginOutcome, _) = switched({ $0.beginCode = 1000 }, showsAt: 0)
    check(beginOutcome == [.fellBack] && beginCalls.calls == ["begin"], "a begin error: made again, nothing configured")
    let (_, completeCalls, _, completeOutcome, _) = switched({ $0.completeCode = 1004 }, showsAt: 0)
    check(completeOutcome == [.fellBack] && completeCalls.calls == ["begin", "configure", "complete"],
          "a complete error: made again")

    // macOS shows the new mode 1 s after the switch: applied in place, answered then, not after the whole wait.
    let (slow, slowCalls, _, slowOutcome, slowAt) = switched(showsAt: 1.0)
    check(slowOutcome == [.reshaped], "a mode that shows at 1 s is applied in place")
    check(slow.makes == 0 && slow.id == 21 && slow.windows == ["Keynote"] && slow.mainDisplayWindows.isEmpty,
          "a mode that shows late keeps the display and its windows")
    check(abs(slowAt - 1.0) < 1e-6, "answered as soon as the mode shows (at \(slowAt) s)")
    check(slowCalls.calls == ["begin", "configure", "complete"], "one configuration, completed")

    // At once: answered at once.
    let (_, _, _, nowOutcome, nowAt) = switched(showsAt: 0)
    check(nowOutcome == [.reshaped] && nowAt == 0, "a mode shown at once: applied at once")

    // Never shown: the readback waits as long as the mode wait (2 s), then falls back.
    let (never, _, _, neverOutcome, neverAt) = switched(showsAt: nil)
    check(neverOutcome == [.fellBack] && never.makes == 1, "a mode that never shows: made again")
    check(abs(neverAt - VirtualDisplayReshape.modeWait) < 1e-6 && VirtualDisplayReshape.modeWait == 2.0,
          "the readback gives up after 2 s (at \(neverAt) s)")

    // Another mode shows (the 1x one): not applied, after the wait.
    let (_, _, _, otherOutcome, _) = switched(showsAt: 0, shown: ReshapeMode(width: 2064, height: 2752, pixelWidth: 2064, pixelHeight: 2752))
    check(otherOutcome == [.fellBack], "another mode shown: made again")

    if failures != 0 {
      FileHandle.standardError.write(Data("virtual-display-reshape: \(failures) failed\n".utf8))
      exit(1)
    }
    print("virtual-display-reshape: in place keeps the display and its windows; a refusal or a mode not taken falls back.")
  }
}

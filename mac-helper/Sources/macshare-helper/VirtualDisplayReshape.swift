// TwinDesk — GPL-3.0, see LICENSE.
// Slot 0 (Extend's TwinDesk display) takes the viewing device's shape. A new shape is applied to the
// same display in place, so its id stays and the windows on it stay on it. In place counts only when
// macOS then reports the asked mode (width, height, pixel scale). Making the display again is the
// fallback: macOS drops the old display's windows onto the main display.
// Pure, no private API: VirtualDisplay.swift does the CGVirtualDisplay calls, test/virtual-display-reshape.swift
// drives this file with a stand-in display.
import Foundation

struct ReshapePixels: Equatable {
  let width: Int
  let height: Int
}

/// A display mode as macOS reports it: its size in points and in pixels (pixels / points = its scale).
struct ReshapeMode: Equatable {
  let width: Int
  let height: Int
  let pixelWidth: Int
  let pixelHeight: Int

  var pixels: ReshapePixels { ReshapePixels(width: pixelWidth, height: pixelHeight) }
}

/// How switching the live display to the asked mode went.
enum ModeSwitch: Equatable {
  case switched(ReshapeMode?) // the configuration completed; the mode macOS reports afterwards
  case notListed // the asked mode never appeared in the display's list (timed out)
  case configFailed(Int32) // beginning or completing the display configuration failed
  case superseded // a later create or reshape took the display, or the display went away
}

enum ReshapeOutcome: Equatable {
  case reshaped // the same display, its new mode applied in place and reported back by macOS
  case recreated // no live display that the new size fits: made (again)
  case fellBack // the in-place apply was refused, or its mode not applied: made again, and logged
  case superseded // a later request or the display's removal took over: no reply of its own
}

protocol VirtualDisplayReshapeTarget: AnyObject {
  /// The live display's square maximum-pixel envelope, or nil when there is no live display.
  var reshapeEnvelope: Int? { get }
  /// Applies the new settings (its mode list) to the live display. False when macOS refuses it.
  func applyInPlace(_ next: ReshapePixels) -> Bool
  /// Switches the live display to `asked` and calls back with how that went (later: macOS lists
  /// the new modes after a while).
  func switchMode(to asked: ReshapeMode, done: @escaping (ModeSwitch) -> Void)
  /// Makes the display again at the new size (today's path).
  func recreate(_ next: ReshapePixels)
}

enum VirtualDisplayReshape {
  /// The smallest envelope side, in pixels. It holds a 2880 px side (1440 pt at 2x, past the iPad
  /// Pro 13" at 2752 px) and its 1.5x More Space mode, so every phone and tablet shape fits in both
  /// orientations. shared/slot-shape.js keeps slot 0 inside it (ENVELOPE_PT = 2160 pt).
  static let envelopeFloor = 4320
  /// 8192 px is the largest side the helper asks for (4096 pt at 2x).
  static let envelopeCeiling = 8192
  /// The largest scaled mode VirtualDisplay offers around the asked size (Larger Text … More Space).
  static let largestFactor = 1.5

  /// The square envelope for a display first made at `pixels`: wide enough for that size's largest
  /// scaled mode, never under the floor, never past the ceiling. Even, as every mode is.
  static func envelope(for pixels: ReshapePixels) -> Int {
    let side = Int((Double(max(pixels.width, pixels.height)) * largestFactor).rounded(.up))
    let even = side + (side & 1)
    return min(envelopeCeiling, max(envelopeFloor, even))
  }

  enum Step: Equatable {
    case create
    case reconfigure
  }

  /// In place when a live display's envelope holds the new size; otherwise made again.
  static func step(envelope: Int?, next: ReshapePixels) -> Step {
    guard let envelope, next.width > 0, next.height > 0,
          next.width <= envelope, next.height <= envelope else { return .create }
    return .reconfigure
  }

  enum Verdict: Equatable {
    case applied
    case superseded
    case failed(String)
  }

  /// Whether a mode switch left the display at the asked mode: its width, height and pixel scale.
  static func verdict(_ result: ModeSwitch, asked: ReshapeMode) -> Verdict {
    switch result {
    case .superseded: return .superseded
    case .notListed: return .failed("timed out: the mode never appeared")
    case .configFailed(let code): return .failed("display configuration failed (\(code))")
    case .switched(nil): return .failed("macOS reports no mode")
    case .switched(let mode?):
      if mode == asked { return .applied }
      return .failed("macOS reports \(mode.width)x\(mode.height) pt, \(mode.pixelWidth)x\(mode.pixelHeight) px")
    }
  }

  /// Applies `asked` to `target`, falling back to making it again when the in-place apply is refused
  /// or its mode does not take. `done` gets the outcome once; after .recreated and .fellBack the
  /// display made again replies for itself.
  static func reshape<T: VirtualDisplayReshapeTarget>(_ target: T, to asked: ReshapeMode,
                                                      log: @escaping (String) -> Void,
                                                      done: @escaping (ReshapeOutcome) -> Void) {
    let next = asked.pixels
    switch step(envelope: target.reshapeEnvelope, next: next) {
    case .create:
      target.recreate(next)
      done(.recreated)
    case .reconfigure:
      guard target.applyInPlace(next) else {
        log("in-place reshape to \(next.width)x\(next.height) px refused; making the display again")
        target.recreate(next)
        return done(.fellBack)
      }
      target.switchMode(to: asked) { result in
        switch verdict(result, asked: asked) {
        case .applied: done(.reshaped)
        case .superseded: done(.superseded)
        case .failed(let why):
          log("in-place reshape to \(next.width)x\(next.height) px not applied (\(why)); making the display again")
          target.recreate(next)
          done(.fellBack)
        }
      }
    }
  }

  /// Scaled sizes that fit the envelope (pixels). A mode past the envelope is one macOS refuses.
  static func fits(_ pixels: ReshapePixels, envelope: Int) -> Bool {
    pixels.width > 0 && pixels.height > 0 && pixels.width <= envelope && pixels.height <= envelope
  }

  /// How long the asked mode may take to show after the switch: as long as the wait for it to be listed
  /// (VirtualDisplay.selectMode: 10 looks, 0.2 s apart). The readback answers as soon as it shows.
  static let modeWait = 2.0
  /// How often the readback looks.
  static let settleStep = 0.1

  /// Switches the live display to `asked` through `config` (begin, configure, complete) and reports how that
  /// went. A failed call is configFailed with its code, whatever mode macOS then shows; a configure error
  /// cancels the configuration first. After the switch the mode macOS shows is read until it is the asked one
  /// or modeWait has passed. `still` false: a later create or reshape took the display (superseded).
  /// `after(seconds, next)` runs next later (the main queue in the helper, a clock the test turns).
  static func switchMode(_ config: ModeConfiguration, to asked: ReshapeMode, still: @escaping () -> Bool,
                         after: @escaping (Double, @escaping () -> Void) -> Void,
                         log: @escaping (String) -> Void, then: @escaping (ModeSwitch) -> Void) {
    let begin = config.begin()
    guard begin == 0 else {
      log("mode switch failed: begin \(begin)")
      return then(.configFailed(begin))
    }
    let configure = config.configure()
    guard configure == 0 else {
      config.cancel()
      log("mode switch failed: configure \(configure)")
      return then(.configFailed(configure))
    }
    let complete = config.complete()
    guard complete == 0 else {
      log("mode switch failed: complete \(complete)")
      return then(.configFailed(complete))
    }
    let looks = Int((modeWait / settleStep).rounded())
    func settle(_ look: Int) {
      guard still() else { return then(.superseded) }
      let current = config.current()
      if current == asked || look >= looks { return then(.switched(current)) }
      after(settleStep) { settle(look + 1) }
    }
    settle(0)
  }
}

/// The calls one mode switch makes on the live display (VirtualDisplayReshape.switchMode): CoreGraphics in
/// VirtualDisplay.swift, a stand-in in test/virtual-display-reshape.swift. Codes are CGError values, 0 = success.
protocol ModeConfiguration: AnyObject {
  /// CGBeginDisplayConfiguration.
  func begin() -> Int32
  /// CGConfigureDisplayWithDisplayMode with the asked mode.
  func configure() -> Int32
  /// CGCompleteDisplayConfiguration, for this session.
  func complete() -> Int32
  /// CGCancelDisplayConfiguration: the configuration begun is dropped.
  func cancel()
  /// The mode macOS shows now (CGDisplayCopyDisplayMode).
  func current() -> ReshapeMode?
}

/// The helper's adapter: closures over VirtualDisplay's private calls.
final class ClosureReshapeTarget: VirtualDisplayReshapeTarget {
  let reshapeEnvelope: Int?
  private let apply: (ReshapePixels) -> Bool
  private let switchTo: (ReshapeMode, @escaping (ModeSwitch) -> Void) -> Void
  private let make: (ReshapePixels) -> Void

  init(envelope: Int?, apply: @escaping (ReshapePixels) -> Bool,
       switchTo: @escaping (ReshapeMode, @escaping (ModeSwitch) -> Void) -> Void,
       make: @escaping (ReshapePixels) -> Void) {
    reshapeEnvelope = envelope
    self.apply = apply
    self.switchTo = switchTo
    self.make = make
  }

  func applyInPlace(_ next: ReshapePixels) -> Bool { apply(next) }
  func switchMode(to asked: ReshapeMode, done: @escaping (ModeSwitch) -> Void) { switchTo(asked, done) }
  func recreate(_ next: ReshapePixels) { make(next) }
}

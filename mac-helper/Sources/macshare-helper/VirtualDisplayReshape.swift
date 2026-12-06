// TwinDesk — GPL-3.0, see LICENSE.
// Slot 0 (Extend's TwinDesk display) takes the viewing device's shape. A new shape is applied to the
// same display in place, so its id stays and the windows on it stay on it. Making the display again
// is the fallback: macOS drops the old display's windows onto the main display.
// Pure, no private API: VirtualDisplay.swift does the CGVirtualDisplay calls, test/virtual-display-reshape.swift
// drives this file with a stand-in display.
import Foundation

struct ReshapePixels: Equatable {
  let width: Int
  let height: Int
}

enum ReshapeOutcome: Equatable {
  case reshaped // the same display, its new mode applied in place
  case recreated // no live display that the new size fits: made (again)
  case fellBack // the in-place apply was refused: made again, and logged
}

protocol VirtualDisplayReshapeTarget: AnyObject {
  /// The live display's square maximum-pixel envelope, or nil when there is no live display.
  var reshapeEnvelope: Int? { get }
  /// Applies the new size to the live display. False when macOS refuses it.
  func applyInPlace(_ next: ReshapePixels) -> Bool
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

  /// Applies `next` to `target`, falling back to making it again when the in-place apply fails.
  @discardableResult
  static func reshape<T: VirtualDisplayReshapeTarget>(_ target: T, to next: ReshapePixels,
                                                      log: (String) -> Void) -> ReshapeOutcome {
    switch step(envelope: target.reshapeEnvelope, next: next) {
    case .create:
      target.recreate(next)
      return .recreated
    case .reconfigure:
      if target.applyInPlace(next) { return .reshaped }
      log("in-place reshape to \(next.width)x\(next.height) px refused; making the display again")
      target.recreate(next)
      return .fellBack
    }
  }

  /// Scaled sizes that fit the envelope (pixels). A mode past the envelope is one macOS refuses.
  static func fits(_ pixels: ReshapePixels, envelope: Int) -> Bool {
    pixels.width > 0 && pixels.height > 0 && pixels.width <= envelope && pixels.height <= envelope
  }
}

/// The helper's adapter: closures over VirtualDisplay's private calls.
final class ClosureReshapeTarget: VirtualDisplayReshapeTarget {
  let reshapeEnvelope: Int?
  private let apply: (ReshapePixels) -> Bool
  private let make: (ReshapePixels) -> Void

  init(envelope: Int?, apply: @escaping (ReshapePixels) -> Bool, make: @escaping (ReshapePixels) -> Void) {
    reshapeEnvelope = envelope
    self.apply = apply
    self.make = make
  }

  func applyInPlace(_ next: ReshapePixels) -> Bool { apply(next) }
  func recreate(_ next: ReshapePixels) { make(next) }
}

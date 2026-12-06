// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A CGVirtualDisplay (private API, header from DeskPad), plus explicit mode selection. One object per
// slot (VirtualDisplays below): slot 0 is the TwinDesk virtual display (Extend), slots 1… the ones
// added in Multi-device's Share screen. Each slot has its own serial, so macOS remembers where it sits.
import Cocoa
import CoreFoundation
import VirtualDisplayBridge

struct HelperError: Error { let message: String }

final class VirtualDisplay {
  private var display: CGVirtualDisplay?
  private var generation = 0 // the display's identity: a create or a destroy
  private var modeTicket = 0 // a create or an in-place reshape: a later one supersedes an earlier mode pick
  private var envelope: Int? // slot 0: the live display's square maximum pixels (VirtualDisplayReshape)
  private(set) var instance: Int?
  private(set) var lastDisplayID: CGDirectDisplayID?
  let slot: Int

  init(slot: Int = 0) { self.slot = slot }

  var displayID: CGDirectDisplayID? { display?.displayID }

  // Scaled sizes around the asked one, like a real panel's (System Settings › Displays: Larger
  // Text … More Space), the asked size selected. Larger ones are drawn at more pixels than the
  // other device has and scaled down for it.
  private static let factors: [Double] = [1.5, 1.25, 1.125, 1.0, 0.875, 0.75, 0.625, 0.5]
  private static func even(_ v: Double) -> UInt { UInt(max(2, Int(v.rounded()) & ~1)) }

  // reshape (slot 0 only): a live display whose envelope holds the new size gets it in place, so its
  // id and its windows stay (VirtualDisplayReshape.swift). The reply has reshaped: true only when
  // macOS then shows the asked mode. Without a live display, when macOS refuses the apply, or when the
  // mode does not take (never listed, configuration error, another mode shown), it is made again.
  func create(width: Int, height: Int, hiDPI: Bool, hz: Double, name: String, instance: Int? = nil, reshape: Bool = false,
              done: @escaping (Result<[String: Any], HelperError>) -> Void) {
    let scale = hiDPI ? 2 : 1
    guard reshape, slot == 0 else {
      return make(width: width, height: height, hiDPI: hiDPI, hz: hz, name: name, instance: instance, done: done)
    }
    let live = display.flatMap { d in CGDisplayIsActive(d.displayID) != 0 ? envelope : nil }
    let target = ClosureReshapeTarget(envelope: live, apply: { [self] _ in
      applyInPlace(width: width, height: height, hiDPI: hiDPI, hz: hz)
    }, switchTo: { [self] asked, finished in
      guard let id = displayID else { return finished(.superseded) }
      let ticket = modeTicket
      selectMode(id: id, asked: asked, attempt: 0, ticket: ticket) { [weak self] result in
        guard let self = self, ticket == self.modeTicket, self.displayID == id else { return finished(.superseded) }
        finished(result)
      }
    }, make: { [self] _ in
      make(width: width, height: height, hiDPI: hiDPI, hz: hz, name: name, instance: instance, done: done)
    })
    let asked = ReshapeMode(width: width, height: height, pixelWidth: width * scale, pixelHeight: height * scale)
    VirtualDisplayReshape.reshape(target, to: asked, log: log) { [weak self] outcome in
      switch outcome {
      case .reshaped:
        guard let self = self, let id = self.displayID else { return done(.failure(HelperError(message: "replaced"))) }
        log("reshaped display \(id) in place to \(width)x\(height) pt, \(asked.pixelWidth)x\(asked.pixelHeight) px")
        var info = self.info(id: id, pixels: asked.pixels)
        info["reshaped"] = true
        info["modeApplied"] = true
        done(.success(info))
      case .superseded:
        done(.failure(HelperError(message: "replaced")))
      case .recreated, .fellBack:
        break // the display made again replies
      }
    }
  }

  // The same CGVirtualDisplay, new modes. False when there is none or macOS refuses the settings.
  private func applyInPlace(width: Int, height: Int, hiDPI: Bool, hz: Double) -> Bool {
    guard let vd = display, let envelope else { return false }
    let s = settings(width: width, height: height, hiDPI: hiDPI, hz: hz, envelope: envelope)
    guard vd.apply(s) else { return false }
    modeTicket += 1
    return true
  }

  private func settings(width: Int, height: Int, hiDPI: Bool, hz: Double, envelope: Int?) -> CGVirtualDisplaySettings {
    let scale = hiDPI ? 2 : 1
    let pw = width * scale, ph = height * scale
    let s = CGVirtualDisplaySettings()
    s.hiDPI = hiDPI ? 1 : 0
    // hiDPI: each pixel size is also offered at half (its points); the asked size first. Slot 0 leaves
    // out a scaled size past its envelope, which macOS would refuse.
    var modes = [CGVirtualDisplayMode(width: UInt(pw), height: UInt(ph), refreshRate: hz)]
    var seen = Set([pw * 100000 + ph])
    for f in Self.factors where f != 1.0 {
      let w = Self.even(Double(pw) * f), h = Self.even(Double(ph) * f)
      if w < 640 || h < 360 || !seen.insert(Int(w) * 100000 + Int(h)).inserted { continue }
      if let envelope, !VirtualDisplayReshape.fits(ReshapePixels(width: Int(w), height: Int(h)), envelope: envelope) { continue }
      modes.append(CGVirtualDisplayMode(width: w, height: h, refreshRate: hz))
    }
    if hiDPI && seen.insert(width * 100000 + height).inserted {
      modes.append(CGVirtualDisplayMode(width: UInt(width), height: UInt(height), refreshRate: hz))
    }
    s.modes = modes
    return s
  }

  private func info(id: CGDirectDisplayID, pixels: ReshapePixels) -> [String: Any] {
    let b = CGDisplayBounds(id)
    let mode = CGDisplayCopyDisplayMode(id)
    var info: [String: Any] = [
      "displayId": Int(id),
      "bounds": ["x": b.origin.x, "y": b.origin.y, "width": b.size.width, "height": b.size.height],
      "pixelWidth": mode?.pixelWidth ?? pixels.width,
      "pixelHeight": mode?.pixelHeight ?? pixels.height,
    ]
    info["instance"] = instance
    return info
  }

  private func make(width: Int, height: Int, hiDPI: Bool, hz: Double, name: String, instance: Int?,
                    done: @escaping (Result<[String: Any], HelperError>) -> Void) {
    destroy()
    self.instance = instance
    lastDisplayID = nil
    generation += 1
    modeTicket += 1
    let gen = generation, ticket = modeTicket
    let scale = hiDPI ? 2 : 1
    let pw = width * scale, ph = height * scale

    let d = CGVirtualDisplayDescriptor()
    d.setDispatchQueue(DispatchQueue.main)
    d.name = name
    // Slot 0 gets a square envelope that holds every phone and tablet shape in both orientations,
    // so a rotation or a fold is applied in place. The added slots keep 1.5x the asked size.
    let square = slot == 0 ? VirtualDisplayReshape.envelope(for: ReshapePixels(width: pw, height: ph)) : nil
    envelope = square
    d.maxPixelsWide = UInt32(square ?? Int(Self.even(Double(pw) * Self.factors[0])))
    d.maxPixelsHigh = UInt32(square ?? Int(Self.even(Double(ph) * Self.factors[0])))
    // ~ a 27" panel; only affects the reported DPI.
    d.sizeInMillimeters = CGSize(width: 600, height: 600.0 * Double(height) / Double(width))
    d.productID = 0x4d53
    d.vendorID = 0x4d53
    d.serialNum = UInt32(slot + 1) // stable per slot: macOS remembers the arrangement (slot 0: 1, as always)
    d.terminationHandler = { [weak self] _, _ in
      DispatchQueue.main.async {
        guard let self = self, gen == self.generation, self.display != nil else { return }
        self.display = nil
        self.envelope = nil
        log("virtual display \(self.slot) terminated")
        if self.slot == 0 {
          emit(["event": "displayTerminated"])
        } else {
          var event: [String: Any] = ["event": "displayTerminated", "slot": self.slot]
          event["instance"] = instance
          if let displayID = self.lastDisplayID { event["displayId"] = Int(displayID) }
          emit(event)
        }
      }
    }

    let vd = CGVirtualDisplay(descriptor: d)
    lastDisplayID = vd.displayID == 0 ? nil : vd.displayID
    let s = settings(width: width, height: height, hiDPI: hiDPI, hz: hz, envelope: square)
    let modes = s.modes
    guard vd.apply(s) else {
      envelope = nil
      done(.failure(HelperError(message: "applySettings failed")))
      return
    }
    display = vd
    let id = vd.displayID
    log("created display \(id) \(width)x\(height) pt, \(pw)x\(ph) px")
    let asked = ReshapeMode(width: width, height: height, pixelWidth: pw, pixelHeight: ph)
    selectMode(id: id, asked: asked, attempt: 0, ticket: ticket) { [weak self] result in
      guard let self = self, gen == self.generation, ticket == self.modeTicket, self.displayID == id else {
        done(.failure(HelperError(message: "replaced")))
        return
      }
      var info = self.info(id: id, pixels: asked.pixels)
      // Slot 0: the Mac keeps this size as done only when macOS shows the asked mode, else asks again.
      if self.slot == 0 { info["modeApplied"] = VirtualDisplayReshape.verdict(result, asked: asked) == .applied }
      if self.slot > 0 {
        let options = [kCGDisplayShowDuplicateLowResolutionModes: true] as CFDictionary
        if let available = CGDisplayCopyAllDisplayModes(id, options) as? [CGDisplayMode], !available.isEmpty {
          let offeredPixels = modes.map { "\($0.width)x\($0.height)" }
          let availablePixels = available.map { "\($0.pixelWidth)x\($0.pixelHeight)" }
          info["pixelModes"] = Set(offeredPixels + availablePixels).sorted()
        }
      }
      done(.success(info))
    }
  }

  // Wait until the mode list has the asked mode (points and pixels, both sides), switch to it, and
  // report the mode macOS then shows (VirtualDisplayReshape.switchMode: a failed configuration call is
  // configFailed, and the asked mode may take up to modeWait to show). A later create or reshape supersedes
  // the wait.
  private func selectMode(id: CGDirectDisplayID, asked: ReshapeMode, attempt: Int, ticket: Int,
                          then: @escaping (ModeSwitch) -> Void) {
    guard ticket == modeTicket else { return then(.superseded) }
    let opts = [kCGDisplayShowDuplicateLowResolutionModes: true] as CFDictionary
    let modes = (CGDisplayCopyAllDisplayModes(id, opts) as? [CGDisplayMode]) ?? []
    if let mode = modes.first(where: { Self.reshapeMode($0) == asked }) {
      return VirtualDisplayReshape.switchMode(CGModeConfiguration(id: id, mode: mode), to: asked,
        still: { [weak self] in self?.modeTicket == ticket },
        after: { seconds, next in DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: next) },
        log: log, then: then)
    }
    if attempt >= 10 {
      log("mode \(asked.width)x\(asked.height) pt / \(asked.pixelWidth)x\(asked.pixelHeight) px not found; keeping default")
      return then(.notListed)
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
      self.selectMode(id: id, asked: asked, attempt: attempt + 1, ticket: ticket, then: then)
    }
  }

  fileprivate static func reshapeMode(_ m: CGDisplayMode) -> ReshapeMode {
    ReshapeMode(width: m.width, height: m.height, pixelWidth: m.pixelWidth, pixelHeight: m.pixelHeight)
  }

  func destroy() {
    if display != nil {
      log("destroying display \(display!.displayID)")
      generation += 1
      modeTicket += 1
      envelope = nil
      display = nil // releasing the object removes the display
    }
  }
}

// VirtualDisplayReshape.switchMode's calls on a real display: one display configuration that sets one mode.
final class CGModeConfiguration: ModeConfiguration {
  private let id: CGDirectDisplayID
  private let mode: CGDisplayMode
  private var config: CGDisplayConfigRef?

  init(id: CGDirectDisplayID, mode: CGDisplayMode) {
    self.id = id
    self.mode = mode
  }

  func begin() -> Int32 {
    let err = CGBeginDisplayConfiguration(&config)
    return err == .success && config == nil ? CGError.failure.rawValue : err.rawValue
  }

  func configure() -> Int32 {
    guard let config else { return CGError.failure.rawValue }
    return CGConfigureDisplayWithDisplayMode(config, id, mode, nil).rawValue
  }

  func complete() -> Int32 {
    guard let config else { return CGError.failure.rawValue }
    self.config = nil
    return CGCompleteDisplayConfiguration(config, .forSession).rawValue
  }

  func cancel() {
    guard let config else { return }
    self.config = nil
    _ = CGCancelDisplayConfiguration(config)
  }

  func current() -> ReshapeMode? { CGDisplayCopyDisplayMode(id).map(VirtualDisplay.reshapeMode) }
}

// Every slot's display. Slot 0 is what a request without "slot" means (older callers).
final class VirtualDisplays {
  static let maxSlot = 4

  // An absent slot is the original one-display protocol. An explicit invalid slot has no side effects.
  static func slot(_ value: Any?) -> Int? {
    guard let value else { return 0 }
    guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
          let slot = Int(exactly: number.doubleValue), (0...maxSlot).contains(slot) else { return nil }
    return slot
  }
  private var bySlot: [Int: VirtualDisplay] = [:]

  func at(_ slot: Int) -> VirtualDisplay {
    if let v = bySlot[slot] { return v }
    let v = VirtualDisplay(slot: slot)
    bySlot[slot] = v
    return v
  }

  func matches(_ slot: Int, id: CGDirectDisplayID, instance: Int) -> Bool {
    guard let current = bySlot[slot] else { return false }
    return current.instance == instance && current.displayID == id && CGDisplayIsActive(id) != 0
  }

  func destroy(_ slot: Int) { bySlot[slot]?.destroy() }

  func destroy(_ slot: Int, instance: Int) -> Result<CGDirectDisplayID?, HelperError> {
    guard let current = bySlot[slot] else { return .success(nil) }
    guard current.instance == instance else {
      if current.displayID == nil { return .success(nil) }
      return .failure(HelperError(message: "display instance changed"))
    }
    current.destroy()
    // A retry can still identify the display if the first destroy reply was lost.
    return .success(current.lastDisplayID)
  }

  func destroyAll() { for v in bySlot.values { v.destroy() } }
}

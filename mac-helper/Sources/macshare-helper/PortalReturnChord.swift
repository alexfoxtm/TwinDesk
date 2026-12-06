// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Physical keyboard state and remote-chord gating for Multi-device keyed return portals.
import CoreGraphics

/// Tracks physical keys and modifiers currently held on this Mac's own keyboard.
/// Updated from non-injected HID tap events so it stays accurate across capture entry/exit,
/// key autorepeats, keyboard-sharing-off, layout changes, and other sessions' injected keys.
struct PhysicalKeyState {
  private(set) var downKeys = Set<UInt16>()

  private static let commandVKs: Set<UInt16> = [0x37, 0x36]
  private static let controlVKs: Set<UInt16> = [0x3B, 0x3E]
  private static let alternateVKs: Set<UInt16> = [0x3A, 0x3D]
  private static let shiftVKs: Set<UInt16> = [0x38, 0x3C]
  private static let modifierInfo: [UInt16: (flag: CGEventFlags, device: UInt64, pair: UInt64)] = [
    0x38: (.maskShift, 0x02, 0x02 | 0x04),
    0x3C: (.maskShift, 0x04, 0x02 | 0x04),
    0x3B: (.maskControl, 0x01, 0x01 | 0x2000),
    0x3E: (.maskControl, 0x2000, 0x01 | 0x2000),
    0x3A: (.maskAlternate, 0x20, 0x20 | 0x40),
    0x3D: (.maskAlternate, 0x40, 0x20 | 0x40),
    0x37: (.maskCommand, 0x08, 0x08 | 0x10),
    0x36: (.maskCommand, 0x10, 0x08 | 0x10),
  ]

  var modifierFlags: CGEventFlags {
    var flags: CGEventFlags = []
    if !downKeys.isDisjoint(with: Self.commandVKs) { flags.insert(.maskCommand) }
    if !downKeys.isDisjoint(with: Self.controlVKs) { flags.insert(.maskControl) }
    if !downKeys.isDisjoint(with: Self.alternateVKs) { flags.insert(.maskAlternate) }
    if !downKeys.isDisjoint(with: Self.shiftVKs) { flags.insert(.maskShift) }
    return flags
  }

  mutating func recordKey(_ vk: UInt16, down: Bool) {
    if down { downKeys.insert(vk) } else { downKeys.remove(vk) }
  }

  mutating func recordFlags(keyCode vk: UInt16, flags: CGEventFlags) {
    if let info = Self.modifierInfo[vk] {
      let down = (flags.rawValue & info.pair) != 0 ? (flags.rawValue & info.device) != 0 : flags.contains(info.flag)
      if down { downKeys.insert(vk) } else { downKeys.remove(vk) }
    }
    reconcileModifiers(flags)
  }

  mutating func reconcileModifiers(_ flags: CGEventFlags) {
    if !flags.contains(.maskCommand) { downKeys.subtract(Self.commandVKs) }
    if !flags.contains(.maskControl) { downKeys.subtract(Self.controlVKs) }
    if !flags.contains(.maskAlternate) { downKeys.subtract(Self.alternateVKs) }
    if !flags.contains(.maskShift) { downKeys.subtract(Self.shiftVKs) }
  }

  func satisfies(modifiers: [String], key: UInt16?) -> Bool {
    portalReturnAllowed(modifiers: modifiers, key: key, flags: modifierFlags, down: downKeys)
  }

  /// Returns the first chord id in rule order currently held on this Mac's physical keyboard.
  func firstHeld(_ chords: [(id: String, modifiers: [String], key: UInt16?)]) -> String? {
    for chord in chords {
      if satisfies(modifiers: chord.modifiers, key: chord.key) { return chord.id }
    }
    return nil
  }
}

enum PortalChordAccess: Equatable {
  case allowed    // no chord, locally held, or legacy-satisfied for an older driver
  case askDriver  // capable driver; not held on the receiver's own keyboard
  case denied     // older driver and local/legacy check did not match
}

/// Decides whether a return portal may cross locally, needs the current driver's answer, or is denied.
/// When `remoteChordCheck` is true (a capable driver), shared injector flags are never trusted.
func portalChordAccess(modifiers: [String], key: UInt16?, remoteChordCheck: Bool,
                       physical: PhysicalKeyState, legacyFlags: CGEventFlags,
                       legacyDown: Set<UInt16>) -> PortalChordAccess {
  if modifiers.isEmpty && key == nil { return .allowed }
  if physical.satisfies(modifiers: modifiers, key: key) { return .allowed }
  if remoteChordCheck { return .askDriver }
  return portalReturnAllowed(modifiers: modifiers, key: key, flags: legacyFlags, down: legacyDown) ? .allowed : .denied
}

struct PortalReturnCandidate: Equatable {
  let index: Int
  let side: String
  let offset: Double
  let local: Double
  let modifiers: [String]
  let key: UInt16?
}

struct PortalReturnPending: Equatable {
  let token: Int
  let point: CGPoint
  let candidates: [PortalReturnCandidate]
  let at: Double
}

struct PortalReturnCheckState {
  private var nextToken = 0
  private(set) var pending: PortalReturnPending?
  private var deniedUntil: [Int: Double] = [:]
  let denyCooldown: Double = 0.08
  let maxPendingAge: Double = 1.0

  mutating func reset() {
    pending = nil
    deniedUntil.removeAll()
  }

  func isDenied(index: Int, now: Double) -> Bool {
    guard let until = deniedUntil[index] else { return false }
    return now < until
  }

  mutating func isBusy(now: Double) -> Bool {
    guard let p = pending else { return false }
    if now - p.at > maxPendingAge {
      pending = nil
      return false
    }
    return true
  }

  mutating func begin(point: CGPoint, candidates: [PortalReturnCandidate], now: Double) -> PortalReturnPending? {
    guard !candidates.isEmpty, !isBusy(now: now) else { return nil }
    nextToken += 1
    let p = PortalReturnPending(token: nextToken, point: point, candidates: candidates, at: now)
    pending = p
    return p
  }

  mutating func commit(token: Int, portal index: Int) -> (point: CGPoint, candidate: PortalReturnCandidate)? {
    guard let p = pending, p.token == token,
          let hit = p.candidates.first(where: { $0.index == index }) else { return nil }
    pending = nil
    deniedUntil.removeAll()
    return (p.point, hit)
  }

  /// Clears a pending ask on cancel, denial, or timeout. On timeout, falls back to checking the
  /// receiver's own physical keyboard and returns the first satisfied candidate if any.
  mutating func cancel(token: Int, denied: Bool, timeout: Bool, now: Double,
                       physical: PhysicalKeyState) -> (point: CGPoint, candidate: PortalReturnCandidate)? {
    guard let p = pending, p.token == token else { return nil }
    pending = nil
    if timeout {
      if let hit = p.candidates.first(where: { physical.satisfies(modifiers: $0.modifiers, key: $0.key) }) {
        deniedUntil.removeAll()
        return (p.point, hit)
      }
      for c in p.candidates { deniedUntil[c.index] = now + denyCooldown }
      return nil
    }
    if denied {
      for c in p.candidates { deniedUntil[c.index] = now + denyCooldown }
    }
    return nil
  }
}

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Planner for missing modifier keys on synthetic keyboard events (no CoreGraphics in core logic).

/// Standard CGEvent flag bits for Shift, Control, Option, and Command only.
enum SyntheticModsFlags {
  static let shift: UInt64 = 0x20000
  static let control: UInt64 = 0x40000
  static let alternate: UInt64 = 0x80000
  static let command: UInt64 = 0x100000
  static let standard: UInt64 = shift | control | alternate | command

  static func allowed(_ flags: UInt64) -> UInt64 { flags & standard }

  static func hasStandardModifier(_ flags: UInt64) -> Bool { (flags & standard) != 0 }
}

/// Match a session-tap event to the exact HID event this helper deferred.
struct DeferredSyntheticKeys {
  struct Key: Equatable {
    let pid: Int32
    let vk: UInt16
    let down: Bool
    let timestamp: UInt64
  }

  private let prefix = Int64(UInt32.random(in: 1 ... UInt32.max)) << 32
  private var sequence: UInt32 = 0
  private var pending: [Int64: Key] = [:]

  func owns(_ candidate: Int64) -> Bool { candidate & ~Int64(UInt32.max) == prefix }

  func hasPendingDown(pid: Int32, vk: UInt16) -> Bool {
    pending.values.contains { $0.pid == pid && $0.vk == vk && $0.down }
  }

  mutating func insert(_ key: Key) -> Int64? {
    guard pending.count < 128 else { return nil }
    sequence &+= 1
    let marker = prefix | Int64(sequence)
    pending[marker] = key
    return marker
  }

  mutating func consume(_ marker: Int64, key: Key) -> Bool {
    guard pending[marker] == key else { return false }
    pending.removeValue(forKey: marker)
    return true
  }

  mutating func discard(pid: Int32, vk: UInt16) {
    pending = pending.filter { $0.value.pid != pid || $0.value.vk != vk }
  }

  mutating func reset() { pending.removeAll() }
}

struct SyntheticKeyAction: Equatable {
  let domCode: String
  let down: Bool
  /// Virtual key code for `remoteDown` bookkeeping (left variant for synthesized modifiers).
  let vk: UInt16
}

/// A synthetic key may acquire missing modifier flags between the HID and session taps.
func shouldDeferSyntheticKeyDown(sourcePid: Int32, ownPid: Int32, flags: UInt64) -> Bool {
  sourcePid != 0 && sourcePid != ownPid && !SyntheticModsFlags.hasStandardModifier(flags)
}

struct SyntheticMods {
  private enum Kind: Int, CaseIterable {
    case shift, control, alternate, command
  }

  private static let shiftVKs: Set<UInt16> = [0x38, 0x3C]
  private static let controlVKs: Set<UInt16> = [0x3B, 0x3E]
  private static let alternateVKs: Set<UInt16> = [0x3A, 0x3D]
  private static let commandVKs: Set<UInt16> = [0x37, 0x36]

  private static let pressOrder: [Kind] = [.shift, .control, .alternate, .command]

  private struct SourceKey: Hashable {
    let pid: Int32
    let vk: UInt16
  }

  /// Modifiers introduced by this helper, held until their last synthetic key is released.
  private var activeByKey: [SourceKey: [String]] = [:]

  mutating func reset() { activeByKey.removeAll() }

  mutating func releaseAll(remoteDown: inout Set<UInt16>) -> [SyntheticKeyAction] {
    let held = Set(activeByKey.values.joined())
    activeByKey.removeAll()
    return Self.pressOrder.reversed().map(Self.leftDom).filter { held.contains($0) }.map { code in
      let vk = Self.vk(forDom: code)
      remoteDown.remove(vk)
      return SyntheticKeyAction(domCode: code, down: false, vk: vk)
    }
  }

  /// A physical left modifier can take over the synthesized press without releasing it.
  mutating func relinquishModifier(vk: UInt16, remoteDown: inout Set<UInt16>) {
    guard let kind = Self.kind(forVK: vk) else { return }
    let leftCode = Self.leftDom(kind)
    guard vk == Self.vk(forDom: leftCode), activeByKey.values.contains(where: { $0.contains(leftCode) }) else { return }
    for key in Array(activeByKey.keys) {
      activeByKey[key]?.removeAll { $0 == leftCode }
      if activeByKey[key]?.isEmpty == true { activeByKey.removeValue(forKey: key) }
    }
    remoteDown.remove(vk)
  }

  /// Returns `nil` when the event is not eligible for synthesis (hardware / own pid); otherwise actions to emit.
  mutating func planKeyDown(
    sourcePid: Int32,
    ownPid: Int32,
    flags: UInt64,
    keyVK: UInt16,
    keyDom: String,
    isAutorepeat: Bool,
    remoteDown: Set<UInt16>,
    localDown: Set<UInt16>
  ) -> [SyntheticKeyAction]? {
    guard sourcePid != 0, sourcePid != ownPid, Self.kind(forVK: keyVK) == nil else { return nil }
    let key = SourceKey(pid: sourcePid, vk: keyVK)
    if isAutorepeat { return [SyntheticKeyAction(domCode: keyDom, down: true, vk: keyVK)] }
    let synthetic = Set(activeByKey.values.joined())
    var actions: [SyntheticKeyAction] = []
    var recorded = activeByKey[key] ?? []
    let mods = SyntheticModsFlags.allowed(flags)
    for kind in Self.pressOrder {
      guard Self.flagSet(mods, kind) else { continue }
      let code = Self.leftDom(kind)
      if !synthetic.contains(code) {
        guard !Self.kindCovered(kind, remoteDown: remoteDown, localDown: localDown) else { continue }
        actions.append(SyntheticKeyAction(domCode: code, down: true, vk: Self.vk(forDom: code)))
      }
      if !recorded.contains(code) { recorded.append(code) }
    }
    actions.append(SyntheticKeyAction(domCode: keyDom, down: true, vk: keyVK))
    if !recorded.isEmpty { activeByKey[key] = recorded }
    return actions
  }

  mutating func planKeyUp(
    sourcePid: Int32,
    ownPid: Int32,
    keyVK: UInt16,
    keyDom: String,
    remoteDown: inout Set<UInt16>
  ) -> [SyntheticKeyAction]? {
    guard sourcePid != 0, sourcePid != ownPid else { return nil }
    var actions: [SyntheticKeyAction] = []
    actions.append(SyntheticKeyAction(domCode: keyDom, down: false, vk: keyVK))
    remoteDown.remove(keyVK)
    if let mods = activeByKey.removeValue(forKey: SourceKey(pid: sourcePid, vk: keyVK)) {
      let stillHeld = Set(activeByKey.values.joined())
      for code in mods.reversed() where !stillHeld.contains(code) {
        let vk = Self.vk(forDom: code)
        actions.append(SyntheticKeyAction(domCode: code, down: false, vk: vk))
        remoteDown.remove(vk)
      }
    }
    return actions
  }

  private static func flagSet(_ mods: UInt64, _ kind: Kind) -> Bool {
    switch kind {
    case .shift: return (mods & SyntheticModsFlags.shift) != 0
    case .control: return (mods & SyntheticModsFlags.control) != 0
    case .alternate: return (mods & SyntheticModsFlags.alternate) != 0
    case .command: return (mods & SyntheticModsFlags.command) != 0
    }
  }

  private static func kindCovered(_ kind: Kind, remoteDown: Set<UInt16>, localDown: Set<UInt16>) -> Bool {
    let vks: Set<UInt16>
    switch kind {
    case .shift: vks = shiftVKs
    case .control: vks = controlVKs
    case .alternate: vks = alternateVKs
    case .command: vks = commandVKs
    }
    return !vks.isDisjoint(with: remoteDown) || !vks.isDisjoint(with: localDown)
  }

  private static func kind(forVK vk: UInt16) -> Kind? {
    if shiftVKs.contains(vk) { return .shift }
    if controlVKs.contains(vk) { return .control }
    if alternateVKs.contains(vk) { return .alternate }
    if commandVKs.contains(vk) { return .command }
    return nil
  }

  private static func leftDom(_ kind: Kind) -> String {
    switch kind {
    case .shift: return "ShiftLeft"
    case .control: return "ControlLeft"
    case .alternate: return "AltLeft"
    case .command: return "MetaLeft"
    }
  }

  static func vk(forDom code: String) -> UInt16 {
    switch code {
    case "ShiftLeft": return 0x38
    case "ShiftRight": return 0x3C
    case "ControlLeft": return 0x3B
    case "ControlRight": return 0x3E
    case "AltLeft": return 0x3A
    case "AltRight": return 0x3D
    case "MetaLeft": return 0x37
    case "MetaRight": return 0x36
    default: return 0
    }
  }
}

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Planner for in.kd's mods on a Mac host (no CoreGraphics in the decision).

/// in.kd's mods are the modifiers down where the keys are typed, as this Mac's keys after the
/// Ctrl/Cmd swap: 1 Shift, 2 Control, 4 Option, 8 Command. A modifier this Mac pressed for the
/// viewer that is not down there lost its key-up on the way (a stuck Shift typed symbols for the
/// digits and made Enter Shift+Enter), so it is let go before the key it would change.
enum ModSettle {
  struct Modifier {
    let bit: Int
    let codes: [String]
  }

  static let all: [Modifier] = [
    Modifier(bit: 1, codes: ["ShiftLeft", "ShiftRight"]),
    Modifier(bit: 2, codes: ["ControlLeft", "ControlRight"]),
    Modifier(bit: 4, codes: ["AltLeft", "AltRight"]),
    Modifier(bit: 8, codes: ["MetaLeft", "MetaRight"]),
  ]

  /// The bit an in.kd mods value has for this code, or nil for a key that is not a modifier.
  static func bit(_ code: String) -> Int? {
    all.first { $0.codes.contains(code) }?.bit
  }

  /// The held modifier codes mods says are not down at the viewer, in release order, leaving out
  /// any kind the person here physically holds (physical(bit)): a release must never take theirs.
  static func releases(held: Set<String>, mods: Int, physical: (Int) -> Bool) -> [String] {
    guard !held.isEmpty else { return [] }
    return all.flatMap { (m: Modifier) -> [String] in
      guard (mods & m.bit) == 0 else { return [] }
      let candidates = m.codes.filter { held.contains($0) }
      // Query the physical keyboard only if we might actually release this kind.
      guard !candidates.isEmpty, !physical(m.bit) else { return [] }
      return candidates
    }
  }
}

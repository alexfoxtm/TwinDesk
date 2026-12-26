// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: swiftc -o /tmp/mod-settle Sources/macshare-helper/ModSettle.swift test/mod-settle.swift && /tmp/mod-settle

@main
struct ModSettleTest {
  static func main() {
    let none = { (_: Int) -> Bool in false }

    // A held Shift that mods says isn't down is let go; one still down is kept.
    precondition(ModSettle.releases(held: ["ShiftLeft"], mods: 0, physical: none) == ["ShiftLeft"])
    precondition(ModSettle.releases(held: ["ShiftLeft"], mods: 1, physical: none) == [])

    // Only what we hold is let go: another modifier's bit says nothing about it, and a viewer's
    // higher bits are not the four standard modifiers.
    precondition(ModSettle.releases(held: ["ShiftLeft"], mods: 8, physical: none) == ["ShiftLeft"])
    precondition(ModSettle.releases(held: ["MetaLeft"], mods: 1, physical: none) == ["MetaLeft"])
    precondition(ModSettle.releases(held: ["ShiftLeft"], mods: 16, physical: none) == ["ShiftLeft"])

    // Several, in press order per kind: Shift, Control, Option, Command; left before right.
    precondition(ModSettle.releases(held: ["MetaLeft", "ShiftRight", "ShiftLeft", "ControlLeft"], mods: 0, physical: none)
      == ["ShiftLeft", "ShiftRight", "ControlLeft", "MetaLeft"])
    precondition(ModSettle.releases(held: ["ShiftLeft", "MetaLeft"], mods: 1, physical: none) == ["MetaLeft"])

    // The person here physically holding a kind: never release ours of that kind, even the other side.
    let shiftHere = { (bit: Int) -> Bool in bit == 1 }
    precondition(ModSettle.releases(held: ["ShiftLeft"], mods: 0, physical: shiftHere) == [])
    precondition(ModSettle.releases(held: ["ShiftLeft", "MetaLeft"], mods: 0, physical: shiftHere) == ["MetaLeft"])

    // Nothing held: nothing to do.
    var queried: [Int] = []
    let physical = { (bit: Int) -> Bool in queried.append(bit); return bit == 1 }
    precondition(ModSettle.releases(held: [], mods: 0, physical: physical) == [])
    precondition(queried.isEmpty)
    precondition(ModSettle.releases(held: ["ShiftRight", "ControlLeft", "MetaRight"], mods: 2,
                                    physical: physical) == ["MetaRight"])
    precondition(queried == [1, 8], "only potential releases need physical state")

    print("mod settle: ok")
  }
}

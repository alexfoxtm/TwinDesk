// TwinDesk — GPL-3.0, see LICENSE.
// The native soft keyboard's modifier lifecycle (HeldKeys): which modifiers a soft key carries, and what
// a modifier down before a focus loss, a rapid reopen, a new input epoch or a key-up that never comes
// leaves held.
// Run: swiftc -o /tmp/soft-modifiers ios/TwinDesk/Core/TextFocus.swift ios/test/soft-modifiers.swift && /tmp/soft-modifiers
import Foundation

@main
struct SoftModifiersTest {
    static func main() {
        var failures = 0
        func check(_ ok: Bool, _ name: String) {
            if ok { return }
            failures += 1
            FileHandle.standardError.write(Data("fail: \(name)\n".utf8))
        }
        let link = UUID()
        let grant9 = HeldKeys.Owner(link: link, session: 7, inputEpoch: 9)
        let grant10 = HeldKeys.Owner(link: link, session: 7, inputEpoch: 10)
        let otherLink = HeldKeys.Owner(link: UUID(), session: 7, inputEpoch: 9)
        let direct = HeldKeys.Owner(link: link, session: nil, inputEpoch: nil)

        // ---- the modifier state is the presses still held ----
        var held = HeldKeys()
        check(held.mods == 0, "nothing held, no modifier")
        held.press("ShiftLeft", to: grant9)
        check(held.mods == 1, "Shift")
        held.press("ShiftRight", to: grant9)
        check(held.mods == 1, "either side is the one kind")
        held.press("ControlLeft", to: grant9)
        check(held.mods == 3, "Shift and Control")
        held.press("AltRight", to: grant9)
        held.press("MetaLeft", to: grant9)
        check(held.mods == 15, "every kind")
        held.press("KeyA", to: grant9)
        held.press("CapsLock", to: grant9)
        check(held.mods == 15, "a non-modifier key is not a modifier")
        check(held.release("ShiftLeft", to: grant9), "release one side")
        check(held.mods == 15, "the other side still holds Shift")
        check(held.release("ShiftRight", to: grant9), "release the other")
        check(held.mods == 14, "Shift gone, the rest stays")
        check(held.release("ControlLeft", to: grant9) && held.mods == 12, "Control gone")
        check(held.release("AltRight", to: grant9) && held.mods == 8, "Option gone")
        check(held.release("MetaLeft", to: grant9) && held.mods == 0, "Command gone")
        check(held.release("KeyA", to: grant9) && held.release("CapsLock", to: grant9) && held.mods == 0, "and nothing else was one")

        // ---- a soft key carries what is held ----
        var soft = HeldKeys()
        var k = soft.softMods(shift: false)
        check(!k.pressShift && k.mods == 0, "plain key, nothing held")
        k = soft.softMods(shift: true)
        check(k.pressShift && k.mods == 1, "Shift is pressed around a shifted key when nothing holds it")
        soft.press("ShiftLeft", to: grant9)
        k = soft.softMods(shift: true)
        check(!k.pressShift && k.mods == 1, "a held Shift gets no second press")
        k = soft.softMods(shift: false)
        check(!k.pressShift && k.mods == 1, "and an unshifted key still claims it")
        _ = soft.release("ShiftLeft", to: grant9)
        soft.press("ControlLeft", to: grant9)
        k = soft.softMods(shift: false)
        check(!k.pressShift && k.mods == 2, "Ctrl held survives a plain key")
        k = soft.softMods(shift: true)
        check(k.pressShift && k.mods == 3, "and a shifted one adds Shift")
        soft.press("ShiftLeft", to: grant9)
        k = soft.softMods(shift: true)
        check(!k.pressShift && k.mods == 3, "with Shift held too, no second press")

        // ---- a modifier down, a focus loss, then a key after reopen ----
        held = HeldKeys()
        held.press("ShiftLeft", to: grant9) // Shift down
        check(held.release("ShiftLeft", to: grant9), "the focus loss's cancelled press is released")
        held.press("KeyA", to: grant9) // reopened
        check(held.mods == 0 && held.softMods(shift: false).mods == 0, "a key after reopen claims none that was let go")

        held = HeldKeys()
        held.press("ShiftLeft", to: grant9)
        held.press("KeyA", to: grant9) // reopened, no up ever came for Shift
        k = held.softMods(shift: false)
        check(held.mods == 1 && k.mods == 1 && !k.pressShift, "one the Mac still holds is still claimed, with no second press")

        held.removeAll() // input off, Stop, teardown: the Mac let go of its keys
        k = held.softMods(shift: true)
        check(held.mods == 0 && k.pressShift && k.mods == 1, "after the cancel a soft key starts fresh")

        // ---- rapid reopen ----
        held = HeldKeys()
        for i in 0..<4 {
            held.press("ShiftLeft", to: grant9)
            k = held.softMods(shift: true)
            check(held.mods == 1 && !k.pressShift, "reopen \(i): held once")
            check(held.release("ShiftLeft", to: grant9), "reopen \(i): let go")
            check(held.mods == 0, "reopen \(i): nothing left")
        }
        held.press("ShiftLeft", to: grant9)
        held.press("ShiftLeft", to: grant9) // a second down before any up
        check(held.mods == 1, "a second down is still one modifier")
        check(held.release("ShiftLeft", to: grant9) && held.mods == 0, "one up lets it go")

        // ---- a key-up that never comes ----
        held = HeldKeys()
        held.press("ControlLeft", to: grant9)
        check(held.mods == 2, "no up: still claimed")
        held.press("ShiftLeft", to: grant9)
        check(held.mods == 3, "a later key adds its own")
        check(held.release("ShiftLeft", to: grant9) && held.mods == 2, "and releases only its own")
        held.removeAll()
        held.press("ControlLeft", to: grant10) // reopened on a new grant
        check(held.mods == 2, "the new grant's press")
        check(!held.release("ControlLeft", to: grant9), "the long-lost up is never sent to the new grant")
        check(held.mods == 0, "and its record goes with it")

        // ---- a grant or picture change: a new input epoch ----
        held = HeldKeys()
        held.press("ShiftLeft", to: grant9)
        held.press("KeyA", to: grant9)
        check(held.mods == 1, "held in one epoch")
        held.retire(unless: grant10) // the epoch changed: Screen.swift clears what the old one held
        check(held.mods == 0, "an epoch change leaves nothing held")
        k = held.softMods(shift: false)
        check(!k.pressShift && k.mods == 0, "a key after it carries no stale mod")
        check(!held.release("ShiftLeft", to: grant10), "and the old epoch's late up goes nowhere")
        check(held.mods == 0, "with its record gone")

        held = HeldKeys()
        held.press("ControlLeft", to: grant10)
        held.retire(unless: grant10)
        check(held.mods == 2, "the same epoch keeps what it holds")
        check(held.release("ControlLeft", to: grant10) && held.mods == 0, "and its up lets it go")

        // ---- Direct, and another link ----
        held = HeldKeys()
        held.press("ShiftLeft", to: direct)
        check(held.mods == 1 && held.release("ShiftLeft", to: direct) && held.mods == 0, "Direct: no epochs, still a modifier")
        held.press("ShiftLeft", to: grant9)
        check(!held.release("ShiftLeft", to: otherLink) && held.mods == 0, "a release on another link goes nowhere")

        if failures > 0 { exit(1) }
        print("soft-modifiers: ok")
    }
}

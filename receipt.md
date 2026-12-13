# iOS native soft modifier lifecycle

Branch: `t3/811490c6`. Base: `4dac908a`.

The iOS soft keyboard's keys (typeText, KeyProxy's Backspace) sent `mods` as the character's Shift only, so a
modifier held at the viewer (a hardware Shift, Control, Option or Command) was absent from every soft key-down.
The Mac host settles away a modifier it holds that `mods` omits (ModSettle, `mac/input.js`), so it let go of a
modifier the person still held. This is the iOS half of the viewer fix `dc5b631c` / `5ab1bb00` (viewer.js,
untouched); docs/tests.md recorded it as a known limitation ("the iOS text-input path still carries only its
character's Shift; no iOS keyboard fixture").

## What changed

- `ios/TwinDesk/Core/TextFocus.swift` (`HeldKeys`, the pure part): `mods` reads the modifier bits (1 Shift,
  2 Control, 4 Option, 8 Command) from the key presses still held, so a cancel that forgets the keys forgets
  the modifiers with them; `softMods(shift:)` gives a soft key's `mods` (every held modifier kept, Shift added
  for a shifted character) and whether Shift must be pressed around it (only when it is not held already).
- `ios/TwinDesk/Core/Screen.swift`: `typeText` uses `softMods` instead of the character's Shift alone;
  `heldMods` exposes the held bits; `KeyProxy.onMods` supplies them to `deleteBackward` (was a hard-coded 0).
- `ios/TwinDesk/UI/Pages.swift`: `KeyProxyView` wires `onMods` to the live `Screen`.
- `ios/test/soft-modifiers.swift` (new): the standalone fixture.

## Tests

| Command | Result |
| --- | --- |
| `swiftc -o "$TMPDIR/soft-modifiers" ios/TwinDesk/Core/TextFocus.swift ios/test/soft-modifiers.swift && "$TMPDIR/soft-modifiers"` | `soft-modifiers: ok`, exit 0 |
| `swiftc -o "$TMPDIR/text-focus" ios/TwinDesk/Core/TextFocus.swift ios/test/text-focus.swift && "$TMPDIR/text-focus"` | `text-focus: ok`, exit 0 |
| `xcrun --sdk iphonesimulator swiftc -parse ios/TwinDesk/Core/{Screen,TextFocus}.swift ios/TwinDesk/UI/Pages.swift` | exit 0 |

Before the fix: the fixture compiled against `HEAD`'s `TextFocus.swift` fails with
`error: value of type 'HeldKeys' has no member 'mods'` (the held-modifier state did not exist), so it cannot run
on the old code. A full app typecheck was not run: this checkout has no built `CTwinDeskNetwork` module.

## docs/tests.md row (paste, not applied)

Replace the parenthetical "(the iOS text-input path still carries only its character's Shift; no iOS keyboard
fixture)" in the **Viewer key modifiers** row with "(the iOS soft-keyboard path is `ios/test/soft-modifiers.swift`)",
and add:

| iOS soft-key modifiers | A soft key keeps the modifiers held at the viewer and presses Shift only when it is not held | Held modifier bits are read from the keys still held: either Shift side is one kind, Shift/Control/Option/Command add 1/2/4/8, a non-modifier key adds nothing, and a second press of the same code does not double it. A soft key carries every held modifier, adds Shift for a shifted character, and presses Shift around it only when Shift is not held. A modifier down before a focus loss is not claimed after it once its cancelled press is released, and none is claimed after Stop, input off or teardown forgets the keys; one whose key-up never came stays claimed, so the Mac does not settle it away, and a later key adds and releases only its own. A rapid reopen neither doubles nor leaks. A release on another grant or link is never sent and clears its record. Direct without epochs behaves the same | `ios/TwinDesk/Core/TextFocus.swift` · `ios/TwinDesk/Core/Screen.swift` · `ios/TwinDesk/UI/Pages.swift` · `ios/test/soft-modifiers.swift` | unit (swiftc) | existing |

## Unresolved

- `typeText`, `KeyProxy.deleteBackward` and the `KeyProxyView` wiring need UIKit and a live `Screen`, so the
  fixture covers the pure `HeldKeys` policy only; it was not exercised on a device or simulator.
- A modifier down whose up arrives after a new grant's press of the same code clears the new press's record
  (existing `release` rule, asserted by `ios/test/text-focus.swift`); its own up is then dropped. The Mac's
  next key-down `mods` settles any modifier left held.

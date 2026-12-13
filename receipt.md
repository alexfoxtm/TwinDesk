# Receipt: keyboard lifecycle cancellation (small fixture lane)

## What was checked

Read `viewer.js` (`cancelInput`, `heldMods`, `keyHeld`, `tap`), `mac/input.js` and
`mac-helper/Sources/macshare-helper/ModSettle.swift` (mods only release, never press) and the
`softKeyboardMods` fixture. The keyboard lifecycle has no remaining uncovered cancellation bug:

- `cancelInput` releases `keyHeld` and clears `heldMods` (5ab1bb00), and a soft tap keeps an
  intentional modifier (dc5b631c).
- `softKeyboardMods` already covers blur and hidden-to-visible with a modifier still physically held.
- A cancel cannot land mid-tap: `tap()` is synchronous.
- compositionstart/compositionend across a cancel settles the field correctly (probed in the vm fixture);
  a composition left open by a cancel is ended by the blur's own compositionend in the browser.

The real uncovered cancellation case is the tap mark. In a viewer without local view gestures, a
touch `pointercancel` was routed to the lift path (`fingerUp`), so a cancelled touch sent
`in.md` + `in.mu` and, with `tapMark`, the release carried `tap: true`: the iOS app would ask the Mac
about a field the person never tapped and could open the keyboard.

## Change

`viewer.js` pointercancel: a non-real touch is cancelled (`cancelFinger`, `touches.delete`, gesture
frozen or cleared) instead of lifted. A real touch (the computer's touch screen) still lifts the
finger, and a drag in progress still releases its button.

## Test

`shared/test/viewer-viewport.js`, `tapMarks()`: a cancelled touch sends nothing in direct and pad,
with and without view gestures, and a cancelled drag still releases its button.

Exits: before the fix `node shared/test/viewer-viewport.js` -> 1 (AssertionError: the cancelled touch
sent `in.md` + `in.mu` with `tap: true`); after -> 0. Also 0: viewer-es2019, viewer-pointer,
viewer-metrics, viewer-lock-revocation, viewer-capture-unavailable, viewer-zoom-detail, trackpad-cue.

## Docs row (docs/tests.md is not edited in this lane)

Row "Keyboard on a tap in a Mac text field" (line 277), after "a drag's or a cancelled drag's never":
add "a cancelled touch's never, also without local view gestures (it clicks nothing)".

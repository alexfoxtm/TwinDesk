# Receipt: iOS HeldKeys cleared on an input epoch change

- Branch: `t3/2aa5fefd`
- Fix head: `7dc6a063` (this receipt is a follow-up commit on top of it)
- Scope: fork only, no push, no CI, no version bump, no devices.

## What changed

A grant or picture change gives a new input epoch. `HeldKeys` kept the
modifiers pressed under the old epoch, so a soft key in the new session
claimed them held even though that session never saw the press.

- `ios/TwinDesk/Core/TextFocus.swift`: `HeldKeys.retire(unless:)` keeps only
  the presses held for the current owner. A late release of the old epoch goes
  nowhere because its record is gone.
- `ios/TwinDesk/Core/Screen.swift`: the `stream.input` handler calls it after
  `inputPolicy` updates, so every grant, epoch or link change clears what the
  old one held. Input off keeps `removeAll()`, and a focus loss or teardown
  keeps its existing behavior (`keyboard.dropPending()`, `retireViewerOffer`,
  `onClosed`, `detach`).
- `ios/test/soft-modifiers.swift`: new cases for a modifier held then an epoch
  change (nothing held, a key after it carries no stale mod, the old epoch's
  late up goes nowhere) and for an unchanged down/up in one epoch.

## Exits (read from the logs)

- Fixture: `swiftc -o <tmp>/soft-modifiers ios/TwinDesk/Core/TextFocus.swift
  ios/test/soft-modifiers.swift` build exit 0; run exit 0 (`soft-modifiers: ok`).
- Red proof on the pre-fix source (`git show HEAD^...` TextFocus.swift with the
  epoch-change line neutralized, since `retire` did not exist): build exit 0,
  run exit 1 with `fail: an epoch change leaves nothing held` and
  `fail: a key after it carries no stale mod`.
- `swiftc -parse` on the three changed sources: exit 0 each.

## Docs row

`docs/tests.md` already has the `ios/test/soft-modifiers.swift` row for the
HeldKeys policy (updated by `ee6fc5c3`). This change widens its meaning to the
epoch change, but the task excluded `docs/tests.md`, so no row was edited.

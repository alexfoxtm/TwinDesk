# Receipt: SubQ writer FIX, round 2/3 (TwinDesk foldable display)

- Worktree: `~/orca/tmp/t3-cover-display-2`
- Branch: `t3-cover-display-2`, base `b7987b08` (round 1)
- Head: this commit (the receipt is committed with it)
- Files: `android/.../PointerDisplay.kt`, `Mirror.kt`, `PeerScreen.kt`, `PointerDisplayTest.kt`, `docs/tests.md`, this receipt. No push, no device, no install.

## H2 (fixed)

Grok: the private mirrors were excluded for size through `FLAG_PRIVATE`, but `pointerDisplay` treated
only scrcpy's app window as virtual, so a panel-off mirror stays `STATE_ON` and became the pointer
target and `PhoneInfo`'s size.

- `PointerScreen` carries `virtual`, set from `Display.madeByApp()` (`FLAG_PRIVATE` or the `"scrcpy"`
  app-window display); `pointerDisplay` passes it to `activeDisplayId`, so every virtual/private
  display is out of the candidacy whatever `STATE` Android reports.
- `activeDisplay` (size, capture) uses the same `madeByApp()`, so scrcpy's public app window no
  longer counts there either.
- Tests: `aVirtualDisplayIsNeverThePointerTargetEvenWhenOn` (private mirror `STATE_ON`, scrcpy
  window) and `aPrivateMirrorDisplayIsNotTheCaptureSourceOrThePointer` (real display list).

## H1 (what the platform allows)

Grok: `AUTO_MIRROR` mirrors only the default display, and `activeDisplay()` only set size/dpi.

AOSP binds a MediaProjection's mirror to the display the system assigns at grant time:
`MediaProjection` builds its `VirtualDisplayConfig` with
`setDisplayIdToMirror(getMainDisplayIdAssignedToUser())` (default display for a phone user), and
the public API has no display parameter. An app cannot retarget an existing grant at another
panel; only a shell/system capture path can. What this change does:

- One capture rule, `captureDisplay` / `captureDisplayId`, shared by Mirror and PeerScreen: the
  panel Android reports as on (the cover while folded), the default only as fallback.
- The listeners and the encoder track the display id as well as the pixel size, so a fold to a
  panel of the same size still re-encodes with the new panel's size, density and stream metadata.
- Virtual/private displays never become the capture source.

Known limit: if the system keeps mirroring the inner panel while the cover is on, no app-level API
can change that. The code no longer reads the wrong panel for geometry, and the receipt does not
claim the mirror source itself moved.

## Exits (read from the log)

| Check | Exit |
|---|---|
| `./gradlew :app:testFullDebugUnitTest --tests '*Pointer*Test' --offline` | 0 (PointerDisplayTest 12/12, PointerTest 11/11, PointerFrameTest 4/4) |
| mutant 1: `activeDisplayId` returns the default only | 1 (6 failed, including `theCaptureSourceFollowsTheActiveDisplay`) |
| mutant 2: `pointerDisplay` ignores `virtual` | 1 (2 failed: `aVirtualDisplayIsNeverThePointerTargetEvenWhenOn`, `aPrivateMirrorDisplayIsNotTheCaptureSourceOrThePointer`) |

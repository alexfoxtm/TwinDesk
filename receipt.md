# Receipt: SubQ writer FIX, round 3/3 (TwinDesk foldable display) — ACCEPT-WITH-LIMITATION

- Worktree: `~/orca/tmp/t3-cover-display-3`
- Branch: `t3-cover-display-3`, base `4ea166b7` (round 2)
- Head: this commit (the receipt is committed with it)
- Files: `android/.../PointerDisplay.kt`, `Mirror.kt`, `PeerScreen.kt`, `PointerDisplayTest.kt`, `docs/tests.md`, this receipt. No push, no device, no install.

## Verdict

ACCEPT-WITH-LIMITATION. Re-creating the virtual display to retarget another panel is
not possible for an app; the boundary is documented in code and pinned by a test.

## Why re-creation cannot retarget (the exact boundary)

Grok: `createVirtualDisplay` calls `setDisplayIdToMirror(mDisplayId)` once and never
updates it. This is the platform's own code, not ours, and re-creating does not change it:

- AOSP `MediaProjection` (main) has `private final int mDisplayId`, set once in the
  constructor (the projection service's display id when `mediaProjectionConnectedDisplay`
  is on, else `getMainDisplayIdAssignedToUser()` / `DEFAULT_DISPLAY`). Every
  `createVirtualDisplay(name, w, h, dpi, flags, surface, callback, handler)` ends with
  `builder.setDisplayIdToMirror(mDisplayId)`. A new `VirtualDisplay` from the same
  projection therefore mirrors the same display again.
- In Android 14 (`android-14.0.0_r1`) the client sets no mirror id at all; the
  DisplayManager mirrors the default display. Also fixed for the grant's life.
- The public API cannot move it. `VirtualDisplay` exposes only
  `getDisplay/getSurface/release/resize/setRotation/setSurface`; `VirtualDisplayConfig.Builder`
  has no public `setDisplayIdToMirror` (it is `@hide`, and hidden-API checks block it at
  targetSdk 36). A plain `DisplayManager` mirror without the projection token needs
  `CAPTURE_VIDEO_OUTPUT` (a signature permission) per
  `DisplayManagerService.createVirtualDisplayInternal`.
- Android 14+ refuses a second recording on one grant (`MediaProjection.createVirtualDisplay`
  throws `SecurityException` after a recording was taken and `stop()` was not invoked),
  so tearing the display down and making another would end the session, not retarget it.
- The only path that could mirror another panel is a new user consent for a new
  projection, which ends the current session. Not done.

So a fold can update the virtual display's size, density, surface and the stream's
session metadata, but the mirrored pixels stay the display the grant was made on.

## What changed

- `Mirror.kt` / `PeerScreen.kt`: the display is created once and only resized; the
  comments state the AOSP boundary above and why there is no recreate step.
- `PointerDisplay.kt`: `ShareDisplay(virtualId, mirrorId, followId)` and
  `following(screens)`: the panel in use is followed, the virtual display and the
  grant's mirror are kept. Guards stay the round-2 ones (`madeByApp()` keeps private
  or scrcpy displays out; `activeDisplayId` falls back to the default). With no
  recreate path, a target vanishing mid-recreate cannot arise.
- `PointerDisplayTest.kt`: `aFoldFollowsTheCoverMetadataButNotTheGrantsMirrorOrItsDisplay`
  (a faked fold: follow id inner 0 -> cover 1, mirror stays 0, virtual display stays 7).
- `docs/tests.md`: the Foldable row states the boundary.

## Exits (read from the log)

| Check | Exit |
|---|---|
| `./gradlew :app:testFullDebugUnitTest --tests '*PointerDisplayTest' --offline` | 0 (13/13, 0 failures) |
| mutant: `following` moves `mirrorId` with the fold | 1 (1 failed: `aFoldFollowsTheCoverMetadataButNotTheGrantsMirrorOrItsDisplay`) |

Both runs held the compile slot (`~/orca/tmp/twindesk-compile-slot`) around Gradle and
released it after.

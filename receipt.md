# Receipt: Android Galaxy Fold viewer orientation across a fold

Branch: `t3/cddca5c7`
Base: `9b06abbca0786e43c7541bbecde54b382649d3a8` (the coordinator merge this worktree started at)
Head: this commit (tip of `t3/cddca5c7`; the base above is its parent)

## The gap

A fold/unfold while the computer viewer is open is a configuration change `ViewerActivity`
already handles (`android:configChanges="orientation|screenSize|screenLayout|smallestScreenSize|
density|keyboard|keyboardHidden|navigation"`), so the activity, its WebView and its page state are
not recreated, and `Screen.viewScale` (the saved Fill / Fit / Actual size) and the Mac's Resolution
(`pair.sync` `res`) are not reset. The one thing that did not survive was the saved picture when
Auto-rotate is off: `ViewerOrientation.requested` returned `SCREEN_ORIENTATION_LOCKED`, which Android
resolves to the display's rotation at that moment. A Galaxy Z Fold's cover (360 dp wide) and inner
screen (752 dp wide unfolded) are commonly held in different rotations, so after a fold the rule
took the new one: the viewer turned, and the Mac reshaped / restarted the stream behind it.

## What changed

- `ViewerOrientation.kt`: `requested` and `apply` take the saved picture (`locked`, a
  `Configuration.ORIENTATION_*`, default 0). Auto off now asks for `USER_PORTRAIT` or
  `USER_LANDSCAPE` by name through the new pure `lock(shown)`; nothing saved keeps the old
  `SCREEN_ORIENTATION_LOCKED`. Auto on is unchanged (a Mac `UNSPECIFIED`, another known computer
  `SENSOR_LANDSCAPE`, an unknown host leaves the current orientation).
- `MirrorRail.kt`: for the computer viewer only (`orient != null`), turning Auto-rotate off saves the
  orientation on screen; turning it on clears it. `PeerViewActivity`'s rail is unchanged.
- `ViewerActivity.kt`: the rail's rule and `ViewerConnectionEffect` both read that saved picture, so
  a reapplied rule after a fold or a host change cannot replace it.
- `ViewerOrientationTest.kt`: table test for the pure rule, with fold rows (the rotation a fold left
  behind is passed as `foldedTo`) and the auto-on rows.

No `Web.kt` edit, including the TV one. No version bump. No push, merge, CI, signing, install or
device use.

## What ran

From `android/`, under the compile slot (`~/orca/tmp/twindesk-compile-slot`, taken and released by
this lane):

    ./gradlew :app:testFullDebugUnitTest --tests '*ViewerOrientationTest' --offline

Exit 0 (`BUILD SUCCESSFUL`), read from the run log.
`TEST-com.twindesk.android.ViewerOrientationTest.xml`: tests=4, failures=0, errors=0, skipped=0.

    ./gradlew :app:testFullDebugUnitTest --tests '*IdleWiringTest' --tests '*FoldLayoutTest' --offline

Exit 0 (`BUILD SUCCESSFUL`), read from the run log. `IdleWiringTest`: tests=30, failures=0,
errors=0, skipped=1. `FoldLayoutTest`: tests=4, failures=0, errors=0, skipped=0.

## Docs row (`docs/tests.md` not edited in this lane)

| Android viewer orientation across a fold | A lock keeps the picture it was taken on; auto still follows the computer | Table: with Auto-rotate off, the saved portrait or landscape is asked for on a Mac, a PC, Linux and an unknown host, so a fold's new display rotation cannot replace it; nothing saved keeps the old `SCREEN_ORIENTATION_LOCKED`. With auto on, a Mac is `UNSPECIFIED`, other computers `SENSOR_LANDSCAPE`, and an unknown host leaves the current orientation | `android/app/src/main/java/com/twindesk/android/ViewerOrientation.kt` · `android/app/src/test/java/com/twindesk/android/ViewerOrientationTest.kt` | JVM unit | new |

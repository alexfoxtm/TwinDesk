# TV viewer input-owner lifecycle

Branch: `t3/c080059c` (worktree of `alexfoxtm`'s TwinDesk fork)
Head: this commit (the branch tip at handoff)

## What was read

`android-tv/app/src/main` (ViewerActivity, InputService, Tv, Web, MainActivity, TvService, AndroidManifest,
`res/xml/input_service.xml`), `android-tv/app/build.gradle.kts`, `android-tv/README.md`, and
`android-tv/app/src/test` (it did not exist).

## Test added and why

The TV module already declares `testImplementation("junit:junit:4.13.2")`, so this is a JVM JUnit test, not
the Node fallback: `android-tv/app/src/test/java/com/twindesk/tv/ViewerInputTest.kt`, a table with one row
per case. It has no Robolectric (the module does not declare it), so it tests the pure policy
`android-tv/app/src/main/java/com/twindesk/tv/ViewerInput.kt` that `ViewerActivity` now uses for its keys;
it does not instantiate the Activity or the Accessibility service.

Run from `android-tv/`:

    ./gradlew :app:testDebugUnitTest --offline

Exit 0 (`BUILD SUCCESSFUL`, 1 test). An earlier run exited 1 because a row expected the picture to own
`Up`; `Up` is a menu key and correctly reopens the bar, so that row now uses `Left`.

## The four cases: what the code does with the input owner

The remote's key always reaches `ViewerActivity` (the WebView is `isFocusable = false`), so the owner is
one of the viewer's two surfaces: the bar while open, the picture otherwise. `InputService` is a separate
owner (injected pointer/keyboard) and these cases do not change it.

- **cancel (Back).** Back while the bar is open closes the bar and keeps the picture; the next Back is the
  picture's and closes the viewer. Back while the bar is closed closes the viewer.
- **focus loss.** Another window taking focus drops a half-sent key sequence but keeps the bar; the next
  key is not swallowed by the old one.
- **channel switch.** Picking Mirror, Extend or Stop sharing closes the bar with the click; the picture
  owns ordinary keys after it (a menu key opens the bar again).
- **repeated input stopped.** The key whose down opened or closed the bar owns its repeats and its up;
  holding it cannot act a second time, and a fresh press goes to the focused button.

## Defect fixed (evidence)

Before, `dispatchKeyEvent` consumed only the `ACTION_DOWN` that showed or hid the bar. The repeats and the
key-up then fell through to the Activity or the focused button: one OK press opened the bar and clicked
its first button (Mirror) on key-up, and a held Back hid the bar and could close the picture. That
contradicts ViewerActivity's own header ("Back hides it, or closes the picture"). `ViewerInput` keeps the
changed key until its up, and the minimal wiring in `ViewerActivity` consumes it. No other TV behavior
changed.

## Docs row (docs/tests.md is not edited by this lane)

    | TV viewer input owner | The remote's keys go to the bar while it is open and to the picture otherwise | Back closes the bar and only the next Back closes the picture; a key that changes the bar owns its repeats and up; focus loss drops a half-sent sequence but keeps the bar; a bar button closes the bar. From `android-tv/`, `./gradlew :app:testDebugUnitTest --offline` | `android-tv/app/src/main/java/com/twindesk/tv/ViewerInput.kt` · `android-tv/app/src/main/java/com/twindesk/tv/ViewerActivity.kt` · `android-tv/app/src/test/java/com/twindesk/tv/ViewerInputTest.kt` | unit (Kotlin JVM) | new |

`docs/tests.md` line 346 still says "The Android TV app has no test tree", which this change makes false;
the owner should decide that line.

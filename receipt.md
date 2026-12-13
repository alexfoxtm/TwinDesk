# Receipt: TV viewer must not publish `playing` from a detached WebView

Branch: `t3/bf05a015`
Base: `6dbbb54e`
Head: this commit (tip of `t3/bf05a015`; the base above is its parent)

## What changed

- `android-tv/app/src/main/java/com/twindesk/tv/ViewerInput.kt`: `ViewerAttach.mayPublish(attachedHost, closed, generation, latest)` decides whether a page callback may publish playback state.
- `android-tv/app/src/main/java/com/twindesk/tv/Web.kt`:
  - `WebHost.Bridge.videoState` posts to the main thread (where attach and detach run) and calls `Screen.videoState(this@WebHost, generation, playing)`, so a detach cannot slip between the check and the publication.
  - `Screen.videoState` publishes only when the sending host is the attached one, it is not closed, and the callback carries the current offer generation.
  - `Screen.detach` moves the generation on: the detached page's late callbacks, and the old generation's after a restart, publish nothing.
  - `Screen.playing` is `private set`; only `Screen` changes it.
- `android-tv/app/src/test/java/com/twindesk/tv/ViewerInputTest.kt`: publish policy table: attached current publishes; detached host; late old generation after restart; closed WebView.

## What ran

- Nothing executable. No Gradle in this lane (the compile slot belongs to AppShare), no device, no signing or install, no CI, no push.

## Compile-read

Read the changed Kotlin carefully instead of compiling: the `main.post` SAM lambda and `this@WebHost` label; `Handler.post` returning Boolean in a Unit block body; `h.closed` public getter; `@Volatile var playing` with `private set`; parameter shadowing handled with `this.generation` and `this.playing`; the new test table's named arguments match `mayPublish`'s parameters.

## What remains to run

At the next allowed run, from `android-tv/`:

    ./gradlew :app:testDebugUnitTest

## Docs row (`docs/tests.md` not edited in this lane)

`docs/tests.md:346` still says "The Android TV app has no test tree". It now has `android-tv/app/src/test/java/com/twindesk/tv/ViewerInputTest.kt`, covering the viewer's pure input, attach and publish policies, run with `./gradlew :app:testDebugUnitTest` from `android-tv/`. The sentence about `altstore.json` stays.

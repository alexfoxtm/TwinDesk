# Receipt: TV viewer must not serve send, move or detail from a detached WebView

Branch: `t3/e5e6c11c`
Base: `77b8ac40`
Head: this commit (tip of `t3/e5e6c11c`; the base above is its parent)

## What changed

- `android-tv/app/src/main/java/com/twindesk/tv/ViewerInput.kt`: `ViewerAttach.mayServe(attachedHost, closed)` decides whether a page callback with no generation (`send`, `move`) may act. `mayPublish` now also covers `detail` (same four arguments: attached host, open WebView, offer generation).
- `android-tv/app/src/main/java/com/twindesk/tv/Web.kt`:
  - `WebHost.Bridge.send`, `move` and `detail` post to the main thread (where attach and detach run) and hand the message to `Screen`, so a detach cannot slip between the check and the send. `detail` keeps its `0..2160` height filter.
  - `Screen.serve` sends only when the sender is the attached host and its WebView is open; `Screen.detail` also requires the offer generation the page is playing.
  - `WebHost` keeps its page name: the viewer's page goes through `Screen`, while `audio.html` has no viewer attachment and still sends while its host is open (audio.js uses `TD.send` too).
- `android-tv/app/src/test/java/com/twindesk/tv/ViewerInputTest.kt`: `servePolicy` table with detached, closed-WebView and active rows for `send`, `move` and `detail` (detail also: current generation, and the generation before a restart). The existing playing table is unchanged.

No version bump.

## What ran

From `android-tv/`, under the compile slot (`~/orca/tmp/twindesk-compile-slot`, taken on the first 1 s attempt and released by a trap on exit):

    ./gradlew :app:testDebugUnitTest --offline

Exit 0, `BUILD SUCCESSFUL`. `android-tv/app/build/test-results/testDebugUnitTest/TEST-com.twindesk.tv.ViewerInputTest.xml`: tests=4, failures=0, errors=0 (inputOwner, attachPolicy, servePolicy, publishPolicy).

Not repeated (already done elsewhere): the four preflights, the 3/3 TV ViewerInputTest of the playing guard, the 171 audit. No push, merge, signing, install, device or CI.

## Docs row (`docs/tests.md` not edited in this lane)

`docs/tests.md:346` still says "The Android TV app has no test tree". It now has `android-tv/app/src/test/java/com/twindesk/tv/ViewerInputTest.kt`, covering the viewer's pure input, attach, serve and publish policies, run with `./gradlew :app:testDebugUnitTest` from `android-tv/`. The sentence about `altstore.json` stays.

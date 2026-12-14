# Receipt: TV viewer stale offer must not send or move after re-attach

Branch: `t3/5b561376`
Base: `47c63740b64e8c589ab4f9e4579d45c011b05beb`
Head: this commit (tip of `t3/5b561376`; the base above is its parent)

## What changed

- `android-tv/app/src/main/java/com/twindesk/tv/ViewerInput.kt`: `ViewerAttach.mayServe(attachedHost, closed, generation, latest)` now also requires `generation == latest`, like `mayPublish` already did for the playing/detail callbacks (those rows and functions are untouched).
- `android-tv/app/src/main/java/com/twindesk/tv/Web.kt`:
  - `WebHost` tracks `offerGeneration`, the `viewerGeneration` Screen puts on `rtc.offer`, set in `deliver()` when such a message is delivered to the page.
  - `Bridge.send` and `Bridge.move` capture `offerGeneration` when the page calls (the actual `TD.send(json)` / `TD.move(kind, x, y, smooth)` API carries no generation), not inside the posted main-thread runnable, so a late runnable cannot borrow the new offer's generation. The audio page is unchanged: it has no viewer attachment and still sends while its host is open.
  - `Screen.serve(h, generation, m)` sends only when `mayServe` allows: attached host, open WebView, and the captured generation is the session's current one. Detach moves the session generation on and the next offer moves it on again, so after the same WebView is re-attached the old offer's `send`/`move` are refused until the new offer is delivered; then the current offer serves again.
- `android-tv/app/src/test/java/com/twindesk/tv/ViewerInputTest.kt`: serve table extended with stale-offer-after-re-attach rows for `send` and `move` (refused), current-offer rows for both (served), and detached rows with a current generation (refused). The playing (publish) rows and the detail rows are untouched.

No version bump. No push, merge, CI, signing, install or device use.

## What ran

From `android-tv/`, under the compile slot (`~/orca/tmp/twindesk-compile-slot`, taken and released by this lane, also on failure):

    ./gradlew :app:testDebugUnitTest --offline

Exit 0 (`BUILD SUCCESSFUL`), read from the run log. `TEST-com.twindesk.tv.ViewerInputTest.xml`: tests=4, failures=0, errors=0, skipped=0.

## Docs row (`docs/tests.md` not edited in this lane)

`docs/tests.md:346` still says "The Android TV app has no test tree". It now has `android-tv/app/src/test/java/com/twindesk/tv/ViewerInputTest.kt`, covering the viewer's pure input, attach, serve and publish policies — serve now including the stale-offer-after-re-attach rows above — run with `./gradlew :app:testDebugUnitTest` from `android-tv/`. The sentence about `altstore.json` stays.

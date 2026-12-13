# T9 receipt: TV About shows the version and the true build

- Branch: `t3/940cd6a0`
- Code commit: `b99a54f0fef2841932a96744695e68e2136db5c5`
- Head: the commit that adds this receipt on top of the code commit (`git log -1`).

## What changed

- `android-tv/app/src/main/java/com/twindesk/tv/AboutVersion.kt` (new): the pure display policy.
  `forkBuild(versionCode)` maps `100000 + build` (the range `100001..109999`) to the build and
  returns null for anything else, so an old TV code such as `30300` is never turned into a number.
  `lines(versionName, versionCode)` returns `Version <name>` and `Build <nnn>` (three-digit padding,
  as the other About screens) for each fact that is known, and no line for an unknown one.
- `android-tv/app/src/main/java/com/twindesk/tv/MainActivity.kt` (`about()`): reads the installed
  package's `versionName` and `versionCode` (`longVersionCode` on API 28+) and adds one TextView per
  line from `AboutVersion.lines`. It no longer shows an empty `Version `.
- `android-tv/app/src/test/java/com/twindesk/tv/AboutVersionTest.kt` (new): JUnit table test for
  both functions.

`Web.kt` and `ios/ForkBuild.xcconfig` were not touched; no version bump.

## Test

From `android-tv/`, under the shared compile slot (`~/orca/tmp/twindesk-compile-slot`):

```
./gradlew :app:testDebugUnitTest --offline
```

- Log: `~/orca/tmp/t9-tv-test-2.log`
- Gradle exit: **0** (`BUILD SUCCESSFUL`)
- `AboutVersionTest`: tests=2, failures=0, errors=0
- `ViewerInputTest`: tests=3, failures=0, errors=0

## Docs row (kept here, not added to docs/tests.md)

| TV About version | The marketing version and the true fork build are separate facts, and old metadata never becomes a build number | `100172` shows `Version 3.3.4` and `Build 172` (not `100172`); `100001` is `Build 001`, `109999` is `Build 9999`; `30300`, `100000`, `110000`, a negative code and no code show `Version 3.3.4` only; a missing or blank name shows the build only; neither shows no line | `android-tv/app/src/main/java/com/twindesk/tv/AboutVersion.kt` · `android-tv/app/src/main/java/com/twindesk/tv/MainActivity.kt` (about) · `android-tv/app/src/test/java/com/twindesk/tv/AboutVersionTest.kt` | unit (Kotlin JUnit, offline) | new |

## Notes

- `docs/tests.md` line 346 still says the Android TV app has no test tree. That was already stale
  (`ViewerInputTest` exists) and is left untouched as the task asked.
- The compile slot was free before the run and released after it; no other lock was cleared.

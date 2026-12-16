# TV About retest receipt

- Worktree: ~/orca/tmp/t3-tv-about (branch t3-tv-about)
- Base HEAD: c29b69c91c35a72ba59a476c4e3b06e6230c3e80
- Date: 2026-12-13

## Commands and exits

| Command | Exit |
|---|---|
| node mac/test/about-fork-link.js | 0 (`about-fork-link: ok`) |
| node shared/test/about-version.js | 0 (`about-version: ...`) |
| android-tv: ./gradlew :app:testDebugUnitTest --offline (under compile slot) | 0 (BUILD SUCCESSFUL; AboutVersionTest 2 tests, 0 failures; ViewerInputTest 4 tests, 0 failures) |

Compile slot: taken via `mkdir ~/orca/tmp/twindesk-compile-slot` before the Gradle
run, released with `rmdir` after it (also on failure via trap). Slot was free at
start and is released now.

## Runtime vs source facts

- ios/ForkBuild.xcconfig `CURRENT_PROJECT_VERSION = 168`; android-tv
  `versionCode = 100_000 + forkBuild` → 100168, `versionName = "3.3.4"`.
- TV About (MainActivity.about → AboutVersion.lines) renders exactly
  `Version 3.3.4` and `Build 168` as two separate lines; a code outside
  100001..109999 gets no build line (no guessing).
- Shared/Mac About (shared/about.js versionLine) renders `3.3.4 (168)`.
- Fork credited: TV About Source fact `github.com/alexfoxtm/TwinDesk`;
  shared LINKS.github `https://github.com/alexfoxtm/TwinDesk`. No upstream URL
  in either About surface.
- No drift between runtime and source facts.

## Doc drift (not changed)

- docs/tests.md line 349 says "The Android TV app has no test tree", but
  android-tv/app/src/test exists (AboutVersionTest.kt, ViewerInputTest.kt).
  Owner decides which side moves.

# Android / Android-TV version rules audit (lane H, round 1/3, read-only)

Head audited: worktree `t3-tv-android-audit` at `c29b69c9` (`local/release-168-integrated`);
coordinator HEAD `94eb6cd1` checked for the same lines — identical for every rule below.
No Gradle run, no devices, no installs. `grep`/`ls` only.

## Version rules (file:line)

- `ios/ForkBuild.xcconfig:4` — `CURRENT_PROJECT_VERSION = 168`. Single source of the fork build.
- `ios/ForkBuild.xcconfig:2` — comment states the rule: macOS/iOS use it as `CFBundleVersion`, Android adds 100000 for `versionCode`.
- `android/app/build.gradle.kts:9-14` — `forkBuild` parsed from `../ios/ForkBuild.xcconfig`, exactly one `CURRENT_PROJECT_VERSION = N` (1–9999) required.
- `android/app/build.gradle.kts:25` — `versionCode = 100_000 + forkBuild` → **100168** at build 168.
- `android/app/build.gradle.kts:26` — `versionName = "3.3.4"`.
- `android-tv/app/build.gradle.kts:23-28` — same `forkBuild` parse block as phone, duplicated.
- `android-tv/app/build.gradle.kts:37` — `versionCode = 100_000 + forkBuild` → **100168**; trailing comment notes monotonicity above the previous TV code (30300).
- `android-tv/app/build.gradle.kts:38` — `versionName = "3.3.4"`, same as phone.
- `docs/architecture.md:25` — documents the rule (versionName location + `100000 + forkBuild`).
- `AGENTS.md:32` (§1.2) and `AGENTS.md:124` (§2.4) — rule + release `3.3.4 (168)` / code `100168`.
- `mac/build-app.sh:75-76` — release guard: bundled phone APK must satisfy `versionCode == 100000 + FORK_BUILD` and `versionName == VER`, else the Mac build fails.
- `mac/test/install-readiness.js:18,38,54` — record expectation for the next build: Galaxy APK `100169` (build 169), Mac `169`; confirms the `100000 + build` counter convention rolls forward, no per-platform offset.
- `android-tv/app/src/main/java/com/twindesk/tv/AboutVersion.kt:3-14` — `FORK_BUILD_BASE = 100_000`; codes `100001..109999` map back to the fork build, anything else (old TV codes) yields no build line.

## Is the hardcoded 30300 fully gone?

Yes, as a build value. Remaining mentions are intentional, not version codes:

- `android-tv/app/build.gradle.kts:37` — comment only ("Monotonic above the previous TV code (30300)").
- `android-tv/app/src/test/java/com/twindesk/tv/AboutVersionTest.kt:20,38` — test vectors asserting `30300` (and bare `100000`) decode to *no* build. Desired coverage, not drift.
- `android/app/build.gradle.kts:24` — phone-side comment cites the last distributed phone code `30201`; `mac/test/fork-install.js:1006` stubs `30201` as a stale-APK fixture. Both intentional.
- `shared/test/inputlane-vectors.json:32` — `...030300...` is wire-protocol hex bytes, unrelated.

## NDK 29 requirement

- Declared in `android/app/build.gradle.kts:19` (`ndkVersion = "29.0.14206865"`) and pinned in `network/build.sh:16` (`android_ndk_version=29.0.14206865`), consumed via `ANDROID_NDK_HOME` in `network/build.sh:68-83`.
- `README.md:95` points at "the Android SDK and NDK versions declared by the project".
- Local toolchain satisfies it: `~/Library/Android/sdk/ndk/` contains `27.1.12297006`, **`29.0.14206865`**, `30.0.16248370` (`ls` only, no build run).
- TV declares **no** `ndkVersion` and has no `BuildEmbeddedNetwork` task — correct, not drift: it compiles copied phone Kotlin/OkHttp sources only and never invokes `network/build.sh`.

## Phone vs TV drift

None material. Both read the same `ForkBuild.xcconfig`, both compute `100_000 + forkBuild`, both `versionName "3.3.4"`, both `targetSdk 36` / `compileSdk 37` / Java 17. Known asymmetries, each justified:

1. `minSdk` differs (phone `29`, TV `24`) — platform targets, not version drift.
2. TV has no `ndkVersion` / no release-guard APK check in `mac/build-app.sh:60-78` — the Mac bundle ships only the phone full APK, so there is nothing to guard for TV.
3. `docs/architecture.md:25` names only `android/app/build.gradle.kts` for the version rule; TV follows the same rule but is undocumented there. Doc gap only.
4. TV About (`AboutVersion.kt`) derives the build from `versionCode`; phone exposes `FORK_BUILD` via `buildConfigField` (`android/app/build.gradle.kts:27`). Same base (100000), consistent display (TV pads to 3 digits per `ForkBuild.xcconfig:3` comment).

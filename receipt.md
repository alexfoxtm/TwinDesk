# Receipt

Branch `t3/e79d7eb8`, base `47c63740`.

| Use case | Rule | Expected, including the deny | Evidence | Type | Status |
|---|---|---|---|---|---|
| Phone update version | A fork build number is global and decides before the marketing version | On installed `3.3.4` build 172, `v3.3.5-1` is not offered (1 <= 172) even though 3.3.5 sorts above 3.3.4, while `v3.3.4-173` is. `v3.3.4-171` and `v3.3.4-172` are not; `v3.3.3-200` is (build 200 > 172, the build being global); a bare `v3.3.4` is not. Marketing orders only tags with the same build. A tag without a build still compares by marketing version | `android/app/src/main/java/com/twindesk/android/Updates.kt` · `android/app/src/test/java/com/twindesk/android/UpdatesReleaseTest.kt` | unit (local fake JSON, no network) | new |
| Fork release tag | A fork build tag is exactly `v<major>.<minor>.<patch>-<build>`, digits only, no trailing text | `v3.3.4-173` is read. `v3.3.4-173x`, `v3.3.4-173.1`, `3.3.4-173` (no v), `v3.3.4-173 extra`, `v3.3.4-173 `, `V3.3.4-173`, `v3.3.4.1-173` and `v3.3.4-173-full` are not a release. A marketing-only tag and `v3.3.4-beta.1` still parse | `Updates.kt` · `UpdatesReleaseTest.kt` | unit (local fake JSON, no network) | new |
| Phone update APK | The APK is the exact phone asset of that tag, target and variant | From tag `v3.3.4-173`, Standard takes only `TwinDesk-3.3.4.apk` and Full only `TwinDesk-3.3.4-full.apk`, each from `.../download/v3.3.4-173/`. An asset from another tag, repository or host, another version's name, the TV app, the other variant, `TwinDesk-3.3.4-fullest.apk`, or a size that is not a positive whole number is refused. A missing size stays 0 | `Updates.kt` · `UpdatesReleaseTest.kt` · `UpdatesApkTest.kt` · `ApkPickTest.kt` | unit (local fake JSON, no network) | new |

No `docs/tests.md` row became false: the phone asset rows still say Standard and Full keep their own APK and never the TV one.

Tests, from `android/` under the compile slot:

- `./gradlew :app:testFullDebugUnitTest --tests '*Updates*' --offline` -> exit 0 (`BUILD SUCCESSFUL`); `UpdatesApkTest` 3/3, `UpdatesReleaseTest` 5/5, 0 failures.
- `./gradlew :app:testFullDebugUnitTest --tests '*Updates*' --tests '*ApkPick*' --offline` -> exit 0 (`BUILD SUCCESSFUL`); `ApkPickTest` 5/5, 0 failures (it compiled but the brief's filter does not select it).

The compile slot was taken before each run (30 s retry) and released after it, including the first run, which failed on a stale `pickApk` call in `ApkPickTest` and was fixed.

# Receipt

Branch `t3/48a352cf`, base `77b8ac40`.

| Use case | Rule | Expected, including the deny | Evidence | Type | Status |
|---|---|---|---|---|---|
| Phone update version | A fork tag's numeric suffix is the build, compared with the installed build | On installed `3.3.4` build 172, `v3.3.4-171` and `v3.3.4-172` are not offered and `v3.3.4-173` is. A bare `v3.3.4` is not, while `v3.3.5-1` is and `v3.3.3-200` is not. Without the installed build, `3.3.4-171` would look newer than `3.3.4`. From one fake release listing, Standard takes `TwinDesk-3.3.4.apk`, Full takes `TwinDesk-3.3.4-full.apk`, and neither takes `TwinDesk-TV-3.3.4.apk`. A tag with no version is not a release | `android/app/src/main/java/com/twindesk/android/Updates.kt` · `android/app/src/test/java/com/twindesk/android/UpdatesReleaseTest.kt` | unit (local fake JSON, no network) | new |

Test, from `android/`: `./gradlew :app:testFullDebugUnitTest --tests '*Updates*' --offline` → exit 0 (`BUILD SUCCESSFUL`); `UpdatesApkTest` 2/2 and `UpdatesReleaseTest` 4/4, 0 failures.

The first run of that exact command failed in `compileFullDebugKotlin` with a Kotlin compiler `OutOfMemoryError` (the repo's Gradle heap is 3g). The passing run added `-Dkotlin.daemon.jvmargs=-Xmx8g`; no repository setting was changed.

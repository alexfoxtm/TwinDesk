# Toolchain pins receipt

- branch: `t3/f9a6915a`
- head: `70442c080d3e3d6419427d0a2ef001b8a4aa3fa0` (the commit that adds the check; this receipt is the commit after it)
- file: `shared/test/toolchain-pins.js`

## What it asserts

Parses the real declarations and checks them against each other: `android` and `android-tv`
`build.gradle.kts` (AGP, Kotlin/Compose plugin), both `gradle-wrapper.properties` (distribution
and `distributionSha256Sum`), `android/app` and `android-tv/app` (compileSdk, NDK, minSdk,
targetSdk), `.node-version`, `network/go.mod`, and the CI pins readable as text in
`.github/workflows/*.yml` (`java-version`, `node-version`, `node-version-file`, `go-version-file`,
the `sdkmanager` line).

- Every pin is labelled `exact` or `semver`. A bare major (`22`, `21`) or a range is semver and is
  reported but never compared for equality. A fully specified pin (`22.24.0`, `29.0.14206865`,
  `9.4.1`) is exact, and all exact pins with the same name must agree.
- `android-37` and `android-37.0` normalize to the same API level (`android-37`) and are compared
  as that alias, not as strings.
- A declared checksum must be 64 lowercase hex and match the published `gradle-9.8.1-bin.zip`
  digest. An absent checksum is a warning line, not a failure.
- `--self-test` writes synthetic fixture trees (fake gradle, yml and `.node-version` content) and
  asserts the exits below.

## Exits (read from the logs)

| Run | Exit |
|---|---|
| `node shared/test/toolchain-pins.js` (real tree) | 0 |
| `node shared/test/toolchain-pins.js --self-test` | 0 |
| fixture `base` | 0 |
| fixture `exact-pin-mismatch` | 1 |
| fixture `semver-floating` | 0 |
| fixture `sku-alias` | 0 |
| fixture `checksum-mismatch` | 1 |
| fixture `checksum-malformed` | 1 |
| fixture `checksum-absent` | 0 |

## Docs row (not added to docs/tests.md)

| Use case | Rule | Expected, including the deny | Evidence | Type | Status |
|---|---|---|---|---|---|
| Toolchain pins | The toolchains declared across Gradle, Android, Node, Go and CI agree | The AGP, Kotlin, Gradle distribution and checksum, compileSdk/platform, NDK, Node, Go and CI pins parse from the real files and agree. android-37 and android-37.0 normalize to one API level. A mismatched exact pin fails, a floating major stays semver and is not compared as exact, a bad or short checksum fails, and an absent checksum is only a warning | `shared/test/toolchain-pins.js` | unit (Node, synthetic fixtures) | existing |

# Release-matrix validator receipt

- Worktree: `~/orca/tmp/t3-release-matrix`
- Branch: `t3-release-matrix`
- Base: `c29b69c91c35a72ba59a476c4e3b06e6230c3e80` (`local/release-168-integrated`)
- Work head: `af17a9bd` (this receipt is the only change after it)
- Read-only: no build, sign, stage, install, tag, push or release. No version or routing file changed.

## Version sources (file:line)

| Source | Line | Value |
|---|---|---|
| `mac/package.json` | 4 | `"version": "3.3.4"` |
| `ios/project.yml` | 14 | `MARKETING_VERSION: "3.3.4"` |
| `ios/ForkBuild.xcconfig` | 4 | `CURRENT_PROJECT_VERSION = 168` |
| `android/app/build.gradle.kts` | 25, 26 | `versionCode = 100_000 + forkBuild` (100168), `versionName = "3.3.4"` |
| `android-tv/app/build.gradle.kts` | 37, 38 | `versionCode = 100_000 + forkBuild` (100168), `versionName = "3.3.4"` |
| `shared/about.js` | 52, 63 | `forkBuild()` and `versionLine()` render `3.3.4 (168)`; they are not a source |
| `web/` | `web/sw.js:11` | no version constant; `twindesk-shell-v1` is a cache name |
| `altstore.json` | 33, 34 | latest entry `version 3.3.4`, `buildVersion 126` (older entries at 42, 43 and 51, 52) |

`altstore.json` still records the upstream IPA (build 126, upstream URLs), below the fork's 168. It is distribution metadata, not a shipped target, so the validator does not gate on it; the owner should decide whether it moves.

## Validator

`tools/build/release-matrix.sh <commit> <record> [--artifacts DIR]` is a dry run. It reads the sources with `git show` and the record, and refuses:

1. A shipped platform with no row, or a row whose platform has no source at that commit. Web is checked only when a row declares it.
2. A user-visible version that differs between platforms, or from the record's `version`.
3. A native build id that differs from the sources (Apple = `forkBuild`, Android = `100000 + forkBuild`, and the gradle `versionCode` must be exactly `100_000 + forkBuild`), that duplicates another target in its id space, that gives one target two ids, or that is not above the record's `previous` build for its id space.
4. A signing identity that is not the platform's: `apple-development:86RNYWFF97:5H4D7574Z4` for Mac and iOS, `android-debug` for Android and Android TV, `none` for web.
5. A missing artifact, a malformed digest, or a sha256 that differs from the record.

It accepts distinct valid counters: Apple 168 with Android 100168, and Apple 169 with Android 100169.

## Record

`tools/build/release-matrix.record` maps commit `c29b69c9`, version 3.3.4, previous builds 167 / 100167, and one row per artifact: Mac arm64 and x64 DMGs, the IPA, the standard and full phone APKs, the TV APK, with the expected signer and native id. Web is a commented example. Digests are `sha256:PENDING` because nothing was built or signed here; the validator refuses them until staging fills them in.

## Fixtures and exits

`bash tools/build/release-matrix.test.sh` (also under `/bin/bash` 3.2):

```
accepted (exit 0): valid matrix; distinct Apple 168 and Android 100168 counters; web included
refused (exit 1): shipped platform android-tv missing from the matrix -- missing platform in the matrix: android-tv
refused (exit 1): iPhone user-visible version differs from the Mac -- ios version 3.3.5 differs from 3.3.4
accepted (exit 0): distinct valid counters accepted: iOS 169 and Android 100169
refused (exit 1): duplicate build in one id space: TV shares the phone app id -- duplicate build 100168 in io.github.alexfoxtm.twindesk.android: android and android-tv
refused (exit 1): artifact digest differs from the record -- ios: digest mismatch for ios/dist/TwinDesk.ipa: record sha256:0000000000000000000000000000000000000000000000000000000000000000, file sha256:8e98d08544b03fad70290032b18eb52b028aa26e36bed413889357313e80c827
refused (exit 1): Android TV signed as Apple -- android-tv: signing identity apple-development:86RNYWFF97:5H4D7574Z4, expected android-debug for android-tv
refused (exit 1): iOS build is not above the previous release -- ios: build 168 is not above the previous apple-ios build 168
release matrix fixtures passed
```

The gate is not wired into CI (`test.yml` is routing); `docs/tests.md` records it as a new row.

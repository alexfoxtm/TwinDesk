# Receipt: release record v3 against the hardened matrix validator (lane AA, writer, round 3/3)

- Worktree: `~/orca/tmp/t3-record-v3`
- Branch: `t3-record-v3`, from `23350a9f` (`Record the release-matrix hardening round`, after `71ad2de5`)
- Files: `tools/build/release-matrix.record.v3` (new), `receipt.md`
- The validator `tools/build/release-matrix.sh` and its test are unchanged.
- Read-only: no push, no build, no sign, no install, no device, no tag, no release.

## What changed from round 2 (t3-record-v2, 4018d51a)

The record now declares `commit 02f18b07` (`Add the round-4 integration receipt: merge
table, exits, unresolved`), the commit lane t3-tv-apk built its TV APK from, and the
mandatory `android-tv` row is filled:

| Row field | Value |
|---|---|
| artifact | `tmp/t3-tv-apk/android-tv/app/build/outputs/apk/debug/app-debug.apk` |
| digest | `sha256:69b9fe1ea8dccafcc49dbd65d23ea88d21a006ade131dcbaf812499a4fa03199` |
| signer | `android-debug` (debug-signed: `apksigner` reports `CN=Android Debug`) |
| id space | `com.twindesk.tv` |
| native build | `100168` (`aapt`: `versionCode='100168' versionName='3.3.4'`, package `com.twindesk.tv`) |

The artifacts root is `~/orca`, so every row is a plain relative path: the Mac, iOS and
phone artifacts under `workspaces/twindesk-168/`, the TV APK under `tmp/t3-tv-apk/`.
Nothing was copied or staged.

## Runs

`bash tools/build/release-matrix.sh 02f18b07 tools/build/release-matrix.record.v3 --artifacts ~/orca`

```
release matrix OK: 3.3.4 at 02f18b075f45a8d6462c9738120566d9a0856553
  mac        mac-app    build 168    apple-development:86RNYWFF97:5H4D7574Z4 cdhash:609ab476495feaff401601bc0d8a8eb0f239c8d3
  ios        ios-app    build 168    apple-development:86RNYWFF97:5H4D7574Z4 cdhash:c0b70d54c485f87eb3307af60f0cdf6e629ce868
  android    galaxy-apk build 100168 android-debug                          sha256:11aaf61a18aaad92c20eb5cacac2b767909f7952ef88b3cecbe8022acc56f2c3
  android-tv tv-apk     build 100168 android-debug                          sha256:69b9fe1ea8dccafcc49dbd65d23ea88d21a006ade131dcbaf812499a4fa03199
```

Validator exit: **0**. No row fails next: **ALL-GREEN**.

`bash tools/build/release-matrix.test.sh` -> `release matrix fixtures passed`, exit 0
(17 fixtures: 5 accepted, 12 refused).

## Observed, not changed

- The record's header names the Android id spaces as the package ids
  (`io.github.alexfoxtm.twindesk.android`, `com.twindesk.tv`), but its `previous` lines use
  `android-phone` and `android-tv`. The validator compares those strings exactly, so the
  monotonic floor currently binds only the Apple rows. The owner decides whether to rename
  the `previous` labels.
- The 170 IPA stays outside this record (build 170 vs 168, and unsigned).

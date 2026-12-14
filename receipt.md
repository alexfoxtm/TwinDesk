# Receipt: release-matrix record for build 172 (SubQ writer, round 1/3)

- Worktree: `~/orca/tmp/t3-record-172`
- Branch: `t3-record-172`, from `23350a9f` (hardened validator head)
- Record commit: `f329ecf12f3bfe43077eeb46578d91105a830e04` = `962b448f` + the bump (`ios/ForkBuild.xcconfig` 168 -> 172)
- Files: `tools/build/release-matrix-172.record` (new) and this receipt
- Read-only: no push, no sign, no install, no device, no tag, no release

## Artifacts

Digests were re-read from the staged files here, not copied from the staging receipt.

| Artifact | Staged path | Digest / identity |
|---|---|---|
| Mac app | `mac/dist/TwinDesk Fork.app` | `cdhash:4be902eb298c02a3b3467a072d70cca9ef32334a`; Apple Development 86RNYWFF97, team 5H4D7574Z4; 3.3.4 (172) |
| DMG (arm64) | `mac/dist/TwinDesk-Fork-3.3.4-arm64.dmg` | `sha256:377758b96452f1368490e600a6d1eeba8e37a53d2a84951b2e8abc68388ba5ea` |
| Phone APK (full) | `android/dist/twindesk-full-3.3.4-f329ecf1-full.apk` | `sha256:9610c3f204ac1d5cc7d8c6b12fafe27da2c324a9a4c7846bd80061b0e88f93ca`; versionCode 100172, versionName 3.3.4 |
| iOS IPA | `~/orca/tmp/t3-stage-172-receipt/artifacts/ios/TwinDesk.ipa` | `sha256:f921bb39b7136f48f23e89db2d58d599d7268249d8f769ac2fb80fea71f51abe`; unsigned (no `_CodeSignature` entries), build 172 |

The first three are in `~/Projects/mj/bobo-audio/twindesk-build`.

## Validator

Artifacts mirror: `~/orca/tmp/t3-record-172-artifacts` symlinks the staged `mac/dist`, `android/dist` and `artifacts/ios`.

```
$ bash tools/build/release-matrix.sh f329ecf12f3bfe43077eeb46578d91105a830e04 \
    tools/build/release-matrix-172.record --artifacts ~/orca/tmp/t3-record-172-artifacts
release-matrix: android-tv: digest is not recorded yet
(exit 1)
```

The four staged rows pass (bundle CDHash through `codesign -dvvv`, DMG, IPA and APK sha256). The TV APK is the only `sha256:PENDING` row and is the first refusal.

Fixtures at the same head: `bash tools/build/release-matrix.test.sh` -> exit 0, `release matrix fixtures passed`.

## Gaps

- The Android TV APK was not staged in this lane; its row stays `sha256:PENDING`, which the validator refuses.
- The standard phone APK and the x64 DMG were not staged; only the full APK and the arm64 DMG are recorded.
- The staged IPA is unsigned. It must be signed with 86RNYWFF97 and its digest re-recorded before release.

Committed on `t3-record-172`; not pushed.

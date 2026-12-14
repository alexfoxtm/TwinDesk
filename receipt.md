# Receipt: release-matrix record for build 172 (SubQ writer, round 1/3)

- Worktree: `~/orca/tmp/t3-record-final`, branch `t3-record-final`, from `23350a9f` (hardened validator head)
- Recorded commit: `85945786b93e8fe498da81830fc4fd22c072b0b0` = `2612912e` + `build: bump fork build counter to 172`
- Files: `tools/build/release-matrix-172.record` (new) and this receipt
- Read-only otherwise: no push, no sign, no install, no device, no tag, no release

## Verification status: UNVERIFIED

The independent verify lane has published no MATCH for the staged-172 artifacts in
`~/orca/tmp`. The only files carrying these digests are the staging lane's own receipt
(`~/orca/tmp/t3-stage-172-final-receipt`). I re-hashed every artifact from the staged
files and the values agree with that receipt, but that is self-consistency, not
independent verification.

Exact gap: no verify-lane MATCH publication exists in `~/orca/tmp` for the staged-172
artifacts.

## Digests (staging lane, UNVERIFIED)

Artifacts are in `~/Projects/mj/bobo-audio/twindesk-build`; the mirror
`~/orca/tmp/t3-record-final-artifacts` symlinks `mac/dist`, `android/dist`,
`android-tv/dist` and `ios/dist`.

| Artifact | Path | Digest / identity | Version, signature |
|---|---|---|---|
| Mac app | `mac/dist/TwinDesk Fork.app` | `cdhash:cd4a9ac5bfb15315f210b1b1210adf30559b06d1` | 3.3.4 (172); Apple Development 86RNYWFF97, team 5H4D7574Z4 |
| DMG (arm64) | `mac/dist/TwinDesk-Fork-3.3.4-arm64.dmg` | `sha256:ca24e051fff1f42e4ba782e167a160c999e0ef1bc416299038a092471bc2b51e` | unsigned container |
| Phone APK | `android/dist/TwinDesk-3.3.4.apk` | `sha256:6906729be8b1932d65db7736379562af4ad5df9c75c02f72b34ec77278da2340` | 3.3.4 (100172); android-debug |
| Phone APK full | `android/dist/TwinDesk-3.3.4-full.apk` | `sha256:4cd4b152599f097e80e7d07bee41538ad4f41723cf85131732fea8b10e57f5cf` | 3.3.4 (100172); android-debug |
| TV APK | `android-tv/dist/TwinDesk-TV-3.3.4.apk` | `sha256:9718db98c9e94c2365a889f586bef9939dfcc73d48b5fdcc9ee11bc041fb4214` | 3.3.4 (100172); android-debug |
| iOS IPA | `ios/dist/TwinDesk.ipa` | `sha256:c8b4a345c3b3e6b8196a5759fc3432bdc48c39b717629a819d43531838890136` | 3.3.4 (172); unsigned (no `_CodeSignature` entries) |

## Validator

```
$ bash tools/build/release-matrix.sh 85945786b93e8fe498da81830fc4fd22c072b0b0 \
    tools/build/release-matrix-172.record --artifacts ~/orca/tmp/t3-record-final-artifacts
release matrix OK: 3.3.4 at 85945786b93e8fe498da81830fc4fd22c072b0b0
  mac        mac        build 172    apple-development:86RNYWFF97:5H4D7574Z4 cdhash:cd4a9ac5bfb15315f210b1b1210adf30559b06d1
  mac        mac        build 172    apple-development:86RNYWFF97:5H4D7574Z4 sha256:ca24e051fff1f42e4ba782e167a160c999e0ef1bc416299038a092471bc2b51e
  ios        ios        build 172    apple-development:86RNYWFF97:5H4D7574Z4 sha256:c8b4a345c3b3e6b8196a5759fc3432bdc48c39b717629a819d43531838890136
  android    android    build 100172 android-debug                          sha256:6906729be8b1932d65db7736379562af4ad5df9c75c02f72b34ec77278da2340
  android    android    build 100172 android-debug                          sha256:4cd4b152599f097e80e7d07bee41538ad4f41723cf85131732fea8b10e57f5cf
  android-tv android-tv build 100172 android-debug                          sha256:9718db98c9e94c2365a889f586bef9939dfcc73d48b5fdcc9ee11bc041fb4214
(exit 0)
```

ALL-GREEN: every row matches the staged files and the version sources at `85945786`.
That proves record/file agreement, not independent verification of the digests.

Fixtures at the same head: `bash tools/build/release-matrix.test.sh` -> exit 0,
`release matrix fixtures passed`.

## Gaps

- No verify-lane MATCH: all six digests are UNVERIFIED. Do not tag or release from this record until the verify lane confirms them.
- The staged IPA is unsigned. It must be signed with 86RNYWFF97 and its digest re-recorded before release.
- The x64 DMG is not staged; the record carries the arm64 DMG only.

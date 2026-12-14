# Receipt: release-matrix record for build 172 (SubQ writer, round 1/3, verification follow-up)

- Worktree: `~/orca/tmp/t3-record-verified`, branch `t3-record-verified`, from `9f00d725`
  (the record draft that left all six digests UNVERIFIED)
- Recorded commit: `85945786b93e8fe498da81830fc4fd22c072b0b0` = `2612912e` + `build: bump fork build counter to 172`
- Files: `tools/build/release-matrix-172.record` (comment flipped to VERIFIED) and this receipt
- Read-only otherwise: no push, no sign, no install, no device, no tag, no release

## Verification status: VERIFIED

Round 1/3 recorded the staging lane's values as UNVERIFIED because no independent
publication existed yet. Three independent confirmations now agree, per artifact:

1. **Verify lane `t3-verify-172-final`** (read-only delegated T3 task, no head of its own):
   all MATCH at route head `85945786` for the Mac CDHash, the Mac bundle-tree digest, the
   DMG, both phone APKs, the TV APK and the IPA; `codesign -dvvv` Apple Development
   `86RNYWFF97` team `5H4D7574Z4` 3.3.4 (172); `aapt` all three APKs `versionCode 100172`;
   IPA app + Share + Broadcast all 3.3.4 (172), unsigned; the Mac app's bundled
   `twindesk-android-full.apk` byte-identical to the full APK.
2. **Coordinator shell recompute**: DMG `ca24e051`, APK `6906729b` / `4cd4b152`, TV
   `9718db98`, IPA `c8b4a345`, Mac CDHash `cd4a9ac5` team `5H4D7574Z4`, APK `100172`.
3. **IPA coverage lane**: all three bundles (app, Share, Broadcast) are covered; their
   team provisioning profiles expire 2026-12-19.

This worktree re-hashed all five files and read the Mac CDHash itself: every value
matches the record (the validator run below re-checks them against the staged files).

## Digests (verified)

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

Re-run after the comment edit:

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

ALL-GREEN: every row matches the staged files and the version sources at `85945786`,
now backed by the independent confirmation above.

Fixtures at the same head: `bash tools/build/release-matrix.test.sh` -> exit 0,
`release matrix fixtures passed`.

## Gaps

- The staged IPA is unsigned. It must be signed with 86RNYWFF97 and its digest
  re-recorded before release.
- The x64 DMG is not staged; the record carries the arm64 DMG only.
- The verify lane has no branch head of its own; its report is a delegated T3 task at
  route head `85945786`.

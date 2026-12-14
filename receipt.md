# Receipt: release-matrix record for build 172 (SubQ writer, round 1/3, IPA digest correction)

- Worktree: `~/orca/tmp/t3-record-ipa`, branch `t3-record-ipa`, from `927aa508`
  (the verified record that named the route-built IPA)
- Recorded commit: `85945786b93e8fe498da81830fc4fd22c072b0b0` = `2612912e` + `build: bump fork build counter to 172`
- Files: `tools/build/release-matrix-172.record` (IPA row digest and note) and this receipt
- Read-only otherwise: no push, no sign, no install, no device, no tag, no release

## Verification status: VERIFIED

Three independent confirmations agree, per artifact (recorded in the previous round):

1. **Verify lane `t3-verify-172-final`** (read-only delegated T3 task, no head of its own):
   all MATCH at route head `85945786` for the Mac CDHash, the Mac bundle-tree digest, the
   DMG, both phone APKs, the TV APK and the IPA; `codesign -dvvv` Apple Development
   `86RNYWFF97` team `5H4D7574Z4` 3.3.4 (172); `aapt` all three APKs `versionCode 100172`;
   IPA app + Share + Broadcast all 3.3.4 (172), unsigned; the Mac app's bundled
   `twindesk-android-full.apk` byte-identical to the full APK. The IPA it matched was the
   route-built copy `c8b4a345`, superseded below.
2. **Coordinator shell recompute**: DMG `ca24e051`, APK `6906729b` / `4cd4b152`, TV
   `9718db98`, IPA `c8b4a345` (route copy), Mac CDHash `cd4a9ac5` team `5H4D7574Z4`,
   APK `100172`.
3. **IPA coverage lane**: all three bundles (app, Share, Broadcast) are covered; their
   team provisioning profiles expire 2026-12-19.

## IPA digest correction

The IPA row named `ios/dist/TwinDesk.ipa` in the build tree, `c8b4a345`. The IPA that
actually reached Duo/iPad is the copy `mac/scripts/stage-ios-ipa.sh` rebuilt and staged for
developer mode, `2f2885c0`. Its stamp records `sha256=2f2885c0…`, `ios=7c90cf8e`,
`web=f70ab624`, `network=d91c3020`, `version=3.3.4`; it was built from `9db270e0`.

`9db270e0` and the record commit `85945786` share parent `2612912e` and tree `37410ff4`
(ios tree `7c90cf8e`), so the delivered IPA and the record are the same release source.
IPA builds are not byte-reproducible, so their digests differ. Both copies are build 172,
version 3.3.4, unsigned (zero `_CodeSignature` entries). The row now names the delivered
copy; the route copy is superseded.

This round re-hashed the delivered file (matches its stamp) and ran
`node mac/ios-developer-sign.js --verify '<ipa>' --expect-build 172` on both copies:
exit 0, app `io.github.alexfoxtm.twindesk.ios` 3.3.4 (172), with Share and Broadcast
inventoried at the same build.

## Where the IPA copies live

Three TwinDesk IPA copies exist on this Mac; only the first was delivered.

| Copy | Path | sha256 | Provenance |
|---|---|---|---|
| Delivered (developer-mode staged) | `~/Library/Application Support/io.github.alexfoxtm.twindesk/ios-developer/TwinDesk.ipa` + `.stamp` | `2f2885c0…` | rebuilt by `mac/scripts/stage-ios-ipa.sh` from `9db270e0`; stamp `ios=7c90cf8e` |
| Route-built (superseded) | `~/Projects/mj/bobo-audio/twindesk-build/ios/dist/TwinDesk.ipa` | `c8b4a345…` | built at route head `85945786`; `~/orca/tmp/t3-record-final-artifacts/ios/dist` still symlinks here |
| Earlier staging receipt (stale) | `~/orca/tmp/t3-stage-172-receipt/artifacts/ios/TwinDesk.ipa` + `.stamp` | `f921bb39…` | stamp `ios=5e9a3a43`, an earlier ios tree, not the release tree |

A `find ~/orca ~/Projects/mj/bobo-audio -name '*.ipa'` found these plus an unrelated
`AppShare.ipa`.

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
| iOS IPA | delivered: `…/ios-developer/TwinDesk.ipa` (record path `ios/dist/TwinDesk.ipa`) | `sha256:2f2885c08c132435b25fdd8c46621a658a44da1c0210d63f20a7065295237809` | 3.3.4 (172); unsigned (no `_CodeSignature` entries) |

## Validator

The existing mirror's `ios/dist` still points at the superseded route copy, so the view
below points `ios/dist` at the delivered copy (the other dists are the mirror's own
targets). Re-run after the record edit:

```
$ VIEW=$(mktemp -d); mkdir -p "$VIEW"/{mac,ios,android,android-tv}
$ ln -s ~/Projects/mj/bobo-audio/twindesk-build/mac/dist "$VIEW/mac/dist"          # and android, android-tv
$ ln -s "$HOME/Library/Application Support/io.github.alexfoxtm.twindesk/ios-developer" "$VIEW/ios/dist"
$ bash tools/build/release-matrix.sh 85945786b93e8fe498da81830fc4fd22c072b0b0 \
    tools/build/release-matrix-172.record --artifacts "$VIEW"
release matrix OK: 3.3.4 at 85945786b93e8fe498da81830fc4fd22c072b0b0
  mac        mac        build 172    apple-development:86RNYWFF97:5H4D7574Z4 cdhash:cd4a9ac5bfb15315f210b1b1210adf30559b06d1
  mac        mac        build 172    apple-development:86RNYWFF97:5H4D7574Z4 sha256:ca24e051fff1f42e4ba782e167a160c999e0ef1bc416299038a092471bc2b51e
  ios        ios        build 172    apple-development:86RNYWFF97:5H4D7574Z4 sha256:2f2885c08c132435b25fdd8c46621a658a44da1c0210d63f20a7065295237809
  android    android    build 100172 android-debug                          sha256:6906729be8b1932d65db7736379562af4ad5df9c75c02f72b34ec77278da2340
  android    android    build 100172 android-debug                          sha256:4cd4b152599f097e80e7d07bee41538ad4f41723cf85131732fea8b10e57f5cf
  android-tv android-tv build 100172 android-debug                          sha256:9718db98c9e94c2365a889f586bef9939dfcc73d48b5fdcc9ee11bc041fb4214
(exit 0)
```

ALL-GREEN: every row matches the files above and the version sources at `85945786`.

Against the stale mirror the same command refuses, as it should:

```
release-matrix: ios: digest mismatch for ios/dist/TwinDesk.ipa: record sha256:2f2885c0…, file sha256:c8b4a345…
```

Fixtures at the same head: `bash tools/build/release-matrix.test.sh` -> exit 0,
`release matrix fixtures passed`.

## Gaps

- The delivered IPA is unsigned. It must be signed with 86RNYWFF97 and its digest
  re-recorded before release.
- The x64 DMG is not staged; the record carries the arm64 DMG only.
- The verify lane has no branch head of its own; its report is a delegated T3 task at
  route head `85945786`.
- `~/orca/tmp/t3-record-final-artifacts/ios/dist` still symlinks the superseded route
  copy; point it at the delivered IPA (or use the view above) before re-validating.

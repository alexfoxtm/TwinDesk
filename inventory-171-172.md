# Local 171/172 candidate artifact inventory

Read-only inventory, 2026-12-14. Worktree `~/orca/tmp/t3-candidate-inventory`
(branch `t3-candidate-inventory`, from `local/release-168-integrated` at `c29b69c9`).
Nothing was built, signed, installed, pushed, or run on a device.

Search roots: `~/orca/workspaces`, `~/orca/tmp`,
`~/Projects/mj/bobo-audio/twindesk-build` (the build route), plus QA bundles.
Method: `find`/`mdfind` by name and artifact extension, `shasum -a 256`,
`plutil` and `codesign` on Mac/iOS products, `aapt2`/`apksigner` on APKs.
No DMG exists in any root.

## 1. The 171 set (the only 171/172 binaries on disk)

All three were produced 2026-12-13 16:20-16:24 from the build-route checkout while
it was at commit `5e4cdc72` (`git reflog`: `5e4cdc72` merged at 16:20:32; next merge
`d9ddfa78` at 16:38:43). `ios/ForkBuild.xcconfig` then read 171; it reads 172 now.
No artifact embeds its commit. The APK names it; the Mac app and IPA are attributed
by the build log and the reflog window.

### Mac app - signed

- Path: `~/Projects/mj/bobo-audio/twindesk-build/mac/dist/TwinDesk Fork.app`
- Size: 387 MB (`du -sh`)
- Version/build: `CFBundleShortVersionString 3.3.4`, `CFBundleVersion 171`
  (bundle id `io.github.alexfoxtm.twindesk`)
- Signature: signed, `Apple Development: masterjey@gmail.com (86RNYWFF97)`,
  team `5H4D7574Z4`, `CDHash=9c4466d09de3822ba9e830f309fb9a2f2c2c594a`; the install
  log prints `mac: signature ok`.
- Bundled APK: `Contents/Resources/app/mac/vendor/twindesk-android-full.apk`,
  sha256 `ab60eb5dabe4cc03f62c8aa5366e2d37f9198f883255cf904c6005774797a91d`
  (matches the 171 APK below)
- Build log: `mac/dist/fork-install-5e4cdc72-20261213-162047.log` (ends with
  `install: skipped (--no-install)`)

### iOS IPA - unsigned

- Path: `~/Projects/mj/bobo-audio/twindesk-build/ios/dist/TwinDesk.ipa`
- Size: 12,850,476 bytes
- sha256: `124376454346709ea68b4393f621b5863dfb0134a093fb44d4631bdacfc57546`
- Version/build: `3.3.4` (171), bundle `io.github.alexfoxtm.twindesk.ios`
- Signature: **unsigned**. `codesign` says `code object is not signed at all`;
  the archive has no `_CodeSignature` and no `embedded.mobileprovision`.
- Staged from: not recorded in the IPA; same `5e4cdc72` checkout window as above.

### Android APK - signed (debug key)

- Path: `~/Projects/mj/bobo-audio/twindesk-build/android/dist/twindesk-full-3.3.4-5e4cdc72-full.apk`
- Size: 45,088,936 bytes
- sha256: `ab60eb5dabe4cc03f62c8aa5366e2d37f9198f883255cf904c6005774797a91d`
- Version: `versionCode 100171`, `versionName 3.3.4`, package
  `io.github.alexfoxtm.twindesk.android`
- Signature: APK Signature Scheme v2, certificate DN `C=US, O=Android, CN=Android Debug`,
  cert sha256 `179ea8d4f15f09f0d591fa2702026f8f85282e6ad19bffaece759de38fa17a88`
  (same key as the 168 rollback APK and the 169 APK bundled in the previous Mac app,
  so it is update-compatible with the installed 169 despite not being a release key)
- Staged from: `5e4cdc72` (filename and build log)

### 171-related non-artifacts

- `~/Projects/mj/bobo-audio/twindesk-build/android/app/build/outputs/apk/full/release/app-full-release.apk`
  is the same bytes as the 171 APK (`ab60eb5d...`); the Gradle debug outputs
  (`full/debug`, `standard/debug`, 15:17) and the TV debug APK are `100169`, not 171/172.

- `~/orca/tmp/twindesk-net-cache-171-ios.ZuFLHP` - iOS network build cache only.
- `~/orca/tmp/t3-rollback-171.record.tsv` - rollback record; it lists the 168 Mac/iOS
  apps, the 168 APK and the 170 IPA, and **no 171 artifact**.
- `~/orca/workspaces/twindesk-168/rollout/ROLLOUT-171-Mac-Galaxy.md` - rollout receipt
  that records the same 171 Mac app and IPA paths and hashes.

## 2. 172 - no artifacts

- The version is staged, not built: commit `761a5db3` "Stage local test candidate build 172"
  set `ios/ForkBuild.xcconfig` to `CURRENT_PROJECT_VERSION = 172`.
- Both `~/Projects/mj/bobo-audio/twindesk-build` and `~/orca/tmp/twindesk-build-169`
  read 172 and have clean config files at that commit.
- `~/orca/tmp/twindesk-build-169` (HEAD `c9c9820a`, a merge of
  `local/release-168-integrated`) has empty `mac/dist`, `ios/dist`, `android/dist`
  and `android-tv/dist`.
- No 172-named file exists in any search root; no DMG exists at all.

## 3. Adjacent artifacts (not 171/172, for context)

| Artifact | Path | Size | Version | sha256 / CDHash | Signature |
|---|---|---|---|---|---|
| 170 IPA | `~/orca/workspaces/twindesk-168/artifacts/TwinDesk-170-ee986136.ipa` | 12,850,474 B | 3.3.4 (170) | sha256 `fcdf38ac4fc13f4ccc6c073a8c310068d1bd77a55aa18b52fcf8da8e158ec6dd` | unsigned |
| 169 Mac app | `~/Projects/mj/bobo-audio/twindesk-build/mac/dist/previous-before-5e4cdc72/TwinDesk Fork.app` | 387 MB | 3.3.4 (169) | CDHash `73c6d3c26dec963359e010aa7c824406b38dffef` | Apple Development 86RNYWFF97 |
| 169 APK | `~/Projects/mj/bobo-audio/twindesk-build/android/dist/previous/twindesk-full-3.3.4-b042ca68-full.apk` | 45,088,888 B | 100169 | - | Android Debug |
| 168 Mac app | `~/Projects/mj/bobo-audio/twindesk-build/mac/dist/previous-before-b042ca68/installed/TwinDesk Fork.app` | 387 MB | 3.3.4 (168) | CDHash `609ab476495feaff401601bc0d8a8eb0f239c8d3` | Apple Development 86RNYWFF97 |
| 168 Mac app (rollback) | `~/orca/workspaces/twindesk-168/rollback-168/mac/TwinDesk Fork.app` | 387 MB | 3.3.4 (168) | CDHash `609ab476...` | Apple Development 86RNYWFF97 |
| 168 APK (rollback) | `~/orca/workspaces/twindesk-168/rollback-168/galaxy/twindesk-android-full-100168.apk` | 45,046,768 B | 100168 | sha256 `11aaf61a18aaad92c20eb5cacac2b767909f7952ef88b3cecbe8022acc56f2c3` | Android Debug |
| 168 iOS app | `~/orca/workspaces/twindesk-168/products-168/TwinDesk.app` | 38 MB | 3.3.4 (168) | CDHash `c0b70d54c485f87eb3307af60f0cdf6e629ce868` | signed, team `5H4D7574Z4` |
| 168 cached IPA | `~/Library/Application Support/io.github.alexfoxtm.twindesk/ios-developer/TwinDesk.ipa` | 12,746,282 B | 3.3.4 (168) | sha256 `b4bf9898caa718eff70b26a7924b85e66fb8f5a86a8e9399730fe0d5e09d95f4` | unsigned |

The 170 IPA's filename records commit `ee986136` (checkout reflog 16:01:40). The 169
APK's records `b042ca68` (reflog 15:14:49). The 168 cached IPA is the iOS developer
cache, not a candidate.

## 4. QA bundles - no 171/172 binaries

Streamed name listings of `earlier-checks.tar.zst`, `symbols-and-tests.tar.zst` and
`records-168.tar.zst` (under `~/orca/workspaces/twindesk-168`) matched only compile-cache
hashes and xcactivitylog UUIDs, never an IPA/APK/DMG or a 171/172-named artifact.
`offline-qa.bundle` (ref `offline` `45d34055`) and `history.bundle` (ref `build-168`
`a1f8e3ce` plus checks sets) are source/QA history bundles; `checks-metadata.zip` has no
171/172 or binary entries.

## 5. Plausible next signed-candidate base and what is missing

- **Plausible base: the 171 IPA** (unsigned, sha256 `12437645...c57546`) for iOS, with
  the already-signed 171 Mac app and the 171 APK as its companion artifacts.
- **Missing for it:** a code signature from `Apple Development: masterjey@gmail.com
  (86RNYWFF97)` (team `5H4D7574Z4`) and an `embedded.mobileprovision` for
  `io.github.alexfoxtm.twindesk.ios`; the IPA is a bare unsigned build product.
- **Missing for 172:** everything. Only the version bump (`761a5db3`) exists; no 172
  build was produced anywhere, and a rebuild from either checkout would now be 172.
- Also absent for the 171 set: a DMG, and a separately kept 171 iOS `.app` product
  (only the IPA exists).

## Limits

Read-only. Info.plist values were read from the products; the IPA was expanded only
into the pre-approved temp directory to run `codesign`. No file in this repository or
in any artifact tree was modified.

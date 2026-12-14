# Receipt: the iOS receipt parser split from the APK flavor parser

- Branch: `t3/ce0257b2` (worktree base `f595f959`, fork only; no push).
- Change: `mac/test/candidate-evidence.js` only.

## What changed

One shared record schema, `receipt(format)`: `format`, `id`, `build`, `variant`, `version`,
`extensions` (iOS only), `problems`, `notes`. Two parsers fill it, each with its own vocabulary:

- `inspectIosReceipt` (was `inspectIpa`) reads the app's `Payload/<app>.app/Info.plist` and then
  `inspectIosExtensions`, which reads `PlugIns/Share.appex/Info.plist` and
  `PlugIns/Broadcast.appex/Info.plist`. It reports the app bundle id/build and each extension's
  bundle id and build, and refuses:
  - a missing or ambiguous extension plist (`has no Share.appex/Info.plist`, ...);
  - an extension bundle id that is not `<app id>.<share|broadcast>`;
  - an extension build that is not the app build.

  These refusals happen even when the app's own plist is right.
- `inspectApkFlavor` (was `inspectApk`) keeps the package line, `versionCode - 100000` build and
  version-name variant parsing. No suffix is `unknown`, never `standard`; a specific variant
  requirement is never satisfied by unknown metadata.
- `inspectMacImage` (was `inspectDmg`) is unchanged: metadata stays not verified without a mount.

## Fixtures (read-only real artifacts, synthetic packages)

The default run stays hermetic: throwaway Git repository and temp packages only.

New synthetic IPAs in `fixture()`: a mismatched Broadcast build (refused with
`Broadcast.appex build 167 is not the app build 168`), a Share bundle id from another app
(refused), and a missing Share extension (refused). The TV APK (versionName `3.3.4`) is asserted
to stay `unknown`, and the good IPA's receipt is asserted to name Share and Broadcast at the app
build.

Authorized real artifacts, read-only (`--inspect`, no build, mount or install):

- Kept IPA `~/orca/workspaces/twindesk-168/artifacts/TwinDesk-170-ee986136.ipa`: app
  `io.github.alexfoxtm.twindesk.ios` build 170, Share `.share` build 170, Broadcast `.broadcast`
  build 170, version `3.3.4` -> `unknown`. Exit 0.
- Bundled APK `~/orca/workspaces/twindesk-168/rollback-168/mac/TwinDesk Fork.app/Contents/Resources/app/mac/vendor/twindesk-android-full.apk`:
  `io.github.alexfoxtm.twindesk.android` build 168, version `3.3.4` -> `unknown` although the file
  name says full. Exit 0.

## Exit

`node mac/test/candidate-evidence.js` -> `candidate-evidence: ok`, exit 0.

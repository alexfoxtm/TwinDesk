# Receipt: Mac updater _macCheck gate

Base: `00715fee`. Branch: `t3-maccheck-exact`. Worktree: `~/orca/tmp/t3-maccheck`.

## Gate

`shared/selfupdate.js` `_macCheck`, for an official fork asset:

- `CFBundleShortVersionString` equals the release tag's marketing version exactly.
- `CFBundleVersion` equals the tag's build exactly (not `>=`), canonically spelled: decimal,
  1..9999, no leading zero. A higher build, `0173` and `10000` are refused.
- Every bundle (app and each `.appex` under `Contents/PlugIns`) is inspected. A malformed or
  unreadable Info.plist, an unreadable PlugIns list, or an extension that cannot be read is a
  refusal naming the bundle, never skipped. The fields are read even without a tag; only the
  comparison is skipped then.
- Every `.appex` the installed TwinDesk ships (Share and Broadcast in the fixture,
  `MacShareShare.appex` in a real Mac build) must be present in the disk image; missing refuses.
- Signer, designated-requirement, identifier, Windows/Linux and upstream paths unchanged.

## Fixture

`shared/test/selfupdate-mac-check.js` loads the real `shared/selfupdate.js` with a fake
`child_process` (fake codesign/plutil) and disposable `TwinDesk.app` bundles, then calls
`_macCheck`. `SELFUPDATE_JS` points the loader at another file for the red run; nothing is
mounted, signed, installed or downloaded.

## Cases and exits

Green, `node shared/test/selfupdate-mac-check.js` -> exit 0, 9 ok: exact match passes; higher
build, `0173`, `10000`, malformed app plist, malformed extension plist, unreadable extension
plist, unreadable extension list, missing Broadcast extension each refuse.

Red, `SELFUPDATE_JS=<00715fee:shared/selfupdate.js> node shared/test/selfupdate-mac-check.js` ->
exit 1: exact passes; the other 8 fail. Higher build, `0173`, `10000`, unreadable extension list
and missing extension are accepted by the old code; the malformed and unreadable plists are
refused with the old unclear message (`has version none` / `holds another app`).

Other checks, all exit 0: `selfupdate-mac-version`, `selfupdate-started`, `selfupdate-download`,
`updates`, `updates-install-race`, `node --check` on the changed files.

No build, device, network, signing, install or version bump was used.

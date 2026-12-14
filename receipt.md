# Receipt: Mac updater _macCheck and an absent CFBundleVersion

Base: `d641d219` (Mac updater: require the canonical Share extension, check the Camera one).
Branch: `t3-maccheck-tagless`. Worktree: `~/orca/tmp/t3-maccheck-tagless`.

## Rule

`shared/selfupdate.js` `_macCheck`, for the canonical owned fork flavor (`CFBundleIdentifier`
`io.github.alexfoxtm.twindesk`):

- `CFBundleVersion` is read only when the release tag names a build. A no-tag (debug) or
  marketing-only flow does not read or require it, so a genuinely absent key is accepted there,
  exactly as an absent build was allowed before the exact-build rule. The marketing field is still
  read from every bundle, so a malformed or unreadable plist is still a refusal, never a skip.
- A fork tag that names a build keeps the exact, canonical comparison: decimal, 1..9999, no leading
  zero, and a higher or lower build is another release.
- Unchanged: the signature and designated-requirement checks, the app identifier, the required
  MacShareShare extension in `Contents/PlugIns`, every installed `.appex`, and the Camera system
  extension. The installed Camera inventory is discovered by PATH (this TwinDesk's
  `Contents/Library/SystemExtensions`); the staged Camera's `CFBundleIdentifier` is validated as
  TwinDesk Camera when it is present, and its version fields are checked like every other bundle.
- Broadcast is not a Mac requirement.

## Fixture

`shared/test/selfupdate-mac-check.js` drives the real `_macCheck` with fake codesign/plutil and
disposable named bundles. The no-build cases remove the key entirely (`setField(dir,
'CFBundleVersion', undefined)`) on the app and on MacShareShare as separate cases, for both the
marketing-only and no-tag flows, alongside the present-empty and malformed-plist cases. No disk
image is mounted, signed, downloaded or installed.

## Cases and exits

Green: `node shared/test/selfupdate-mac-check.js` -> exit 0, 33 ok. `node
shared/test/selfupdate-mac-version.js` -> exit 0; it adds a `build: false` reader that throws if
`CFBundleVersion` is read.

Red: `SELFUPDATE_JS=<d641d219:shared/selfupdate.js> node shared/test/selfupdate-mac-check.js` ->
exit 1, 29 ok, 4 refused-by-nothing: the app and MacShareShare with the key omitted, on the
marketing-only and no-tag flows. The present-empty cases passed on the base, which is why they did
not catch this.

Other checks, all exit 0: `selfupdate-started`, `selfupdate-download`, `updates`,
`updates-install-race`, `mac/test/fork-identity.js`, and `node --check` on the changed files.

No real package, update, installation, network, push or merge was used.

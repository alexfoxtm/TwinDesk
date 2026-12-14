# Receipt: Mac updater _macCheck bundle set

Base: `541b979c` (the canonical core comparison, passed by an independent review). Branch:
`t3-maccheck-bundle`. Worktree: `~/orca/tmp/t3-maccheck-bundle`.

## Bundle rules

`shared/selfupdate.js` `_macCheck`, for the canonical owned fork flavor
(`CFBundleIdentifier` `io.github.alexfoxtm.twindesk`):

- `MacShareShare.appex` is required by exact name in `Contents/PlugIns`, even when the installed
  app predates it. Every `.appex` the installed app ships is still required as before.
- The Camera system extension (`io.github.alexfoxtm.twindesk.camera`) in
  `Contents/Library/SystemExtensions` is optional. It is required only when the installed app has
  it; when present (in either app) its `CFBundleIdentifier` must be TwinDesk Camera and both
  version fields are checked against the release like every other bundle. It is never required
  on a profile where it is absent.
- Broadcast is not a Mac requirement.
- The no-tag / marketing-only flow still ignores the build, but still reads every field and still
  requires the canonical structure. A fork tag with a build keeps the exact, canonical comparison.
- Signature, designated-requirement, identifier and non-Mac paths are unchanged.

## Fixture

`shared/test/selfupdate-mac-check.js` drives the real `_macCheck` with fake codesign/plutil and
disposable named bundles: `TwinDesk Fork.app`, `MacShareShare.appex`
(`io.github.alexfoxtm.twindesk.share`) and, per case,
`io.github.alexfoxtm.twindesk.camera.systemextension`. No disk image is mounted, signed,
downloaded or installed.

## Cases and exits

Green: `node shared/test/selfupdate-mac-check.js` -> exit 0, 26 ok. Cases cover the tag's exact
fields; a higher, leading-zero or above-9999 build; a different marketing version; wrong
extension and system extension builds and versions; malformed and unreadable plists; unreadable
extension and system extension lists; a missing MacShareShare with and without the old app
having it; an old app without MacShareShare updating to one; Camera present, absent, dropped,
wrong identity, malformed and wrong version; marketing-only and no-tag flows accepting a changed
or empty build; and those flows still refusing a malformed plist or a missing canonical extension.

Red: `SELFUPDATE_JS=<541b979c:shared/selfupdate.js> node shared/test/selfupdate-mac-check.js` ->
exit 1, 18 ok, 8 refused-by-nothing: system extension list unreadable, canonical MacShareShare
when the old app lacks it, Camera wrong identity, malformed Camera plist, Camera build and
marketing version, Camera dropped, and no-tag canonical MacShareShare.

Other checks, all exit 0: `selfupdate-mac-version`, `selfupdate-started`, `selfupdate-download`,
`updates`, `updates-install-race`, `mac/test/fork-identity.js`, `node --check` on the changed
files.

No build, device, network, signing, install, release or version bump was used.

# Receipt: an honest `unknown` variant in candidate evidence

- Branch: `t3/99b7f821` (worktree base `cc1d2797`, fork only; no push).
- Change: `mac/test/candidate-evidence.js` only.

## What changed

`variantOf` now returns `unknown` for a well-formed version name with no suffix instead of
`standard`. `unknown` is a record value (`VARIANTS`), and `verifyTarget` treats it as a fact:

- a record naming `standard`, `full`, `debug` or `release` against metadata that says `unknown`
  is refused: `targets.<t>.variant <v> is not proven: the artifact metadata cannot tell the
  flavors apart (unknown)`;
- a record naming `unknown` against metadata that proves a flavor is refused as a mismatch
  (`... is not the artifact metadata variant <flavor>`);
- `unknown` is accepted only where the record itself asks for `unknown`.

An APK whose badging has no `versionName` line is also `unknown` (a note, not a clean claim):
a missing line proves nothing. A `.dmg` still has no read-only metadata parser, so its variant
stays `null` and the record's claim is reported "not verified", not `unknown`.

This follows 736dfbc3: a full and a standard APK share the package id and version name, so the
badging is identical for both and a file name (`*-full.apk`) is not evidence.

## Fixtures

Synthetic packages (zip IPAs with XML `Info.plist`, aapt2-linked APKs, `hdiutil makehybrid`
DMG) in a throwaway Git repository. The TV APK (`versionName 3.3.4`) now expects `unknown`.
New cases: a `standard` variant the APK cannot prove (refused), an `unknown` variant where the
APK proves `debug` (refused), and an `unknown` variant the APK cannot prove (accepted).

## Authorized real artifacts, read-only (`--inspect`)

No build, mount or install was done. Existing receipts tie artifacts to SHAs and version
codes, but none states a variant the metadata can prove:

- Kept IPA `~/orca/workspaces/twindesk-168/artifacts/TwinDesk-170-ee986136.ipa`: build 170,
  version `3.3.4` -> `unknown` (before: `standard`).
- Galaxy APK `~/orca/workspaces/twindesk-168/rollback-168/galaxy/twindesk-android-full-100168.apk`
  (sha256 `11aaf61a18aaad92c20eb5cacac2b767909f7952ef88b3cecbe8022acc56f2c3`, versionCode
  100168): versionName `3.3.4` -> `unknown`, although its file name says full.
- The 168 Mac app's bundled `vendor/twindesk-android-full.apk`: same sha256 -> `unknown`.

Each `--inspect` exit was 0.

## Exit

`node mac/test/candidate-evidence.js` -> `candidate-evidence: ok`, exit 0.

## Docs row (proposed; not added to docs/tests.md here)

| Use case | Rule | Expected, including the deny | Evidence | Type | Status |
|---|---|---|---|---|---|
| Candidate evidence variant | A variant is what the artifact metadata proves; a specific requirement is never satisfied by `unknown` | An APK or IPA whose version name has no suffix is `unknown`, never `standard`. A record naming `standard`, `full`, `debug` or `release` against `unknown` metadata is refused; `unknown` is refused where the metadata proves a flavor; `unknown` is accepted only where the record asks for it. A `.dmg` target stays not verified | `mac/test/candidate-evidence.js` | fixture (synthetic packages, throwaway Git) | existing |

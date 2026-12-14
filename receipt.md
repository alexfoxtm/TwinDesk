# Receipt: harden the release-matrix draft gate (lane AA, writer, round 1/3)

- Worktree: `~/orca/tmp/t3-matrix-harden`
- Branch: `t3-matrix-harden`, from `t3-release-matrix` head `1932e425` (`Add the release-matrix receipt`), based on `c29b69c9`
- Code head: `71ad2de5` (`Quote record fields and identify .app bundles by CDHash`)
- Files changed (3): `tools/build/release-matrix.sh`, `tools/build/release-matrix.test.sh`, `docs/tests.md`
- Read-only: no push, no upstream, no build, no sign, no install, no device, no tag, no release.

## Lane AA findings, fixed

The lane AA receipt (`t3-release-record` head `a5ee8145`) listed three draft-gate problems:

| Finding | Fix |
|---|---|
| (a) A path with a space cannot be expressed (the record is whitespace-separated) | `parse_record_line` replaces `set -- $line`. It honours double quotes, single quotes and backslash escapes, and stops at an unquoted `#`. `TwinDesk Fork.app`, `'TwinDesk Fork.app'` and `TwinDesk\ Fork.app` are all one field. An unterminated quote or a trailing backslash is refused. |
| (b) `.app` bundles are directories, and their identity is a CDHash, not a sha256 | A `*.app` row is checked as a directory. Its digest must be `cdhash:<40 or 64 hex>`, read from `codesign -dvvv` by `cdhash_of`. A sha256 on a bundle, a CDHash on a regular file, an unsigned bundle, and a missing bundle are each refused. |
| (c) Clear distinct errors per failure class | Every class has its own message: missing artifact, missing bundle, artifact is not a regular file, bundle is not a directory, malformed sha256, malformed cdhash, wrong identity kind, sha256 mismatch, CDHash mismatch, codesign unavailable or failing, unterminated quote, trailing backslash. Every refusal still exits 1 (`die`). |

## Kept

- Distinct counters are valid: Apple `168` with Android `100168`, and `169` with `100169`.
- The monotonic, duplicate, signer and digest refusals are unchanged.
- The record format and existing sha256 rows still parse; the real record reaches its own `sha256:PENDING` refusal.

## Fixtures and exits

`bash tools/build/release-matrix.test.sh` (also `/bin/bash` 3.2.57), exit 0:

```
accepted (exit 0): valid matrix; distinct Apple 168 and Android 100168 counters; web included
refused (exit 1): shipped platform android-tv missing from the matrix -- missing platform in the matrix: android-tv
refused (exit 1): iPhone user-visible version differs from the Mac -- ios version 3.3.5 differs from 3.3.4
accepted (exit 0): distinct valid counters accepted: iOS 169 and Android 100169
refused (exit 1): duplicate build in one id space: TV shares the phone app id -- duplicate build 100168 in io.github.alexfoxtm.twindesk.android: android and android-tv
refused (exit 1): artifact digest differs from the record -- ios: digest mismatch for ios/dist/TwinDesk.ipa: record sha256:0000000000000000000000000000000000000000000000000000000000000000, file sha256:8e98d08544b03fad70290032b18eb52b028aa26e36bed413889357313e80c827
refused (exit 1): Android TV signed as Apple -- android-tv: signing identity apple-development:86RNYWFF97:5H4D7574Z4, expected android-debug for android-tv
refused (exit 1): iOS build is not above the previous release -- ios: build 168 is not above the previous apple-ios build 168
accepted (exit 0): artifact path with a space, written in double quotes
accepted (exit 0): artifact path with a space, escaped by backslashes
accepted (exit 0): .app bundle verified by CDHash via codesign; path with a space
refused (exit 1): bundle CDHash differs from the record -- ios: CDHash mismatch for ios/dist/TwinDesk Fork.app: record cdhash:00000000c485f87eb3307af60f0cdf6e629ce868, bundle cdhash:c0b70d54c485f87eb3307af60f0cdf6e629ce868
refused (exit 1): a .app bundle is refused a sha256 identity -- ios: a .app bundle is identified by cdhash, not: sha256:8e98d08544b03fad70290032b18eb52b028aa26e36bed413889357313e80c827
refused (exit 1): codesign cannot read an unsigned bundle -- ios: codesign cannot read the bundle: .../artifacts/ios/dist/Broken.app
refused (exit 1): a regular file is refused a CDHash identity -- ios: a regular file is identified by sha256, not cdhash
refused (exit 1): a .app bundle that does not exist -- ios: bundle missing: .../artifacts/ios/dist/Ghost.app
refused (exit 1): an unterminated quote in the record -- record line 3: unterminated " quote
release matrix fixtures passed
```

The two `.app` accepts and refusals use a `codesign` stub on `PATH` (fixed CDHash, and a
failure for `Broken.app`); nothing is signed. The real `codesign` extraction was checked
read-only against `/Applications/1Password for Safari.app`.

Real record, expected refusal (digests are PENDING):

```
$ bash tools/build/release-matrix.sh c29b69c9 tools/build/release-matrix.record
release-matrix: mac: digest is not recorded yet
(exit 1)
```

# Receipt: verify the 172 release-matrix record on pushed main (SubQ writer, round 1/3)

- worktree: `~/orca/tmp/t3-record-final-2`, branch `t3-record-final-2`, base `23350a9f` (hardened validator head)
- verified against: `eef91d92d961e5243e48e1da868abafb91c79afe` (pushed main; ForkBuild 172, marketing 3.3.4)
- record under test: `tools/build/release-matrix-172.record` from `t3-record-ipa` head `7ff08613` (shipped-IPA record)
- files added: `tools/build/release-matrix-172-verification.md` and this receipt section
- read-only otherwise: no push, no sign, no install, no device, no tag, no release

## Validator and fixtures

| Check | Command | Exit |
|---|---|---|
| validator | `bash tools/build/release-matrix.sh eef91d92 … --artifacts <route dist + userData IPA>` | 0 (`release matrix OK: 3.3.4 at eef91d92…`, six rows at 172 / 100172: Mac CDHash `cd4a9ac5`, DMG `ca24e051`, IPA `2f2885c0`, APKs `6906729b` / `4cd4b152`, TV `9718db98`) |
| fixtures | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |

Logs: `~/orca/tmp/t3-record-final-2-validate.log`, `~/orca/tmp/t3-record-final-2-fixtures.log`.

## Pointer

The draft record's commit line moved from `85945786` to `eef91d92`, nothing else. The
validator passes with that pointer, so the update is justified. No digest was re-derived
or invented. Drafts stay out of tree: the updated copy is at
`~/orca/tmp/t3-record-final-2-record.draft`. As shipped, the record refuses on pushed
main (`record is for 85945786…, not eef91d92…`), by design.

## Worktree base

The brief named `23350a9f`, so the worktree is there. Its `ForkBuild` is 168, but the
validator reads version sources from the commit argument (`eef91d92`), not the worktree,
and the validator/fixture blobs are identical at both commits. The validated commit is
pushed main `eef91d92`, where `ForkBuild` is 172.

## Gaps

- delivered IPA unsigned; x64 DMG not staged (both already in the record and the `t3-record-ipa` receipt)
- route `ios/dist/TwinDesk.ipa` was rebuilt at 13:04 and now hashes to `2f2885c0`; the view still takes the IPA from the userData copy, per the brief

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

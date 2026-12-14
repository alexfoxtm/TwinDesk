# Receipt: release-matrix dry-run record (lane AA, writer, round 1/3)

- Worktree: `~/orca/tmp/t3-release-record`
- Branch: `t3-release-record`, based on `local/release-168-integrated` (`c29b69c9`)
- Files added (2, new only): `tools/build/release-matrix.record.draft`, `receipt.md`
- No existing file modified. No push, no upstream, no build, no sign, no tag, no install.
- Inputs: lane I inventory (`~/orca/tmp/t3-rollback-inventory/rollback-inventory-168.md`,
  head `6f71714b`) and lane M (`7a5564e4`). Validator: `~/orca/tmp/t3-release-matrix`,
  branch `t3-release-matrix`, head `1932e425`.

## The four named artifacts (from lane I)

| Target | Path under `~/orca/workspaces/twindesk-168/` | Version | Native | Digest / identity |
|---|---|---|---|---|
| Mac app | `rollback-168/mac/TwinDesk Fork.app` | 3.3.4 | 168 | CDHash `609ab476495feaff401601bc0d8a8eb0f239c8d3` |
| Galaxy APK | `rollback-168/galaxy/twindesk-android-full-100168.apk` | 3.3.4 | 100168 | sha256 `11aaf61a18aaad92c20eb5cacac2b767909f7952ef88b3cecbe8022acc56f2c3` |
| iOS app | `products-168/TwinDesk.app` | 3.3.4 | 168 | CDHash `c0b70d54c485f87eb3307af60f0cdf6e629ce868` |
| 170 IPA | `artifacts/TwinDesk-170-ee986136.ipa` | 3.3.4 | 170 | sha256 `fcdf38ac4fc13f4ccc6c073a8c310068d1bd77a55aa18b52fcf8da8e158ec6dd` |

Signers written: `apple-development:86RNYWFF97:5H4D7574Z4` for the Apple rows,
`android-debug` for the APK.

## Validator runs

There is no record-only mode: `release-matrix.sh` always checks each row's artifact as a
regular file and its sha256 (`sha256:PENDING` is refused), so a run needs staged artifacts.
Runs were made from `~/orca/tmp/t3-release-matrix`:

1. First draft, exact paths and CDHash digests:
   `bash tools/build/release-matrix.sh c29b69c9 <draft>`
   → `release-matrix: record line 10: target needs 7 or 8 values after 'target'` (exit 1)
   Cause: the space in `TwinDesk Fork.app` splits the row into 10 words. Fixed in my draft by
   moving the real path to a comment.
2. Second draft, space-free placeholder path, `sha256:PENDING` for both `.app` rows:
   → `release-matrix: missing platform in the matrix: android-tv` (exit 1)
   Cause: `c29b69c9` has `android-tv/app/build.gradle.kts`, so a TV row is mandatory, and the
   168 workspace kept no TV APK. Fixed in my draft with a clearly marked PENDING TV row.
3. Final draft, no `--artifacts`:
   `bash tools/build/release-matrix.sh c29b69c9 tools/build/release-matrix.record.draft`
   → `release-matrix: galaxy-apk: artifact missing: ./rollback-168/galaxy/twindesk-android-full-100168.apk` (exit 1)
4. Final draft, artifacts at the real workspace (read-only):
   `bash tools/build/release-matrix.sh c29b69c9 tools/build/release-matrix.record.draft --artifacts ~/orca/workspaces/twindesk-168`
   → `release-matrix: ipa-170: native build 170, the sources say 168` (exit 1)
   The APK row passed before that refusal, so the recorded APK sha256 matches the real
   bytes. The IPA sha256 was independently confirmed with `shasum -a 256`.

## Structural issues found

- The validator has no record-only digest check; every row needs a staged regular file.
- A path containing a space cannot be expressed (whitespace-separated record).
- `.app` bundles are directories (`[ -f ]` is false), and their identity is a CDHash
  (40-hex sha1), not a sha256, so the digest field cannot hold them.
- `c29b69c9` ships Android TV, but no TV APK exists in the 168 workspace.
- The 170 IPA is build 170 while `c29b69c9` computes 168, so it is refused against this
  commit; it is also unsigned, but `ios` accepts only the Apple Development signer.

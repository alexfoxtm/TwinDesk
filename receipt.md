# Receipt: release record re-drafted against the hardened matrix validator (lane AA, writer, round 2/3)

- Worktree: `~/orca/tmp/t3-record-v2`
- Branch: `t3-record-v2`, from `23350a9f` (`Record the release-matrix hardening round`, after `71ad2de5`)
- Files: `tools/build/release-matrix.record.draft` (new), `receipt.md`
- The validator `tools/build/release-matrix.sh` and its test are unchanged.
- Read-only: no push, no build, no sign, no install, no device, no tag, no release.

## What changed from lane AA's round-1 draft (a5ee8145)

| Round-1 problem | Now |
|---|---|
| The space in `TwinDesk Fork.app` split the row | The path is double-quoted: `"rollback-168/mac/TwinDesk Fork.app"`, which `parse_record_line` keeps as one field. |
| `.app` rows carried `sha256:PENDING` | Both `.app` rows carry `cdhash:` recomputed read-only with `codesign -dvvv`: Mac `609ab476495feaff401601bc0d8a8eb0f239c8d3`, iOS `c0b70d54c485f87eb3307af60f0cdf6e629ce868`. |
| The 170 IPA row | Dropped: build 170 cannot be scoped by a record whose commit computes 168, and it is unsigned while ios accepts only Apple Development. Documented in the record's header. |
| The TV row | Kept as the mandatory `android-tv` row with `sha256:PENDING` and a comment: no TV APK was kept in the 168 workspace. |

## Runs

`bash tools/build/release-matrix.sh c29b69c9 tools/build/release-matrix.record.draft --artifacts ~/orca/workspaces/twindesk-168`

```
release-matrix: android-tv: digest is not recorded yet
validator exit: 1
```

The three staged rows (Mac `.app`, iOS `.app`, Galaxy APK) pass before it: their CDHashes and APK sha256 match the real artifacts.

`bash tools/build/release-matrix.test.sh` -> `release matrix fixtures passed`, exit 0 (17 fixtures: 5 accepted, 12 refused).

## Remaining gaps

- No TV APK in the 168 workspace, so the record cannot fully pass yet; the validator stops at the TV row.
- The 170 IPA stays outside this record (build 170 vs 168, unsigned).

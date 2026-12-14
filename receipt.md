# Rollback display-status receipt

- **Worktree:** `/Users/AleksandrSlobodanyuk/orca/tmp/t3-rollback-exit` (isolated successor of `624b7c9c`)
- **Branch:** `t3-rollback-exit`
- **Changed:** `tools/build/rollback-check.sh`, `tools/build/rollback-check.test.sh`, `docs/tests.md`
- **Read-only:** no install, device, signing, packaging, deletion, push, merge or version bump; no shared or active checkout touched.

## What changed

`rollback-check.sh` reads the exit status of the `codesign -dvvv` display before it reads any CDHash. stdout and stderr are captured separately, so a CDHash buffered on stdout cannot pass while the error sits on stderr. A nonzero status is refused as `codesign --display exited N: <first error line>` even when the printed CDHash matches the record. An exit 0 display with no CDHash is still refused as `no CDHash from codesign`. The `--verify` seal check, missing artifact, wrong version/build and hash mismatch refusals are unchanged.

The fixtures' `codesign` stub gained `CODESIGN_DISPLAY`: `fail-with-hash` prints the recorded CDHash and then exits 1 with an error on stderr, `silent` exits 0 with no output, and the default still prints the CDHash. The new cases are refused, and the normal stub still passes the intact Mac app. The fixture is red against `624b7c9c` (`OK mac app ...`, red-exit=1) and green now.

Bundle and Team identity are **not** assumed from display text. They are verified independently for the real release; this check only compares the recorded CDHash after a successful, exit-0 display.

## Exits

- `bash tools/build/rollback-check.test.sh` → `rollback check fixtures passed`, `test-exit=0`
- Same fixture against the `624b7c9c` checker → `expected exit 1, got 0: OK mac app ...`, `red-exit=1`
- `bash -n` on both scripts → exit 0

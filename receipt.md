# Rollback seal check receipt

- **Worktree:** `/Users/AleksandrSlobodanyuk/orca/tmp/t3-rollback-seal2` (isolated successor of `d101ab35`)
- **Branch:** `t3-rollback-seal2`
- **Changed:** `tools/build/rollback-check.sh`, `tools/build/rollback-check.test.sh`, `docs/tests.md`
- **Read-only:** no install, device, signing, packaging, deletion, push, merge or version bump.

## What changed

`rollback-check.sh` now runs `codesign --verify --deep --strict` on an app bundle before it reads the CDHash. A failed seal is refused as `signature seal invalid: ...`, so an unverifiable app can never print OK. All other refusals (missing artifact, wrong version/build, hash mismatch per device) are unchanged.

The fixtures' `codesign` stub now models the seal: `--verify` checks a digest of the bundle files, while `-dvvv` keeps printing the recorded CDHash. A disposable copy of the synthetic Mac app is accepted intact, then one byte is appended to its binary. The copy keeps `CDHash=cdhash-mac`, and the record with that CDHash is refused for the seal, not for a hash mismatch. The fixture fails against the old checker (`OK ... cdhash-mac`, red-exit=1) and passes against the new one.

## Exits

- `bash tools/build/rollback-check.test.sh` → `rollback check fixtures passed`, `test-exit=0`
- Read-only record check: `bash tools/build/rollback-check.sh ~/orca/tmp/t3-rollback-171.record.tsv ~/orca/workspaces/twindesk-168` → 4 of 4 OK (mac app, galaxy apk, ios app, ios ipa), `record-exit=0`
- `bash -n` on both scripts and `shellcheck` → exit 0

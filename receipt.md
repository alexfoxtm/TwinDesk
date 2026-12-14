# Rollback artifact check receipt

- **Worktree:** `/Users/AleksandrSlobodanyuk/orca/tmp/t3-rollback` (private disposable worktree)
- **Branch:** `t3-rollback-check`, branched from `c29b69c9` (`local/release-168-integrated`)
- **Script:** `tools/build/rollback-check.sh`; fixtures: `tools/build/rollback-check.test.sh`
- **Record used:** `~/orca/tmp/t3-rollback-171.record.tsv`, artifact root `~/orca/workspaces/twindesk-168`
- **Read-only:** no install, device, signing, network, build route write, or version bump.

## Real kept artifacts: exit 0

```
OK mac app: 3.3.4 (168) cdhash 609ab476495feaff401601bc0d8a8eb0f239c8d3
OK galaxy apk: 3.3.4 (100168) sha256 11aaf61a18aaad92c20eb5cacac2b767909f7952ef88b3cecbe8022acc56f2c3
OK ios app: 3.3.4 (168) cdhash c0b70d54c485f87eb3307af60f0cdf6e629ce868
OK ios ipa: 3.3.4 (170) sha256 fcdf38ac4fc13f4ccc6c073a8c310068d1bd77a55aa18b52fcf8da8e158ec6dd
rollback-check: 4 of 4 ok
```

`real-exit=0`. The 170 IPA is the one kept in `artifacts/`; its Info.plist was read through a temp directory and the IPA was byte-identical after the check.

## Synthetic refusals: exit 1 each

`bash tools/build/rollback-check.test.sh` prints `rollback check fixtures passed` and exits 0. It covers each kind with one matching record and three refusals:

| Kind | Missing artifact | Wrong version/build | Hash mismatch |
|---|---|---|---|
| mac app | `missing artifact` | `version 3.3.4 (168), recorded 3.3.4 (167)` | `hash mismatch` (CDHash) |
| galaxy apk | `missing artifact` | `version 3.3.4 (100168), recorded 3.3.4 (100169)` | `hash mismatch` (sha256) |
| ios app | `missing artifact` | `version 3.3.4 (168), recorded 3.3.3 (168)` | `hash mismatch` (CDHash) |
| ios ipa | `missing artifact` | `version 3.3.4 (170), recorded 3.3.4 (169)` | `hash mismatch` (sha256) |

Fixtures use synthetic artifacts, a stub `codesign` and a stub `apkanalyzer`; no device, signature, install or network is touched.

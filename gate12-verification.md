# Gate-12 closeout verification (round 1/3)

- Worktree: `~/orca/tmp/t3-gate12-closeout`, branch `t3-gate12-closeout`, at `a4b25ba4` (M12a head, 12th push to fork main)
- Verifier: SubQ writer implementation sub-agent, round 1/3
- Scope: evidence only. No product code changed, no push, no install, no device.

## 1. Prior gate-12 evidence on disk

`~/orca/tmp/t3-push-gate-12` is at `a4b25ba4` and clean (no untracked or ignored files, no partial gate markdown). The sweep log `~/orca/tmp/t3-push-gate-12-sweep.log` (4617 lines, script `~/orca/tmp/t3-push-gate-12-sweep.sh`) ends `SWEEP_EXIT=0` and mirrors the Ubuntu CI job:

- every `shared/test/*.js` except `movebench.js`; `toolchain-pins` printed `toolchain-pins: ok (34 pins, 0 warnings)` and `ios-i18n` printed `ios-i18n: 1193 texts in 8 languages, placeholders checked`
- the nine Mac CI node tests and the three `node --test` suites
- `node --check` on tracked `*.js` outside `web/` and `node_modules`

Not in that sweep: `tools/build/release-matrix.test.sh`, `mac/test/about-fork-link.js`, and `shared/test/toolchain-pins.js --self-test`. No gate verdict markdown was written; only `receipt.md` was committed.

## 2. Independent re-run at a4b25ba4

Node `v22.24.0` from `~/orca/tmp/t3-stage-172-node/node-v22.24.0-darwin-arm64/bin` (the pin; this Mac's route `node` is 26.15.0). Logs: `~/orca/tmp/gate12-closeout-logs/`.

| Suite | Command | Exit | Last line |
|---|---|---|---|
| toolchain pins | `node shared/test/toolchain-pins.js` | 0 | `toolchain-pins: ok (34 pins, 0 warnings)` |
| self-test | `node shared/test/toolchain-pins.js --self-test` | 0 | `toolchain-pins: self-test ok` (8 cases) |
| release matrix | `bash tools/build/release-matrix.test.sh` | 0 | `release matrix fixtures passed` |
| about fork link | `node mac/test/about-fork-link.js` | 0 | `about-fork-link: ok` |
| iOS i18n | `node shared/test/ios-i18n.js` | 0 | `ios-i18n: 1193 texts in 8 languages, placeholders checked` |

## 3. Receipt at a4b25ba4

`receipt.md` is tracked at `a4b25ba4` (blob `034784d8`). Its first section is the candidate 12a integration receipt with a Merge table (1 row: `t3-toolchain-check` `7187c8d6`, merge `fadfd5d2`), a test-results table (toolchain pins 0, self-test 0, fail-loud-under-26 1, release-matrix 0, cache-retention 0), and one unresolved item (`mac/build-app.sh` has no Node check).

## Verdict

EVIDENCE-COMPLETE. The five affected suites were re-run at `a4b25ba4` and each exited 0, the sweep log on disk covers the remaining CI-shape suites with `SWEEP_EXIT=0`, and `receipt.md` with its merge table is present at the head. No gaps.

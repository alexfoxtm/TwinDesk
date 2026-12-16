# Fork push gate: round 1/3 (candidate 15)

- Gate commit under test: `17c2f1c6` (branch `t3-push-gate-20`, worktree `~/orca/tmp/t3-push-gate-20`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `17c2f1c6` root (committed, worktree clean). Its top section (integrated candidate 15) carries:

- the merge table: one source, `t3-crashpath-test` `34f2a25d` -> this commit; no conflicts (auto-merged; `receipt.md` was rebuilt by hand as a union, `shared/test/applog.js` auto-merged);
- a test-results table with an exit for every check: applog 0 (`applog: ok`), watchdog 0 (`watchdog: ok`), peer logs 0 (`peerlogs: all passed`), release-matrix 0 (`release matrix fixtures passed`);
- an "Unresolved" section (none from this merge; the candidate-13 items are inherited in the stack below).

The earlier candidate and lane sections are preserved below it, each with its own merge table and exits. Left unmodified by this gate. The lane SHA is an ancestor of HEAD (`git merge-base --is-ancestor 34f2a25d HEAD` -> exit 0).

Every exit the receipt names is consistent with the full sweep below (all green).

## 2. Full Node sweep on this head

The standard set: the hosted CI shared job (every `shared/test/*.js` except `movebench.js`, the named Mac fork/phone/menu-bar/Direct-pairing/MCP suites, `node --check` on tracked `*.js` outside `web/` and `node_modules`), the macOS job's remaining `mac/test/*.js` except the two Electron suites (`mirror-toolbar-electron.js`, `wake-watch.js`), an extra `node --test` of `mac/test/ios-developer-sign.test.js`, and all seven `tools/build/*.test.sh` fixtures.
Interpreter: the repo pin, Node 22.24.0. `NODE_PATH` pointed at the coordinator `node_modules` for the whole sweep. Script: `~/orca/tmp/t3-push-gate-20-sweep.sh`, log `~/orca/tmp/t3-push-gate-20-sweep.log`.

| Run | Pass | Fail |
|---|---|---|
| Full sweep, run 1 | 461 | 1 |
| Full sweep, run 2 | 462 | 0 |

Run 1's single failure was `shared/test/iossign.js` (exit 1, `TypeError: Cannot read properties of undefined (reading 'phone-1')` at `shared/test/iossign.js:621`), a timing race in the two-devices section; it re-ran 20/20 green alone, and run 2 was fully green. The test is unchanged by this candidate (`git diff eef91d92 17c2f1c6` touches only `receipt.md` and `shared/test/applog.js`), so the flake is inherited, not introduced here.

`SWEEP_PASS=462 SWEEP_FAIL_COUNT=0`. Run 2 exits 0 on every check, including `mac/test/embedded-tailnet.test.js` (6 pass, 0 cancelled), all seven `tools/build` fixtures, and the syntax check.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `eef91d92d961e5243e48e1da868abafb91c79afe`, the CURRENT `alexfoxtm/main` at gate time.
- `git merge-base --is-ancestor alexfoxtm/main HEAD` -> exit 0. Fast-forward: **YES**.
- Base used: `eef91d92`. `git rev-list --left-right --count alexfoxtm/main...HEAD` -> `0\t2` (0 behind, 2 ahead).

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is the fork (`alexfoxtm`/`origin` -> `github.com/alexfoxtm/TwinDesk`) only.
- None of the 2 commits in `eef91d92..HEAD` is an `upstream/*` or `duodesk/*` ref tip (exact-SHA comparison against all 21 remote-tracking tips: 0 matches).

## Deliverables

This gate added exactly one markdown, `gate-push.md` (untracked), plus the verified `receipt.md`. No other file changed.

## Verdict

**PUSH-GO.** The receipt is present with its merge table, exits and unresolved items; the full Node sweep is green on the recorded run (462/462, after one inherited `iossign` timing flake that passed 20/20 on re-run); the push is a fast-forward onto `eef91d92`; and no upstream or duodesk ref is involved.

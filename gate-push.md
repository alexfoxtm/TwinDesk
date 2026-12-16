# Fork push gate: round 1/3 (candidate 16)

- Gate commit under test: `f93cb514` (branch `t3-push-gate-21`, worktree `~/orca/tmp/t3-push-gate-21`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `f93cb514` root (committed, worktree clean). Its top section (integrated candidate 16) carries:

- the merge table: one source, `t3-docs-crashpath` `906f9cde` -> `f7a0868c`; conflicts `docs/tests.md` and `receipt.md` (content), resolved by union (`docs/tests.md` keeps the candidate rows and appends the Crash report row once; `receipt.md` keeps the candidate-13 stack and appends the crashpath receipt once);
- a test-results table with an exit for every check: reachability 0 (`scope: docs - 26 files, 26 reachable, 0 not`) and applog 0 (`applog: ok`);
- an "Unresolved" section (none from this merge).

The earlier candidate and lane sections are preserved below it, each with its own merge table and exits. Left unmodified by this gate. The lane SHA is an ancestor of HEAD (`git merge-base --is-ancestor 906f9cde HEAD` -> exit 0).

Every exit the receipt names is consistent with the full sweep below (all green).

## 2. Full Node sweep on this head

The standard set: the hosted CI shared job (every `shared/test/*.js` except `movebench.js`, the named Mac fork/phone/menu-bar/Direct-pairing/MCP suites, `node --check` on tracked `*.js` outside `web/` and `node_modules`), the macOS job's remaining `mac/test/*.js` except the two Electron suites (`mirror-toolbar-electron.js`, `wake-watch.js`), an extra `node --test` of `mac/test/ios-developer-sign.test.js`, and all seven `tools/build/*.test.sh` fixtures.
Interpreter: the repo pin, Node 22.24.0 (`~/orca/tmp/node-22.24.0/bin`). `NODE_PATH` pointed at the coordinator `node_modules` for the whole sweep. Script: `~/orca/tmp/t3-push-gate-21-sweep.sh`, log `~/orca/tmp/t3-push-gate-21-sweep.log`.

| Run | Pass | Fail |
|---|---|---|
| Full sweep | 462 | 0 |

`SWEEP_PASS=462 SWEEP_FAIL_COUNT=0`. Every check exits 0, including `mac/test/embedded-tailnet.test.js`, all seven `tools/build` fixtures, and the syntax check.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `eef91d92d961e5243e48e1da868abafb91c79afe`, the CURRENT `alexfoxtm/main` at gate time.
- `git merge-base --is-ancestor alexfoxtm/main HEAD` -> exit 0. Fast-forward: **YES**.
- Base used: `eef91d92`. `git rev-list --left-right --count alexfoxtm/main...HEAD` -> `0\t3` (0 behind, 3 ahead).

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is the fork (`alexfoxtm`/`origin` -> `github.com/alexfoxtm/TwinDesk`) only.
- None of the 3 commits in `eef91d92..HEAD` is an `upstream/*` or `duodesk/*` ref tip (exact-SHA comparison against all 21 remote-tracking tips: 0 matches).

## Deliverables

This gate added exactly one markdown, `gate-push.md` (untracked), plus the verified `receipt.md`. No other file changed.

## Verdict

**PUSH-GO.** The receipt is present with its merge table, exits and unresolved items; the full Node sweep is green (462/462); the push is a fast-forward onto `eef91d92`; and no upstream or duodesk ref is involved.

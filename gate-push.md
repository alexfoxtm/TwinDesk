# Fork push gate: round 1/3 (candidate 13)

- Gate commit under test: `c120bb80` (branch `t3-push-gate-18`, worktree `~/orca/tmp/t3-push-gate-18`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `c120bb80` root (committed, worktree clean). Its top section (integrated candidate 13) carries:

- the merge table: one source, `t3-turn-race-fix` `d9c90ceb` -> this commit; conflict `receipt.md` only (union keeps the full 12f stack and appends the turn-race receipt once), and `shared/turn.js` auto-merged;
- a test-results table with an exit for every check: embedded-tailnet 0 (6 tests, 6 pass, 0 fail, 0 cancelled), release-matrix 0 (`release matrix fixtures passed`), about-fork-link 0 (`about-fork-link: ok`);
- an "Unresolved" section (none from this merge; the 12f items are inherited in the stack below).

The earlier candidate and lane sections are preserved below it, each with its own merge table and exits. Left unmodified by this gate. The lane SHA is an ancestor of HEAD (`git merge-base --is-ancestor d9c90ceb HEAD` -> exit 0).

Every exit the receipt names is consistent with the full sweep below (all green).

## 2. Full Node sweep on this head

The standard set: the hosted CI shared job (every `shared/test/*.js` except `movebench.js`, the named Mac fork/phone/menu-bar/Direct-pairing/MCP suites, `node --check` on tracked `*.js` outside `web/` and `node_modules`), the macOS job's remaining `mac/test/*.js` except the two Electron suites (`mirror-toolbar-electron.js`, `wake-watch.js`), an extra `node --test` of `mac/test/ios-developer-sign.test.js`, and all seven `tools/build/*.test.sh` fixtures.
Interpreter: the repo pin, Node 22.24.0. `NODE_PATH` pointed at the coordinator `node_modules` for the whole sweep. Script: `~/orca/tmp/t3-push-gate-18-sweep.sh`, log `~/orca/tmp/t3-push-gate-18-sweep.log`.

| Run | Pass | Fail |
|---|---|---|
| Full sweep | 462 | 0 |

`SWEEP_PASS=462 SWEEP_FAIL_COUNT=0`. Every check exits 0, including `mac/test/embedded-tailnet.test.js` (green here: 6 pass, 0 cancelled), all seven `tools/build` fixtures, and the syntax check.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `8bc38b07106e92347babcf3846695338b1d9c528`, the CURRENT `alexfoxtm/main` at gate time.
- `git merge-base --is-ancestor 8bc38b07 HEAD` -> exit 0. Fast-forward: **YES**.
- Base used: `8bc38b07`. `git rev-list --left-right --count 8bc38b07...HEAD` -> `0\t2` (0 behind, 2 ahead).

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is the fork (`alexfoxtm`/`origin` -> `github.com/alexfoxtm/TwinDesk`) only.
- None of the 2 commits in `8bc38b07..HEAD` is an `upstream/*` or `duodesk/*` ref tip (exact-SHA comparison against all remote-tracking tips: 0 matches).

## Deliverables

This gate added exactly one markdown, `gate-push.md` (untracked), plus the verified `receipt.md`. No other file changed.

## Verdict

**PUSH-GO.** The receipt is present with its merge table, exits and unresolved items; the full Node sweep is green (462/462); the push is a fast-forward onto `8bc38b07`; and no upstream or duodesk ref is involved.

# Fork push gate: round 1/3 (96e2241f, t3-push-gate-28)

- Gate commit under test: `96e2241f` (branch `t3-push-gate-28`, worktree `~/orca/tmp/t3-push-gate-28`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `96e2241f` root (committed, worktree clean). Its top section, "Integration receipt: t3-integrated-final2 (SubQ writer, round 1/3)", has a Merge table (31 rows, each lane with its SHA, merge result and verdict basis) and a "Test results (exit read from the log)" table whose every check carries an exit (all 0 each). The three suites it records as failing are explained there with exits and causes: `mac/mesh/test/mesh-5.test.js` and `pooled.test.js` fail identically on base because Electron is not installed, and `mac/mesh/test/switch.test.js` was the integration gap that this commit fixed. Spot-check of the last claim: `node mac/mesh/test/switch.test.js` here exits 0 (3 passed), with `NODE_PATH` at the coordinator `node_modules`. Not modified by this gate.

## 2. Full Node sweep on this head

The standard set: every `shared/test/*.js` except `movebench.js`; every `mac/test/*.js` except the two Electron suites (`mirror-toolbar-electron.js`, `wake-watch.js`), with `phoneview-fold.js`, `menu-bar-title.test.js` and `direct-pairing.test.js` under `node --test` as CI does; the four mesh suites (`phones`, `autojoin`, `kvm-portals`, `kvm-portal-return`); `ios-developer-sign.test.js` under `node --test`; `tools/twindesk-mcp/test.js`; all seven `tools/build/*.test.sh` fixtures; and `node --check` on every tracked `*.js` outside `web/` and `node_modules`.
Interpreter: the repo pin, Node 22.24.0 (`~/orca/tmp/node-22.24.0/bin`). This worktree has no `node_modules`, so first-pass failures were re-run with `NODE_PATH` at the coordinator `node_modules` (ws 8.x). Script: `~/orca/tmp/t3-push-gate-28-sweep.sh`; log `~/orca/tmp/t3-push-gate-28-sweep.log`; summary `~/orca/tmp/t3-push-gate-28-sweep-summary.txt`.

| Section | First pass | NODE_PATH re-run |
|---|---|---|
| shared (374) | 362 pass, 12 fail | 12 pass |
| mac | 81 pass, 7 fail | 7 pass |
| mesh + MCP (6) | 5 pass, 1 fail | 1 pass |
| build fixtures (7) | 7 pass, 0 fail | - |
| syntax aggregate (1116 tracked `*.js`) | ok, 0 bad | - |
| **Total** | **455 pass, 20 fail** | **20 pass, 0 fail** |

All 20 first-pass failures were `Cannot find module 'ws'` (25 occurrences in the log, counting retries); every one passed with `NODE_PATH` set. No other failure and no flake: `RERUN pass=20 fail=0`, 0 still failing. Whole sweep: **475 green, 0 remaining failures**.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` at gate time -> `a836264584d7b0ee5356ac1f3eb092a73c26acbd`, the CURRENT `alexfoxtm/main`. (Main moved during this gate: `cc4d7d06` at the first check, `a8362645` at gate time.)
- `git merge-base --is-ancestor a8362645 HEAD` -> exit 1. Fast-forward: **NO**.
- Merge base `20fa34b3`. `git rev-list --left-right --count a8362645...HEAD` -> `17	9` (17 behind, 9 ahead).
- The branch needs a rebase or a merge onto current main, then a re-gate.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is the fork (`alexfoxtm`/`origin` -> `github.com/alexfoxtm/TwinDesk`) only. The gate branch has no upstream configured.
- Exact-SHA comparison of all 19 `upstream/*` and `duodesk/*` remote-tracking tips against every commit in `a7ce89d5..HEAD` (20 commits): 0 matches. No commit subject in the range names upstream or duodesk.

## Deliverables

Exactly one gate markdown, `gate-push.md` (untracked), plus the verified `receipt.md`. No other file changed.

## Verdict

**PUSH-NO-GO.** Receipt present with a merge table and exits; full Node sweep green after NODE_PATH re-runs (475/475, no flakes); no upstream or duodesk ref involved. But current `alexfoxtm/main` (`a8362645`) is not an ancestor of `96e2241f`, so the push is not a fast-forward. Rebase or merge onto current main, then re-gate in round 2/3.

# Fork push gate: round 1/3 (aec909eb, t3-push-gate-29)

- Gate commit under test: `aec909eb` (branch `t3-push-gate-29`, worktree `~/orca/tmp/t3-push-gate-29`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `aec909eb` root (committed, worktree clean). Its `t3-integrated-final3` section (line 3891) has a Merge table (4 rows: consolidation head `96e2241f` merged `17c6dfe3`; cover-display round 3 `bf7b2d11` cherry-picked `035ea127`; switch-test fix `428dabea` merged `58da272d`; headless-contract lanes skipped as ancestors) with a verdict basis for each, a Sweep paragraph, and an Exits table carrying an exit for every check (shared sweep 1, switch test 0, PointerDisplayTest 0). The one recorded sweep failure is `shared/test/toolchain-pins.js` under Node 26.15.0, explained as environmental; the gate sweep below runs the repo pin and is green. Not modified by this gate.

## 2. Full Node sweep on this head

Standard set: every `shared/test/*.js` except `movebench.js`; every `mac/test/*.js` except the two Electron suites (`mirror-toolbar-electron.js`, `wake-watch.js`), with `phoneview-fold.js`, `menu-bar-title.test.js` and `direct-pairing.test.js` under `node --test` as CI does; the four mesh suites (`phones`, `autojoin`, `kvm-portals`, `kvm-portal-return`); `ios-developer-sign.test.js` under `node --test`; `tools/twindesk-mcp/test.js`; all seven `tools/build/*.test.sh` fixtures; and `node --check` on every tracked `*.js` outside `web/` and `node_modules`.
Interpreter: the repo pin, Node 22.24.0 (`~/orca/tmp/node-22.24.0/bin`). This worktree has no `node_modules`, so first-pass failures were re-run with `NODE_PATH` at the coordinator `node_modules` (ws 8.x). Script: `~/orca/tmp/t3-push-gate-29-sweep.sh`; log `~/orca/tmp/t3-push-gate-29-sweep.log`; summary `~/orca/tmp/t3-push-gate-29-sweep-summary.txt`.

| Section | First pass | NODE_PATH re-run |
|---|---|---|
| shared (374) | 362 pass, 12 fail | 12 pass |
| mac | 81 pass, 7 fail | 7 pass |
| mesh + MCP (6) | 5 pass, 1 fail | 1 pass |
| build fixtures (7) | 7 pass, 0 fail | - |
| syntax aggregate (tracked `*.js`) | ok, 0 bad | - |
| **Total** | **455 pass, 20 fail** | **20 pass, 0 fail** |

All 20 first-pass failures were `Cannot find module 'ws'`; every one passed with `NODE_PATH` set. No other failure and no flake: `RERUN pass=20 fail=0`. Whole sweep: **475 green, 0 remaining failures**.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` at gate time -> `a836264584d7b0ee5356ac1f3eb092a73c26acbd`, the CURRENT `alexfoxtm/main`.
- `git merge-base --is-ancestor a8362645 HEAD` -> exit 0. Fast-forward: **YES**.
- `git rev-list --left-right --count a8362645...HEAD` -> `0	17` (0 behind, 17 ahead).

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is the fork (`alexfoxtm`/`origin` -> `github.com/alexfoxtm/TwinDesk`) only. The gate branch has no upstream configured.
- Exact-SHA comparison of all `upstream/*` and `duodesk/*` remote-tracking tips against every commit in `a8362645..HEAD` (17 commits): 0 matches. No commit subject in the range names upstream, duodesk, Inuka or 0xCodez.

## Deliverables

Exactly one gate markdown, `gate-push.md` (untracked), plus the verified `receipt.md`. No other file changed.

## Verdict

**PUSH-GO.** Receipt present with merge table and exits; full Node sweep green (475/475, every first-pass failure re-run to 0); `aec909eb` is a fast-forward onto the current `alexfoxtm/main` (`a8362645`, 0 behind / 17 ahead); no upstream or duodesk ref is involved. Not pushed.

# SubQ writer gate: round 1/3 (c691f7da, t3-subq-writer-r1-round1)

- Gate commit under test: `c691f7da` (branch `subq-writer-r1-round1`, worktree `~/orca/tmp/t3-subq-writer-r1-round1`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Receipt

`receipt.md` is present at the `c691f7da` root (committed; worktree clean). Its `subq-writer-r1-round1` section (line 4045) has a Merge table (1 row: perf-timers `t3-perf-timers` `e54d8374`, merged `--no-ff`, with the conflict resolutions and a verdict basis), a Test results table with an exit for every check (perf-timers suite 0, full sweep 1621 runs / 1619 exit 0), and an Unresolved section. The two sweep failures it records (`mac/mesh/test/mesh-5.test.js`, `mac/mesh/test/pooled.test.js`) are `Cannot find module 'electron'`; both were re-run for this gate at `c691f7da` and at base `74c79590` and fail identically (exit 1) on both. Not modified by this gate.

## 2. Full Node sweep on this head

Standard set: every `shared/test/*.js` except `movebench.js`; every `mac/test/*.js` except the two Electron suites (`mirror-toolbar-electron.js`, `wake-watch.js`), with `phoneview-fold.js`, `menu-bar-title.test.js` and `direct-pairing.test.js` under `node --test` as CI does; the four mesh suites (`phones`, `autojoin`, `kvm-portals`, `kvm-portal-return`) plus the change's own `perf-timers` suite; `ios-developer-sign.test.js` under `node --test`; `tools/twindesk-mcp/test.js`; all `tools/build/*.test.sh` fixtures; and `node --check` on every tracked `*.js` outside `web/` and `node_modules`.

Interpreter: the repo pin, Node 22.24.0 (`~/orca/tmp/node-22.24.0/bin`). This worktree has no `node_modules`, so first-pass failures were re-run with `NODE_PATH` at the coordinator `node_modules` (ws 8.x). Script: `~/orca/tmp/t3-subq-writer-r1-round1-sweep.sh`; log `~/orca/tmp/t3-subq-writer-r1-round1-sweep.log`; summary `~/orca/tmp/t3-subq-writer-r1-round1-sweep-summary.txt`.

| Section | First pass | NODE_PATH re-run |
|---|---|---|
| shared (374) | 362 pass, 12 fail | 12 pass |
| mac (88) | 81 pass, 7 fail | 7 pass |
| mesh + MCP (7, incl. `perf-timers`) | 6 pass, 1 fail | 1 pass |
| build fixtures (7) | 7 pass, 0 fail | - |
| syntax aggregate (tracked `*.js`) | ok, 0 bad | - |
| **Total** | **456 pass, 20 fail** | **20 pass, 0 fail** |

All 20 first-pass failures were `Cannot find module 'ws'`; every one passed with `NODE_PATH` set. No other failure and no flake: `RERUN pass=20 fail=0`. Whole sweep: **476 green, 0 remaining failures**. The change's own suite, `mac/mesh/test/perf-timers.test.js`, exits 0 (3 passed: KVM keep-alive, server liveness, link keep-alive).

The two Electron-only mesh suites excluded from the standard set (`mesh-5`, `pooled`) were run separately at this head and at base `74c79590`: all four runs exit 1 with `Cannot find module 'electron'`, so they are environmental and not a merge regression.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` at gate time -> `74c7959098e651842828771708ff3df671db108e`, the CURRENT `alexfoxtm/main` and the candidate's base.
- `git merge-base --is-ancestor 74c79590 HEAD` -> exit 0. Fast-forward: **YES**.
- `git rev-list --left-right --count 74c79590...HEAD` -> `0	2` (0 behind, 2 ahead: `e54d8374`, `c691f7da`).
- Main has not moved past the candidate's base, so no rebase is needed.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is the fork (`alexfoxtm`/`origin` -> `github.com/alexfoxtm/TwinDesk`) only. The gate branch has no upstream configured.
- Exact-SHA comparison of all `upstream/*` and `duodesk/*` remote-tracking tips against every commit in `74c79590..HEAD` (2 commits): 0 matches. No commit subject in the range names upstream, duodesk, Inuka or 0xCodez.

## Deliverables

Exactly one gate markdown, `gate-push.md` (untracked), plus the verified `receipt.md`. No other file changed.

## Verdict

**GO.** Basis: receipt present with merge table and exits; full Node sweep green (476/476, every first-pass failure re-run to 0; the change's own `perf-timers` suite green); `c691f7da` is a fast-forward onto the current `alexfoxtm/main` (`74c79590`, the candidate's base; 0 behind / 2 ahead); no upstream or duodesk ref is involved. Not pushed.

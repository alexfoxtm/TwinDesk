# Fork push gate: round 1/3 (74c79590, t3-push-gate-30)

- Gate commit under test: `74c79590` (branch `t3-push-gate-30`, worktree `~/orca/tmp/t3-push-gate-30`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `74c79590` root (committed; worktree clean). Its first section, the `t3-integrated-final2` integration receipt, has a Merge table (31 rows: 29 lanes, each with its SHA, result and verdict basis; the `nospec-sweep` row recorded as no such lane; the gaps re-run heads skipped as duplicates), a Test results table with an exit for every check (shared fixtures 0 each, Mac suites 0 each, Mac/Mesh gate 0 each, MCP 0, build fixtures 0 each, Go tests 0, syntax 0 each, Swift and Android label checks 0), and an Unresolved section. Its 3 whole-sweep failures are recorded with causes: two mesh suites fail only for a missing Electron install, identically on base; the third was an integration gap in `switch.test.js`, fixed after and green (exit 0) in the receipt. The receipt is the union of the merged lane receipts. Not modified by this gate.

Note: the head commit's subject says `t3-consol-final` while the first receipt section is headed `t3-integrated-final2`; the receipt content is present and complete either way.

## 2. Full Node sweep on this head

Standard set: every `shared/test/*.js` except `movebench.js`; every `mac/test/*.js` except the two Electron suites (`mirror-toolbar-electron.js`, `wake-watch.js`), with `phoneview-fold.js`, `menu-bar-title.test.js` and `direct-pairing.test.js` under `node --test` as CI does; the four mesh suites (`phones`, `autojoin`, `kvm-portals`, `kvm-portal-return`); `ios-developer-sign.test.js` under `node --test`; `tools/twindesk-mcp/test.js`; all seven `tools/build/*.test.sh` fixtures; and `node --check` on every tracked `*.js` outside `web/` and `node_modules`.
Interpreter: the repo pin, Node 22.24.0 (`~/orca/tmp/node-22.24.0/bin`). This worktree has no `node_modules`, so first-pass failures were re-run with `NODE_PATH` at the coordinator `node_modules` (ws 8.x). Script: `~/orca/tmp/t3-push-gate-30-sweep.sh`; log `~/orca/tmp/t3-push-gate-30-sweep.log`; summary `~/orca/tmp/t3-push-gate-30-sweep-summary.txt`.

| Section | First pass | NODE_PATH re-run |
|---|---|---|
| shared (374) | 362 pass, 12 fail | 12 pass |
| mac (88) | 81 pass, 7 fail | 7 pass |
| mesh + MCP (6) | 5 pass, 1 fail | 1 pass |
| build fixtures (7) | 7 pass, 0 fail | - |
| syntax aggregate (tracked `*.js`) | ok, 0 bad | - |
| **Total** | **455 pass, 20 fail** | **20 pass, 0 fail** |

All 20 first-pass failures were `Cannot find module 'ws'`; every one passed with `NODE_PATH` set. No other failure and no flake: `RERUN pass=20 fail=0`. Whole sweep: **475 green, 0 remaining failures**.

### web-socket-liveness and its pre-fix mutant

- `shared/test/web-socket-liveness.js` is in the shared set above: exit 0 at this head.
- Pre-fix mutant: `web/app.js` replaced with `f311f323^:web/app.js` (the app before the socket follow-up) and the head test kept. Exit **1**, `AssertionError: a new socket is dialed without waiting for onclose` (`shared/test/web-socket-liveness.js:196`). Restored; diff against head empty.
- Targeted mutant: only `stopHeartbeat();` removed from `lostSocket()`. Exit **1**, at `shared/test/web-socket-liveness.js:237` ("the replacement is not closed for the old socket's missed heartbeats"), the regression this commit adds. Restored; diff against head empty.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` at gate time -> `aec909eb2d1966a06a0758232aeefda63d4f293a`, the CURRENT `alexfoxtm/main`.
- `git merge-base --is-ancestor aec909eb HEAD` -> exit 0. Fast-forward: **YES**.
- `git rev-list --left-right --count aec909eb...HEAD` -> `0	3` (0 behind, 3 ahead: `f311f323`, `6afeb818`, `74c79590`).

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is the fork (`alexfoxtm`/`origin` -> `github.com/alexfoxtm/TwinDesk`) only. The gate branch has no upstream configured.
- Exact-SHA comparison of all `upstream/*` and `duodesk/*` remote-tracking tips against every commit in `aec909eb..HEAD` (3 commits): 0 matches. No commit subject in the range names upstream, duodesk, Inuka or 0xCodez.

## Deliverables

Exactly one gate markdown, `gate-push.md` (untracked), plus the verified `receipt.md`. No other file changed.

## Verdict

**PUSH-GO.** Basis: receipt present with merge table and exits; full Node sweep green (475/475, every first-pass failure re-run to 0), web-socket-liveness green with both pre-fix and targeted mutants red; `74c79590` is a fast-forward onto the current `alexfoxtm/main` (`aec909eb`, 0 behind / 3 ahead); no upstream or duodesk ref is involved. Not pushed.

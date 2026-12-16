# Fork push gate: round 1/3 (dc39d1e2, t3-integrated-next)

- Gate commit under test: `dc39d1e2` (branch `t3-push-gate-21b`, worktree `~/orca/tmp/t3-push-gate-21b`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.
- The brief's `t3-push-gate-21` worktree already existed for another sweep (candidate 16, gate-push.md present); left untouched, so this gate used a fresh branch/worktree.

## 1. Receipt

`receipt.md` is present at the `dc39d1e2` root (committed, worktree clean). Its top section (SubQ integrator round 1/3) carries a merge table of 7 rows, each with a verdict source and exits, a "Re-run on the integrated tree" exits table (applog 0, watchdog 0, peer logs 0, display config id 0, BLE serve pin 0, embedded tailnet 0, EPERM Gradle 0, reachability 0), and a Blocked list. Every non-merge commit in `main..HEAD` is a lane named in the table or a receipt commit; none is unaccounted.

## 2. Full Node sweep on this head

The standard set: the hosted CI shared job (every `shared/test/*.js` except `movebench.js`, the named Mac fork/phone/menu-bar/Direct-pairing/MCP suites, `node --check` on tracked `*.js` outside `web/` and `node_modules`), the macOS job's remaining `mac/test/*.js` except the two Electron suites (`mirror-toolbar-electron.js`, `wake-watch.js`), an extra `node --test` of `mac/test/ios-developer-sign.test.js`, and all seven `tools/build/*.test.sh` fixtures.
Interpreter: Node 22.24.0 (`~/orca/tmp/node-22.24.0/bin`). `NODE_PATH` pointed at the coordinator `node_modules` for the whole sweep. Script: `~/orca/tmp/t3-push-gate-21b-sweep.sh`, log `~/orca/tmp/t3-push-gate-21b-sweep.log`.

| Run | Pass | Fail |
|---|---|---|
| Full sweep | 464 | 0 |

`SWEEP_PASS=464 SWEEP_FAIL_COUNT=0`, script exit 0.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` at gate time -> `17c2f1c6b7d55ed2e260b058da4a4cdfcd223638` (current `alexfoxtm/main`; it moved from `eef91d92` during the gate, both are ancestors).
- `git merge-base --is-ancestor 17c2f1c6 HEAD` -> exit 0. Fast-forward: **YES**.
- Base used: `17c2f1c6`. `git rev-list --left-right --count 17c2f1c6...HEAD` -> `0\t17` (0 behind, 17 ahead).

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is the fork (`alexfoxtm`/`origin` -> `github.com/alexfoxtm/TwinDesk`) only.
- Exact-SHA comparison of all `upstream/*` and `duodesk/*` remote-tracking tips against every commit in `main..HEAD`: 0 matches.

## Deliverables

Exactly one gate markdown, `gate-push.md` (untracked), plus the verified `receipt.md`. No other file changed.

## Verdict

**PUSH-GO.** Receipt present with merge table and exits; full Node sweep green (464/464); fast-forward onto `17c2f1c6`; no upstream or duodesk ref involved.

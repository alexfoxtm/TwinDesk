# Fork push gate: round 1/3 (SubQ, gate commit affdeb8f)

- Gate commit under test: `affdeb8f` (`receipt: integration round 1/3`), branch content `t3-integrated-next2`
- Worktree: `~/orca/tmp/t3-push-gate-22-subq` (detached at `affdeb8f`). The brief's path `~/orca/tmp/t3-push-gate-22` was taken over mid-run by a concurrent process working on a different commit (`6275b350`), so this gate ran in a private worktree and did not touch it.
- Read-only: no push, no build, no install, no device. Only `git ls-remote` / `git fetch` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `affdeb8f` root (committed, worktree clean). Its top section (integrated `t3-integrated-next2`) carries:

- the merge table: seven lanes (M14 `6ca88946`, M15 `17c2f1c6`, M16 `f93cb514`, `t3-docs-applog` `8416e20f`, `t3-display-pin` `2055dfc9`, `t3-ble-serve-pin` `5c8380cd`, `t3-eperm-pin` `b5323588`) with merge commits, verdict sources and exits per lane;
- a re-run table with an exit for every check: applog 0, watchdog 0, peer logs 0, display config id 0, BLE serve 0, embedded tailnet 0, EPERM Gradle 0, reachability 0;
- a Blocked section (`t3-perf-timers`, `t3-mesh-wire` SHA) and an Already-in-base list.

Every exit the receipt names is consistent with the full sweep below (all green).

## 2. Full Node sweep on this head

The standard set: the hosted CI shared job (every `shared/test/*.js` except `movebench.js`, the named Mac fork/phone/menu-bar/Direct-pairing/MCP suites, `node --check` on tracked `*.js` outside `web/` and `node_modules`), the macOS job's remaining `mac/test/*.js` except the two Electron suites (`mirror-toolbar-electron.js`, `wake-watch.js`), an extra `node --test` of `mac/test/ios-developer-sign.test.js`, and all seven `tools/build/*.test.sh` fixtures.
Interpreter: the repo pin, Node 22.24.0 (`~/orca/tmp/node-22.24.0/bin`). `NODE_PATH` pointed at the coordinator `node_modules` for the whole sweep. Script: `~/orca/tmp/t3-push-gate-22-subq-sweep.sh`, log `~/orca/tmp/t3-push-gate-22-subq-sweep.log`.

| Run | Pass | Fail |
|---|---|---|
| Full sweep | 464 | 0 |

`SWEEP_PASS=464 SWEEP_FAIL_COUNT=0`, script exit 0. Every check exits 0, including `mac/test/embedded-tailnet.test.js`, `shared/test/ble-serve.js`, `mac/test/displays-config-id.js`, the applog/watchdog/peerlogs trio, all seven `tools/build` fixtures and the syntax check.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `dc39d1e2debe5a91434524c7899c11b016b2412d`, the CURRENT `alexfoxtm/main` at gate time.
- `git merge-base --is-ancestor alexfoxtm/main HEAD` -> exit 1. Fast-forward: **NO**.
- Merge base `5c8380cd`; `git rev-list --left-right --count alexfoxtm/main...HEAD` -> `8\t8` (8 behind, 8 ahead). Current main `dc39d1e2` is the same seven-lane integration re-done on the `t3-integrated-next` base, so the content is largely equivalent but the history has diverged.
- Branch base when the receipt was written: `eef91d92` (was main then; it is now 8 commits behind).

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is the fork (`alexfoxtm`/`origin` -> `github.com/alexfoxtm/TwinDesk`) only.
- None of the 19 commits in `eef91d92..HEAD` (8 in `alexfoxtm/main..HEAD`) is an `upstream/*` or `duodesk/*` ref tip (exact-SHA comparison against all 21 remote-tracking tips: 0 matches).

## Deliverables

This gate added exactly one markdown, `gate-push.md` (untracked, in the private worktree), plus the verified `receipt.md`. No other file changed.

## Verdict

**PUSH-NO-GO.** The receipt is present with its merge table and exits, the full Node sweep is green (464/464), and no upstream or duodesk ref is involved, but `affdeb8f` is no longer a fast-forward onto the current `alexfoxtm/main` (`dc39d1e2`): 8 behind, 8 ahead, merge base `5c8380cd`. Re-integrate onto current main before pushing.

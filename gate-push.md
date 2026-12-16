# Fork push gate: round 1/3 (cc4d7d06, t3-mopup-rebase)

- Gate commit under test: `cc4d7d06` (branch `t3-push-gate-26`, worktree `~/orca/tmp/t3-push-gate-26`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `cc4d7d06` root (committed, worktree clean). It is a union of the stack's receipts, each with a merge table and a test-results table whose every check carries an exit (e.g. the mopup-2 section: merge table row 1 coldstart `a16f29ec` -> `77eaa06b`, row 2 mesh-wire `d9cc0a7b` already-in; exits at "Test results (exit read from the log)"; Unresolved: none). The top consol section's merge table is at the root, while its continuation (Skipped / Already in / test exits / Unresolved) landed further down inside the multifinger section; all of its content is present, just split by the union resolution. Not a content loss. Left unmodified by this gate.

Every exit the receipt names is consistent with the full sweep below (all green).

## 2. Full Node sweep on this head

The standard set: the hosted CI shared job (every `shared/test/*.js` except `movebench.js`, the named Mac fork/phone/menu-bar/Direct-pairing/MCP suites, `node --check` on tracked `*.js` outside `web/` and `node_modules`), the macOS job's remaining `mac/test/*.js` except the two Electron suites (`mirror-toolbar-electron.js`, `wake-watch.js`), an extra `node --test` of `mac/test/ios-developer-sign.test.js`, and all seven `tools/build/*.test.sh` fixtures.
Interpreter: the repo pin, Node 22.24.0 (`~/orca/tmp/node-22.24.0/bin`). `NODE_PATH` pointed at the coordinator `node_modules`. Script: `~/orca/tmp/t3-push-gate-26-sweep.sh`, log `~/orca/tmp/t3-push-gate-26-sweep.log`.

| Run | Pass | Fail |
|---|---|---|
| Full sweep, run 1 | 473 | 0 |

`SWEEP_PASS=473 SWEEP_FAIL_COUNT=0`, script exit 0. No `iossign`/`fork-ssh` flake appeared, so no re-run and no base comparison was needed.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `a7ce89d5fb5fa586bd6a6e253652eefcad2d9b1b`, the CURRENT `alexfoxtm/main` at gate time.
- `git merge-base --is-ancestor a7ce89d5 HEAD` -> exit 0. Fast-forward: **YES**.
- Base used: `a7ce89d5`. `git rev-list --left-right --count a7ce89d5...HEAD` -> `0\t23` (0 behind, 23 ahead).

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is the fork (`alexfoxtm`/`origin` -> `github.com/alexfoxtm/TwinDesk`) only.
- Exact-SHA comparison of all 19 `upstream/*` and `duodesk/*` remote-tracking tips against every commit in `a7ce89d5..HEAD`: 0 matches.

## Deliverables

Exactly one gate markdown, `gate-push.md` (untracked), plus the verified `receipt.md`. No other file changed.

## Verdict

**PUSH-GO.** Receipt present with merge tables and exits; full Node sweep green (473/473, no flakes); fast-forward onto `a7ce89d5`; no upstream or duodesk ref involved.

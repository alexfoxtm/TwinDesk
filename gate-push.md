# Fork push gate: round 1/3 (SubQ, gate commit d3a603e5)

- Gate commit under test: `d3a603e5` (`receipt: t3-integrated-mopup-2 round 1/3`)
- Worktree: `~/orca/tmp/t3-push-gate-25` (branch `t3-push-gate-25` at `d3a603e5`, worktree clean)
- Read-only: no push, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `d3a603e5` root (committed, worktree clean; it is the commit's only change). Its top section (integrated `t3-integrated-mopup-2`) carries:

- the merge table: two lanes (`t3-perf-coldstart` `a16f29ec`, merged `--no-ff` as `77eaa06b` with union conflicts in `receipt.md` and `docs/tests.md`; `t3-mesh-wire-pin` `d9cc0a7b`, already an ancestor of the base) with the result and verdict basis for each;
- a test-results table with an exit for every check: startup order 0, the five affected Mac suites 0 each, mesh wire 0, the twelve Mac gate suites 0 each, reachability 0 (`26 reachable, 0 not`);
- an Unresolved section: none, nothing pushed.

## 2. Full Node sweep on this head

Standard set: every `shared/test/*.js` except `movebench.js` (374), every `mac/test/*.js` except the two Electron suites `mirror-toolbar-electron.js` and `wake-watch.js` (88), the four mesh suites with `ws` on `NODE_PATH` (`phones`, `autojoin`, `kvm-portals`, `kvm-portal-return`), `node --test mac/test/ios-developer-sign.test.js`, `tools/twindesk-mcp/test.js`, all seven `tools/build/*.test.sh` fixtures, and `node --check` on every tracked `*.js` outside `web/` and `node_modules` (aggregate, clean).

Interpreter: the repo pin, Node 22.24.0 (`~/orca/tmp/node-22.24.0/bin`). Script: `~/orca/tmp/t3-push-gate-25-sweep.sh`, log `~/orca/tmp/t3-push-gate-25-sweep.log`, summary `~/orca/tmp/t3-push-gate-25-sweep-summary.txt`.

| Run | Pass | Fail |
|---|---|---|
| First pass, plain `node` | 455 | 20 |
| The 20 failures re-run with `NODE_PATH` = coordinator `node_modules` | 20 | 0 |
| **Effective** | **475** | **0** |

Every first-pass failure is `Cannot find module 'ws'` (re-checked per file), and the coordinator `node_modules` holds only `ws`; each passes on re-run. Nothing is left red.

## 3. Fast-forward

- Base: `3f174670e7438c0b944def56ff5b6e1a53aa6d17`, the merge-base of the branch and main (it was `alexfoxtm/main` at the gate-24 run).
- `git ls-remote alexfoxtm refs/heads/main` -> `a7ce89d5fb5fa586bd6a6e253652eefcad2d9b1b`, the CURRENT `alexfoxtm/main` at gate time. Main moved past the base: 7 commits are on main that the branch lacks.
- `git merge-base --is-ancestor a7ce89d5 HEAD` -> exit 1. Fast-forward: **NO**.
- `git rev-list --left-right --count a7ce89d5...HEAD` -> `7	22` (7 behind, 22 ahead).

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is the fork (`alexfoxtm`/`origin` -> `github.com/alexfoxtm/TwinDesk`) only.
- None of the 24 commits in `3f174670..HEAD` is an `upstream/*` or `duodesk/*` ref tip (exact-SHA comparison against all local remote-tracking tips: 0 matches).

## Deliverables

This gate added exactly one markdown, `gate-push.md` (untracked, in the gate worktree), plus the verified `receipt.md`. No other file changed.

## Verdict

**PUSH-NO-GO.** The receipt is present with its merge table and exits, and the full Node sweep is green (475/475 effective, every first-pass failure re-run to 0), and no upstream or duodesk ref is involved. But `d3a603e5` is NOT a fast-forward onto the current `alexfoxtm/main`: main is `a7ce89d5`, the branch base is `3f174670`, and main has 7 commits the branch lacks (7 behind / 22 ahead). Main must be merged into the candidate and the gate re-run before a push.

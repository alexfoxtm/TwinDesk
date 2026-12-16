# Fork push gate: round 1/3 (SubQ, gate commit a7ce89d5)

- Gate commit under test: `a7ce89d5` (`receipt: t3-integrated-consol round 1/3 (merge table, verdicts, exits)`)
- Worktree: `~/orca/tmp/t3-push-gate-24` (branch `t3-push-gate-24` at `a7ce89d5`, worktree clean)
- Read-only: no push, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `a7ce89d5` root (committed, worktree clean; it is the commit's only change). Its top section (integrated `t3-integrated-consol`) carries:

- the merge table: four lanes (`t3-orient-race` `cc46e5ed`, `t3-installer-live` `711621ef`, `t3-installer-cleanup` `a6ed4115`, `t3-kb-unicode` `c8ca0310`) with merge results, conflicts and the verdict basis for each;
- a test-results table with an exit for every check: iOS orientation ask 0, soft keys 0, embedded screen 0, helper parse 0, Mac text input 0, Mac mods input 0, mesh streams 0 (40 passed), three fork-install suites 0 each, full shared sweep 0 (372 files run, 0 failed), `node --check` on the 7 changed `.js` 0 each;
- an Unresolved section (`socket-timeout` and `mesh-wire` SHAs missing; no iOS app build; nothing pushed).

## 2. Full Node sweep on this head

Standard set: every `shared/test/*.js` except `movebench.js` (372), every `mac/test/*.js` except the two Electron suites `mirror-toolbar-electron.js` and `wake-watch.js` (86), the four mesh suites with `ws` on `NODE_PATH` (`phones`, `autojoin`, `kvm-portals`, `kvm-portal-return`), `node --test mac/test/ios-developer-sign.test.js`, `tools/twindesk-mcp/test.js`, all seven `tools/build/*.test.sh` fixtures, and `node --check` on every tracked `*.js` outside `web/` and `node_modules` (aggregate, clean).

Interpreter: the repo pin, Node 22.24.0 (`~/orca/tmp/node-22.24.0/bin`). Script: `~/orca/tmp/t3-push-gate-24-sweep.sh`, log `~/orca/tmp/t3-push-gate-24-sweep.log`, summary `~/orca/tmp/t3-push-gate-24-sweep-summary.txt`.

| Run | Pass | Fail |
|---|---|---|
| First pass, plain `node` | 451 | 20 |
| The 20 failures re-run with `NODE_PATH` = coordinator `node_modules` | 20 | 0 |
| **Effective** | **471** | **0** |

The 20 first-pass failures are all `Cannot find module 'ws'`, except `mac/test/fork-ssh-isolation.test.js` ("a late close keeps the replacement fork entry"), which is a timing flake: it also fails on `alexfoxtm/main` `3f174670` and passes on re-run here. The coordinator `node_modules` holds only `ws`, so every first-pass failure is that missing module or that flake, and each passes on re-run. Nothing is left red.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `3f174670e7438c0b944def56ff5b6e1a53aa6d17`, the CURRENT `alexfoxtm/main` at gate time.
- `git merge-base --is-ancestor 3f174670 HEAD` -> exit 0. Fast-forward: **YES**.
- `git rev-list --left-right --count 3f174670...HEAD` -> `0	9` (0 behind, 9 ahead).
- Base used: `3f174670`, the current `alexfoxtm/main`. The 9 commits are this round's lanes and merges.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is the fork (`alexfoxtm`/`origin` -> `github.com/alexfoxtm/TwinDesk`) only.
- None of the 9 commits in `3f174670..HEAD` is an `upstream/*` or `duodesk/*` ref tip (exact-SHA comparison against all local remote-tracking tips: 0 matches).

## Deliverables

This gate added exactly one markdown, `gate-push.md` (untracked, in the gate worktree), plus the verified `receipt.md`. No other file changed.

## Verdict

**PUSH-GO.** The receipt is present with its merge table and exits, the full Node sweep is green (471/471 effective, every first-pass failure re-run to 0), `a7ce89d5` is a fast-forward onto the current `alexfoxtm/main` (`3f174670`, 0 behind / 9 ahead), and no upstream or duodesk ref is involved.

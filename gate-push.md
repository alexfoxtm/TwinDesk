# Fork push gate: round 1/3 (SubQ, gate commit a8362645)

- Gate commit under test: `a8362645` (`receipt: record the t3-integrated-android integration`)
- Worktree: `~/orca/tmp/t3-push-gate-27` (branch `t3-push-gate-27` at `a8362645`, worktree clean)
- Read-only: no push, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `a8362645` root (committed, worktree clean; it is the commit's only change). Its `t3-integrated-android` section carries:

- the merge table: two lanes (`t3-android-unicode-2` `3e34056c` merged as `6cda8643`; `t3-android-unicode-3` `20fa34b3` merged as `e5272e73`) with the conflicts and their resolutions, and the ancestry note (r3 stacked on r2);
- a test-results table with an exit for every check: viewer viewport 0, viewer parses ES2019 0, key-mod parity 0, full i18n set (19 files) 0 each, release-matrix 0 (`release matrix fixtures passed`);
- an Unresolved section (none; nothing pushed).

## 2. Full Node sweep on this head

Standard set: every `shared/test/*.js` except `movebench.js` (374), every `mac/test/*.js` except the two Electron suites `mirror-toolbar-electron.js` and `wake-watch.js` (88), the four mesh suites with `ws` on `NODE_PATH` (`phones`, `autojoin`, `kvm-portals`, `kvm-portal-return`), `node --test mac/test/ios-developer-sign.test.js`, `tools/twindesk-mcp/test.js`, all seven `tools/build/*.test.sh` fixtures, and `node --check` on every tracked `*.js` outside `web/` and `node_modules` (aggregate, clean).

Interpreter: the repo pin, Node 22.24.0 (`~/orca/tmp/node-22.24.0/bin`). Script: `~/orca/tmp/t3-push-gate-27-sweep.sh`, log `~/orca/tmp/t3-push-gate-27-sweep.log`, summary `~/orca/tmp/t3-push-gate-27-sweep-summary.txt`.

| Run | Pass | Fail |
|---|---|---|
| First pass, plain `node` | 455 | 20 |
| The 20 failures re-run with `NODE_PATH` = coordinator `node_modules` | 20 | 0 |
| **Effective** | **475** | **0** |

Every one of the 20 first-pass failures is the missing `ws` module (each failure's output contains `Cannot find module 'ws'`; the coordinator `node_modules` holds only `ws`), and each passes on the `NODE_PATH` re-run. Nothing is left red.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `cc4d7d069a2d51112d221298148266dc4f36797e`, the CURRENT `alexfoxtm/main` at gate time.
- `git merge-base --is-ancestor cc4d7d06 HEAD` -> exit 0. Fast-forward: **YES**.
- `git rev-list --left-right --count cc4d7d06...HEAD` -> `0	5` (0 behind, 5 ahead).
- Base used: `cc4d7d06`, the current `alexfoxtm/main`.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is the fork (`alexfoxtm`/`origin` -> `github.com/alexfoxtm/TwinDesk`) only.
- None of the 5 commits in `cc4d7d06..HEAD` is an `upstream/*` or `duodesk/*` ref tip (exact-SHA comparison against all local remote-tracking tips: 0 matches).

## Deliverables

This gate added exactly one markdown, `gate-push.md` (untracked, in the gate worktree), plus the verified `receipt.md`. No other file changed.

## Verdict

**PUSH-GO.** The receipt is present with its merge table and exits, the full Node sweep is green (475/475 effective, every first-pass failure re-run to 0), `a8362645` is a fast-forward onto the current `alexfoxtm/main` (`cc4d7d06`, 0 behind / 5 ahead), and no upstream or duodesk ref is involved.

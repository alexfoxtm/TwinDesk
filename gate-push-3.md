# Fork push gate: round 3/3 (third fork push)

- Gate commit under test: `962b448f` (branch `t3-push-gate-3`, worktree `~/orca/tmp/t3-push-gate-3`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `962b448f` root and carries the round-6 section: the merge table
(`t3-docs-validator-row` `d55246d0` -> `ed83f141`, no conflicts, only `docs/tests.md` and the lane
receipt carried), the test exits (release-matrix 0, reachability 0, about-fork-link 0), and
"Unresolved: None". The round-5 and older sections are preserved below it, with their merge tables
and exits. Left unmodified by this gate.

## 2. Full Node sweep on this head

Same sweep set as the `02f18b07` gate: every `shared/test/*.js` except `movebench.js` (359 files),
every `mac/test/*.js` except `mirror-toolbar-electron.js` and `wake-watch.js` (80 files), the four
mesh suites with `ws` on `NODE_PATH`, `node --test mac/test/ios-developer-sign.test.js`, and all
seven `tools/build/*.test.sh` fixtures. 451 checks total.

| Run | Pass | Fail |
|---|---|---|
| First run, plain `node` (mesh with `NODE_PATH`) | 433 | 18 |
| The 18 failures re-run with `NODE_PATH` = coordinator `node_modules` | 18 | 0 |
| **Effective** | **451** | **0** |

The 18 first-run failures are all `Cannot find module 'ws'` (12 shared, 6 mac; `ws` is installed by
CI, and nothing was installed in this worktree). Each passes on re-run with `NODE_PATH` set.
Nothing is left red:

- `ios-developer-sign` with `node --test`: exit 0.
- Mesh: phones, autojoin, kvm-portals, kvm-portal-return, all exit 0.
- `tools/build` fixtures, all exit 0: cache-retention, launcher-status, local-build, release-guard,
  release-matrix, release-verify, rollback-check.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `02f18b075f45a8d6462c9738120566d9a0856553`.
  `alexfoxtm/main` is `02f18b07`, one push past `af6eaabd` and exactly the round-2 gate commit, so it
  moved only by our own push (`af6eaabd` is an ancestor of `02f18b07`).
- `git merge-base --is-ancestor 02f18b07 962b448f` -> exit 0 (13 commits ahead). Fast-forward: **YES**.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is
  `alexfoxtm` (the fork) only.
- None of the 13 commits in `02f18b07..962b448f` is an `upstream/*` or `duodesk/*` ref tip
  (exact-SHA comparison over all 19 tips: 0 matches). The range is the round-5 lanes and the
  round-6 docs lane, with their receipts.

## Verdict

**PUSH-GO.** The receipt is present with its merge table and exits, the full sweep is green
(effective 451/451 after the `ws` re-runs), `alexfoxtm/main` is `02f18b07` (our own round-2 push) and
is an ancestor of `962b448f` so the push is a fast-forward, and no upstream or duodesk ref is involved.

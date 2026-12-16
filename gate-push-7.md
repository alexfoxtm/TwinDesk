# Fork push gate: round 1/3 (seventh fork push)

- Gate commit under test: `d410be30` (branch `t3-push-gate-7`, worktree `~/orca/tmp/t3-push-gate-7`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `d410be30` root. Its round-1 section (integrated candidate 8d-mini)
carries the merge table (`t3-mac-trscan` `5aed05bc`, conflict in `receipt.md` only, the candidate
stack kept and the lane receipt placed under it), a test-results table with an exit for every check
(mac-i18n 0, ios-i18n 0, i18n 0), and "Unresolved: None". The earlier candidate and lane sections
are preserved below it: 10 merge tables and 13 test-results tables in total, each with exits. Left
unmodified by this gate.

## 2. Full Node sweep on this head

The standard set: every `shared/test/*.js` except `movebench.js` (366 files), every
`mac/test/*.js` except `mirror-toolbar-electron.js` and `wake-watch.js` (82 files), the four mesh
suites with `ws` on `NODE_PATH`, `node --test mac/test/ios-developer-sign.test.js`, and all seven
`tools/build/*.test.sh` fixtures. 460 checks total.

| Run | Pass | Fail |
|---|---|---|
| First run, plain `node` (mesh with `NODE_PATH`) | 442 | 18 |
| The 18 failures re-run with `NODE_PATH` = coordinator `node_modules` | 18 | 0 |
| **Effective** | **460** | **0** |

The 18 first-run failures are all `Cannot find module 'ws'` (12 shared, 6 mac; `ws` is installed by
CI, and nothing was installed in this worktree). Each passes on re-run with `NODE_PATH` set.
Nothing is left red:

- `ios-developer-sign` with `node --test`: 34 tests, 34 pass, 0 fail.
- Mesh: phones, autojoin, kvm-portals, kvm-portal-return, all exit 0.
- `tools/build` fixtures, all exit 0: cache-retention, launcher-status, local-build, release-guard,
  release-matrix, release-verify, rollback-check.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `0b922e4597a9bd8d94e4663b1ae537b2b882d17a`.
- `git merge-base --is-ancestor 0b922e45 d410be30` -> exit 0 (2 commits ahead). Fast-forward: **YES**.
- Base used: `0b922e45`, the CURRENT `alexfoxtm/main` at gate time (the local `origin/main` ref is
  stale). The 2 commits in `0b922e45..d410be30` are `5aed05bc` (the lane) and the merge `d410be30`.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is
  `alexfoxtm` (the fork) only.
- None of the 2 commits in `0b922e45..d410be30` is an `upstream/*` or `duodesk/*` ref tip
  (exact-SHA comparison over all 19 tips: 0 matches).

## Verdict

**PUSH-GO.** The receipt is present with its merge table and exits, the full sweep is green
(effective 460/460 after the `ws` NODE_PATH re-runs), `alexfoxtm/main` is `0b922e45` and is an
ancestor of `d410be30` so the push is a fast-forward, and no upstream or duodesk ref is involved.

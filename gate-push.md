# Fork push gate: round 1/3

- Gate commit under test: `af6eaabd` (branch `t3-push-gate`, worktree `~/orca/tmp/t3-push-gate`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `af6eaabd` root and carries the round-3 section: the merge table
(`t3-ios-about-fork` `2362f144` -> `779d1f2d`, `t3-ios-i18n-fix` `28c3e6dd` -> `d49857c0`), the test
exits, and "Unresolved: None". The round-2 and round-1 sections are preserved below it, including
their merge tables and exits. Left unmodified by this gate.

## 2. Full Node sweep on this head

Same sweep lane M1 ran: every `shared/test/*.js` except `movebench.js` (358 files), every
`mac/test/*.js` except `mirror-toolbar-electron.js` and `wake-watch.js` (80 files), the four mesh
suites with `ws` on `NODE_PATH`, `node --test mac/test/ios-developer-sign.test.js`, and all seven
`tools/build/*.test.sh` fixtures. 450 checks total.

| Run | Pass | Fail |
|---|---|---|
| First run, plain `node` (mesh with `NODE_PATH`) | 432 | 18 |
| The 18 failures re-run with `NODE_PATH` = coordinator `node_modules` | 18 | 0 |
| **Effective** | **450** | **0** |

The 18 first-run failures are all `Cannot find module 'ws'` (12 shared, 6 mac; `ws` is installed by
CI, and nothing was installed in this worktree). Each passes on re-run with `NODE_PATH` set, as in
M1's sweep. Nothing is left red:

- `shared/test/ios-i18n.js`: exit 0 (`1193 texts in 8 languages, placeholders checked`). The only
  allowed failure (fixed separately in `28c3e6dd`) does not occur on this head.
- Mesh: phones 6/0, autojoin 6/0, kvm-portals 4/0, kvm-portal-return 18/0.
- `ios-developer-sign` with `node --test`: 34 tests, 34 pass, 0 fail.
- `tools/build` fixtures, all exit 0: cache-retention, launcher-status, local-build, release-guard,
  release-matrix, release-verify, rollback-check.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `e345b749b3b23800030a62c7ac71f820746a51ee`
  (still the expected `e345b749`).
- `git merge-base --is-ancestor e345b749 af6eaabd` -> exit 0. Fast-forward: **YES**.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is
  `alexfoxtm` (the fork) only.
- None of the 198 commits in `e345b749..af6eaabd` is an `upstream/*` or `duodesk/*` ref tip
  (exact-SHA comparison: 0 matches). The range is fork work, the integration lanes and receipts.

## Verdict

**PUSH-GO.** The receipt is present with its merge table and exits, the full sweep is green (the
only allowed failure, ios-i18n, does not occur), `alexfoxtm/main` is still `e345b749` and is an
ancestor of `af6eaabd` so the push is a fast-forward, and no upstream or duodesk ref is involved.

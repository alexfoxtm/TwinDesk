# Fork push gate: round 1/3 (fourth fork push)

- Gate commit under test: `d323741d` (branch `t3-push-gate-4`, worktree `~/orca/tmp/t3-push-gate-4`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `d323741d` root and carries the round-1/3 section for integrated
candidate 7: the merge table of seven cleared lanes (matrix-harden `71ad2de5`, upstreams-fix
`0d617429`, version-pin `5a5ca88c`, ios-about-2 `1c1b2428`, tv-about-pin `35d07cc2`, licence-pin
`67aa52cd` -> `b35b2e72`, mismatch-wording `85eb86e6` -> `be7db76b`), the test exits (release-matrix
0, about-fork-link 0, ios-i18n 0, i18n 0, web-i18n 0, android-i18n 0, web-fork-links 0,
candidate-evidence 0), and "Unresolved: None". Older sections are preserved below it. Left
unmodified by this gate.

## 2. Full Node sweep on this head

Same sweep set as the `962b448f` gate: every `shared/test/*.js` except `movebench.js` (359 files),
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

- `ios-developer-sign` with `node --test`: 34 tests, 34 pass, 0 fail.
- Mesh: phones, autojoin, kvm-portals, kvm-portal-return, all exit 0.
- `tools/build` fixtures, all exit 0: cache-retention, launcher-status, local-build, release-guard,
  release-matrix, release-verify, rollback-check.
- The receipt's own exit rows are inside this set and all exit 0.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `962b448f1a1cb87172bdd6b34ef3bca031f8e29c`
  (still the expected `962b448f`, the round-3 gate commit).
- `git merge-base --is-ancestor 962b448f d323741d` -> exit 0 (5 commits ahead). Fast-forward: **YES**.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is
  `alexfoxtm` (the fork) only.
- None of the 5 commits in `962b448f..d323741d` is an `upstream/*` or `duodesk/*` ref tip
  (exact-SHA comparison over all 19 tips: 0 matches). The range is the round-1 lane integration and
  the receipt.

## Verdict

**PUSH-GO.** The receipt is present with its merge table and exits, the full sweep is green
(effective 451/451 after the `ws` re-runs), `alexfoxtm/main` is still `962b448f` and is an ancestor of
`d323741d` so the push is a fast-forward, and no upstream or duodesk ref is involved.

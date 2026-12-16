# Fork push gate: round 2/3 (second fork push)

- Gate commit under test: `02f18b07` (branch `t3-push-gate-2`, worktree `~/orca/tmp/t3-push-gate-2`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `02f18b07` root and carries the round-4 section: the merge table
(`t3-web-fork-links` `1dcb5063` -> `7337c3de`, `t3-handset-about` `5626eea5` -> `00a3eef2`,
`t3-docs-about-rows` `786459de` -> `039e8937`), the test exits, and two Unresolved items (overlapping
`docs/tests.md` coverage rows; validator hardening and the UPSTREAMS fix deliberately absent). The
round-3, round-2 and round-1 sections are preserved below it, with their merge tables and exits.
Left unmodified by this gate.

## 2. Full Node sweep on this head

Same sweep set as the `af6eaabd` gate: every `shared/test/*.js` except `movebench.js` (359 files),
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
- The receipt's own exit rows are inside this set (`web-fork-links`, `about-fork-link`, `ios-i18n`,
  `i18n`, `web-i18n`, `android-i18n`, `candidate-evidence`) and all exit 0.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `af6eaabd93c38d16feef5ca3f4ba866238ce2b69`
  (still the expected `af6eaabd`).
- `git merge-base --is-ancestor af6eaabd 02f18b07` -> exit 0 (7 commits ahead). Fast-forward: **YES**.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is
  `alexfoxtm` (the fork) only.
- None of the 7 commits in `af6eaabd..02f18b07` is an `upstream/*` or `duodesk/*` ref tip
  (exact-SHA comparison: 0 matches). The range is the three integration lane merges and the receipt.

## Verdict

**PUSH-GO.** The receipt is present with its merge table and exits, the full sweep is green
(effective 451/451 after the `ws` re-runs), `alexfoxtm/main` is still `af6eaabd` and is an ancestor of
`02f18b07` so the push is a fast-forward, and no upstream or duodesk ref is involved.

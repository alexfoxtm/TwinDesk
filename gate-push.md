# Fork push gate: round 1/3

- Gate commit under test: `2612912e` (branch `t3-push-gate-10`, worktree `~/orca/tmp/t3-push-gate-10`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `2612912e` root. Its top section (integrated candidate 8h) carries
the merge table (`t3-enjs-backfill` `0f78a948` -> merge `b9223c05`), a test-results table with an
exit for every check (i18n, android-i18n, ios-i18n, web-i18n, the other i18n suites, catalogs,
packaging, release-matrix: all 0), and "Unresolved: None". The earlier candidate and lane sections
are preserved below it, each with its merge table and exits. Left unmodified by this gate.

## 2. Full Node sweep on this head

Same sweep the earlier gate rounds ran: every `shared/test/*.js` except `movebench.js` (367 files),
every `mac/test/*.js` except `mirror-toolbar-electron.js` and `wake-watch.js` (82 files), the four
mesh suites with `ws` on `NODE_PATH`, `node --test mac/test/ios-developer-sign.test.js`, and all
seven `tools/build/*.test.sh` fixtures. 461 checks total.

| Run | Pass | Fail |
|---|---|---|
| First run, plain `node` (mesh with `NODE_PATH`) | 443 | 18 |
| The 18 failures re-run with `NODE_PATH` = coordinator `node_modules` | 18 | 0 |
| **Effective** | **461** | **0** |

The 18 first-run failures are all `Cannot find module 'ws'` (12 shared, 6 mac; `ws` is installed by
CI, and nothing was installed in this worktree). Each passes on re-run with `NODE_PATH` set.
Nothing is left red:

- `shared/test/ios-i18n.js`: exit 0.
- Mesh: phones, autojoin, kvm-portals, kvm-portal-return, all exit 0.
- `ios-developer-sign` with `node --test`: 34 pass, 0 fail.
- `tools/build` fixtures, all exit 0, including `release matrix fixtures passed`.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `0b922e4597a9bd8d94e4663b1ae537b2b882d17a`.
- `git merge-base --is-ancestor 0b922e45 2612912e` -> exit 0. Fast-forward: **YES**.
- Base used: `0b922e45`, the CURRENT `alexfoxtm/main` at gate time (local `origin/main` is stale at
  `e3c237f5`). The 20 commits in `0b922e45..2612912e` are the candidate chain and receipts.
- The owner's note: `main` advances as the chain pushes, so this base is the one this gate used.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is
  `alexfoxtm` (the fork) only.
- None of the 20 commits in `0b922e45..2612912e` is an `upstream/*` or `duodesk/*` ref tip
  (exact-SHA comparison against every such tip: 0 matches).

## Verdict

**PUSH-GO.** The receipt is present with its merge table and exits, the full sweep is green
(461/461 after the `ws` NODE_PATH re-runs), `alexfoxtm/main` is `0b922e45` and is an ancestor of
`2612912e` so the push is a fast-forward, and no upstream or duodesk ref is involved.

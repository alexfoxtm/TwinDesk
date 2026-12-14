# Fork push gate: round 1/3

- Gate commit under test: `8cd90aae` (branch `t3-push-gate-8`, worktree `~/orca/tmp/t3-push-gate-8`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `8cd90aae` root. Its top section (integrated candidate 8d) carries the
merge table (`t3-port-recvlink` `0c572e05` -> `1e245910`), a test-results table with an exit for
every check (13 checks: foldershare-links, foldershare-folders, foldershare-multiple,
foldershare-quiet, foldermenu, folder-sync, drop, drop-async, drop-routes, filedrop-mesh,
received-names, web-upload, release-matrix: all 0), and "Unresolved: None". The earlier candidate and
lane sections are preserved below it, with their merge tables and exits. Left unmodified by this gate.

## 2. Full Node sweep on this head

Same sweep lane M1 ran: every `shared/test/*.js` except `movebench.js` (367 files), every
`mac/test/*.js` except `mirror-toolbar-electron.js` and `wake-watch.js` (82 files), the four mesh
suites with `ws` on `NODE_PATH`, `node --test mac/test/ios-developer-sign.test.js`, and all seven
`tools/build/*.test.sh` fixtures. 461 checks total.

| Run | Pass | Fail |
|---|---|---|
| First run, plain `node` (mesh with `NODE_PATH`) | 443 | 18 |
| The 18 failures re-run with `NODE_PATH` = coordinator `node_modules` | 18 | 0 |
| **Effective** | **461** | **0** |

The 18 first-run failures are all `Cannot find module 'ws'` (12 shared, 6 mac; `ws` is installed by
CI, and nothing was installed in this worktree). Each passes on re-run with `NODE_PATH` set, as in
M1's sweep. Nothing is left red:

- `shared/test/ios-i18n.js`: exit 0 (`1193 texts in 8 languages, placeholders checked`).
- Mesh: phones, autojoin, kvm-portals, kvm-portal-return, all exit 0.
- `ios-developer-sign` with `node --test`: exit 0.
- `tools/build` fixtures, all exit 0: cache-retention, launcher-status, local-build, release-guard,
  release-matrix, release-verify, rollback-check.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `e3c237f556a3d616cdabf5f156f9cc8f67239d6e`.
- `git merge-base --is-ancestor e3c237f5 8cd90aae` -> exit 0. Fast-forward: **YES**.
- Base used: `e3c237f5`, the CURRENT `alexfoxtm/main` at gate time. The 21 commits in
  `e3c237f5..8cd90aae` are this round's lanes and receipts.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is
  `alexfoxtm` (the fork) only.
- None of the 21 commits in `e3c237f5..8cd90aae` is an `upstream/*` or `duodesk/*` ref tip
  (exact-SHA comparison: 0 matches).

## Verdict

**PUSH-GO.** The receipt is present with its merge table and exits, the full sweep is green
(461/461 after the `ws` NODE_PATH re-runs), `alexfoxtm/main` is `e3c237f5` and is an ancestor of
`8cd90aae` so the push is a fast-forward, and no upstream or duodesk ref is involved.

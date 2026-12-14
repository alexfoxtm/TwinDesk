# Fork push gate: round 1/3

- Gate commit under test: `e3c237f5` (branch `t3-push-gate-5`, worktree `~/orca/tmp/t3-push-gate-5`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `e3c237f5` root. Its round-1 section (integrated candidate 8) carries
the merge table (`t3-mesh-wire-pin` `d9cc0a7b` -> `b5c24861`, `t3-ios-keys-pin` `4ff0d2fd` ->
`e0cdddcf`), a test-results table with an exit for every check (phone-apps-wire, viewer-key-mods-parity,
the four mesh suites, about-fork-link, release-matrix: all 0), and "Unresolved: None". The earlier
candidate and lane sections are preserved below it, with their merge tables and exits. Left
unmodified by this gate.

## 2. Full Node sweep on this head

Same sweep lane M1 ran: every `shared/test/*.js` except `movebench.js` (360 files), every
`mac/test/*.js` except `mirror-toolbar-electron.js` and `wake-watch.js` (80 files), the four mesh
suites with `ws` on `NODE_PATH`, `node --test mac/test/ios-developer-sign.test.js`, and all seven
`tools/build/*.test.sh` fixtures. 452 checks total.

| Run | Pass | Fail |
|---|---|---|
| First run, plain `node` (mesh with `NODE_PATH`) | 434 | 18 |
| The 18 failures re-run with `NODE_PATH` = coordinator `node_modules` | 18 | 0 |
| **Effective** | **452** | **0** |

The 18 first-run failures are all `Cannot find module 'ws'` (12 shared, 6 mac; `ws` is installed by
CI, and nothing was installed in this worktree). Each passes on re-run with `NODE_PATH` set, as in
M1's sweep. Nothing is left red:

- `shared/test/ios-i18n.js`: exit 0 (`1193 texts in 8 languages, placeholders checked`).
- Mesh: phones, autojoin, kvm-portals, kvm-portal-return, all exit 0.
- `ios-developer-sign` with `node --test`: exit 0 (and exit 0 under plain `node` too).
- `tools/build` fixtures, all exit 0: cache-retention, launcher-status, local-build, release-guard,
  release-matrix, release-verify, rollback-check.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `962b448f1a1cb87172bdd6b34ef3bca031f8e29c`.
- `git merge-base --is-ancestor 962b448f e3c237f5` -> exit 0. Fast-forward: **YES**.
- Base used: `962b448f`, the CURRENT `alexfoxtm/main` at gate time (the local `origin/main` ref is
  stale at `02f18b07`). The 10 commits in `962b448f..e3c237f5` are this round's lanes and receipts.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is
  `alexfoxtm` (the fork) only.
- None of the 10 commits in `962b448f..e3c237f5` is an `upstream/*` or `duodesk/*` ref tip
  (exact-SHA comparison: 0 matches).

## Verdict

**PUSH-GO.** The receipt is present with its merge table and exits, the full sweep is green
(452/452 after the `ws` NODE_PATH re-runs), `alexfoxtm/main` is `962b448f` and is an ancestor of
`e3c237f5` so the push is a fast-forward, and no upstream or duodesk ref is involved.

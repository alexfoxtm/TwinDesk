# Fork push gate: round 1/3

- Gate commit under test: `0b922e45` (branch `t3-push-gate-6`, worktree `~/orca/tmp/t3-push-gate-6`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `0b922e45` root. Its round-1 section (integrated candidate 8c) carries
the merge table (six lanes: `sharedlink` `fde63df2`, `tile-harden` `72c342f3`, `gaps-456` `a880c245`,
`gaps-789-hardened` `86da6307`, `docs-pins` `4def02e8`, `vercode` `5907544e`), a test-results table
with an exit for every check (foldershare-links, android-power-tile, phoneview-camera-no-adb,
signer-view, notif-gear-settings, search-opens-gear, ui-feed-dblclick, ui-glass-updater-banner,
version-code, about-fork-link, release-matrix, ios-i18n: all 0), and "Unresolved: None". All six
lane SHAs are ancestors of the head. The earlier candidate and lane sections are preserved below it.
Left unmodified by this gate.

## 2. Full Node sweep on this head

Same standard set as gate-5: every `shared/test/*.js` except `movebench.js` (365 files), every
`mac/test/*.js` except `mirror-toolbar-electron.js` and `wake-watch.js` (82 files), the four mesh
suites with `ws` on `NODE_PATH`, `node --test mac/test/ios-developer-sign.test.js`, and all seven
`tools/build/*.test.sh` fixtures. 459 checks total.

| Run | Pass | Fail |
|---|---|---|
| First run, plain `node` (mesh with `NODE_PATH`) | 440 | 19 |
| The 18 `ws` failures re-run with `NODE_PATH` = coordinator `node_modules` | 18 | 0 |
| `mac/test/network-cache.js` re-run uncapped (it is a 36-test lock-probe suite) | 1 | 0 |
| **Effective** | **459** | **0** |

The 18 first-run failures are all `Cannot find module 'ws'` (12 shared, 6 mac; `ws` is installed by
CI, and nothing was installed in this worktree). Each passes on re-run with `NODE_PATH` set.
`mac/test/network-cache.js` only exceeded the sweep's per-test time cap; run without it, the log
reads `tests 36`, `pass 36`, `fail 0`, `NETWORK_CACHE_EXIT=0` (448 s). Nothing is left red:

- `shared/test/ios-i18n.js`: exit 0 (`1193 texts in 8 languages, placeholders checked`).
- Mesh: phones, autojoin, kvm-portals, kvm-portal-return, all exit 0.
- `ios-developer-sign` with `node --test`: exit 0.
- `tools/build` fixtures, all exit 0: cache-retention, launcher-status, local-build, release-guard,
  release-matrix, release-verify, rollback-check.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `e3c237f556a3d616cdabf5f156f9cc8f67239d6e`.
- `git merge-base --is-ancestor e3c237f5 0b922e45` -> exit 0. Fast-forward: **YES**.
- Base used: `e3c237f5`, the CURRENT `alexfoxtm/main` at gate time (the local `alexfoxtm/main` ref
  agrees; the local `origin/main` ref is stale at `02f18b07`). The 16 commits in
  `e3c237f5..0b922e45` are this round's six lanes and the receipt commit.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is
  `alexfoxtm` (the fork) only, and branch `t3-push-gate-6` has no upstream configured.
- None of the 16 commits in `e3c237f5..0b922e45` is an `upstream/*` or `duodesk/*` ref tip or tag
  (exact-SHA comparison: 0 matches), and no commit message names either remote.

## Verdict

**PUSH-GO.** The receipt is present with its six-lane merge table and exits, the full sweep is green
(459/459 after the `ws` NODE_PATH re-runs and the uncapped network-cache run), `alexfoxtm/main` is
`e3c237f5` and is an ancestor of `0b922e45` so the push is a fast-forward, and no upstream or
duodesk ref is involved.

# Fork push gate: round 1/3

- Gate commit under test: `3e6c4573` (branch `t3-push-gate-9`, worktree `~/orca/tmp/t3-push-gate-9`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `3e6c4573` root. Its round-1 section (integrated candidate 8e) carries
the merge table (one lane, `t3-docs-pins-2` `93088e38`, conflict in `receipt.md` only) and a
test-results table with an exit for every check: reachability, version-code, notif-gear,
search-opens-gear and mac-i18n, all exit 0. It ends "Unresolved: None". The earlier candidate and lane
sections are preserved below it, each with its own merge table and exits. Left unmodified by this gate.

## 2. Full Node sweep on this head

The standard set: every `shared/test/*.js` except `movebench.js` (366 files), every `mac/test/*.js`
except `mirror-toolbar-electron.js` and `wake-watch.js` (82 files), the four mesh suites with `ws` on
`NODE_PATH`, `node --test mac/test/ios-developer-sign.test.js`, and all seven `tools/build/*.test.sh`
fixtures. 460 checks total.

| Run | Pass | Fail |
|---|---|---|
| First run, plain `node` (mesh with `NODE_PATH`) | 442 | 18 |
| The 18 failures re-run with `NODE_PATH` = coordinator `node_modules` | 18 | 0 |
| **Effective** | **460** | **0** |

The 18 first-run failures are all `Cannot find module 'ws'` (12 shared, 6 mac; `ws` is installed by
CI, and nothing was installed in this worktree). Each passes on re-run with `NODE_PATH` set.
Nothing is left red. The four mesh suites (phones, autojoin, kvm-portals, kvm-portal-return) and
`ios-developer-sign` (both plain and `node --test`) exit 0, and all seven `tools/build` fixtures
(cache-retention, launcher-status, local-build, release-guard, release-matrix, release-verify,
rollback-check) exit 0.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `e3c237f556a3d616cdabf5f156f9cc8f67239d6e`.
- `git merge-base --is-ancestor e3c237f5 3e6c4573` -> exit 0. Fast-forward: **YES**.
- Base used: `e3c237f5`, the CURRENT `alexfoxtm/main` at gate time. The 20 commits in
  `e3c237f5..3e6c4573` are this round's lanes and receipts.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is
  `alexfoxtm` (the fork) only.
- None of the 20 commits in `e3c237f5..3e6c4573` is an `upstream/*` or `duodesk/*` ref tip
  (exact-SHA comparison against all 19 local tips: 0 matches).

## Deliverables

This gate added exactly one markdown, `gate-push.md`, plus the verified `receipt.md`. No other file
changed.

## Verdict

**PUSH-GO.** The receipt is present with its merge table and exits, the full sweep is green
(460/460 after the `ws` NODE_PATH re-runs), `alexfoxtm/main` is `e3c237f5` and is an ancestor of
`3e6c4573` so the push is a fast-forward, and no upstream or duodesk ref is involved.

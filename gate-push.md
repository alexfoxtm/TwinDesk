# Fork push gate: round 1/3 (gate 22, t3-integrated-final)

- Gate commit under test: `6275b350` (branch `t3-push-gate-22`, worktree `~/orca/tmp/t3-push-gate-22`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `6275b350` root. Its top section (integration of `t3-integrated-final`) carries:

- the merge table: 11 rows, ten merged items (`6ca88946`, `f93cb514`, `8416e20f`, `107798cf`, `66aacd9f`, `adb25432`, `83f987fb`, `9c9719f8`, plus M15 `17c2f1c6` already in base) and two skipped items (`socket-timeout` `00159ce1` and `orient` `cc46e5bd`, commit missing);
- a test-results table with an exit for every check: applog 0, watchdog 0, embedded tailnet 0 (6 pass), remote trackpad 0, media transport labels 0, web viewer reconnect 0, link-asleep 0 (3 pass), Android VoiceNote Gradle 0 (`BUILD SUCCESSFUL`), release-matrix 0;
- an "Unresolved" section (the two missing SHAs; nothing pushed).

Re-verified by this gate: all eight merged lane SHAs are ancestors of HEAD (`git merge-base --is-ancestor` -> 0 each); `00159ce1` and `cc46e5bd` are absent while `00159ce8` and `cc46e5ed` exist, as the receipt says. The earlier candidate and lane sections are preserved below it, unmodified.

## 2. Full Node sweep on this head

The standard set: every `shared/test/*.js` except `movebench.js` (371 files), every `mac/test/*.js` except `mirror-toolbar-electron.js` and `wake-watch.js` (84 files), the four mesh suites, `node --test mac/test/ios-developer-sign.test.js`, and the seven `tools/build/*.test.sh` fixtures. 467 checks, pinned Node 22.24.0 (`~/orca/tmp/node-22.24.0/bin`), `NODE_PATH` at the coordinator `node_modules` for the mesh suites and the re-runs.

| Run | Pass | Fail |
|---|---|---|
| First pass | 448 | 19 |
| `NODE_PATH` re-runs of all 19 | 19 | 0 |
| **Effective** | **467** | **0** |

All 19 first-pass misses were `Cannot find module 'ws'` under the default `NODE_PATH` (7 mac, 12 shared suites); each re-run with `NODE_PATH` exits 0. Nothing is left red.

## 3. Fast-forward

- Base used by the round: M15 `17c2f1c6`, pushed as `alexfoxtm/main` before this gate.
- `git merge-base --is-ancestor 17c2f1c6 6275b350` -> exit 0. Fast-forward against the base: **YES** (6275b350 is 22 commits ahead).
- At gate time `git ls-remote alexfoxtm refs/heads/main` -> `dc39d1e2debe5a91434524c7899c11b016b2412d`. Main moved during the gate.
- `git merge-base --is-ancestor dc39d1e2 6275b350` -> exit 1. Fast-forward against current main: **NO** (6275b350 is 16 ahead and 11 behind `dc39d1e2`).

The local `alexfoxtm/main` remote-tracking ref still reads `17c2f1c6`; the `ls-remote` read is authoritative.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is `alexfoxtm` (the fork) only.
- None of the 22 commits in `17c2f1c6..6275b350` is an `upstream/*` or `duodesk/*` ref tip (exact-SHA comparison against all 19 local tips: 0 matches).

## Deliverables

This gate added exactly one markdown, `gate-push.md` (untracked), plus the verified, unmodified `receipt.md`. No other file changed.

## Verdict

**PUSH-NO-GO.** The receipt is present with its merge table and exits, and the full sweep is green (467/467), but current `alexfoxtm/main` is `dc39d1e2` and is not an ancestor of `6275b350`: the push is not a fast-forward. Against the base `17c2f1c6` it is a fast-forward (22 ahead); merging or rebasing `dc39d1e2` and re-gating is what unblocks it.

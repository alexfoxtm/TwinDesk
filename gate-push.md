# Fork push gate: round 1/3 (candidate 11)

- Gate commit under test: `d8c9bebb` (branch `t3-push-gate-11`, worktree `~/orca/tmp/t3-push-gate-11`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `d8c9bebb` root. Its top section (integrated candidate 11) carries:

- the merge table: four lanes `t3-docs-pins-3` `f1f84602` -> `13b0d531`, `t3-allowlist-regen` `488d55f3` -> `e91fc754`,
  `t3-runbook-harden` `fc5bb1e2` -> `2f8be88e`, `t3-changelog-fix` `2b425817` -> `086f75e3`, each with its
  conflicts and resolution (docs lane: `docs/tests.md` and `receipt.md`; the other three: `receipt.md` union);
- a test-results table with an exit for every check: reachability 0 (26/26 reachable), 21 i18n suites 0 each
  (four window suites self-skip, "run with Electron", no `mac/node_modules`), release-matrix 0;
- an "Unresolved" section (two inherited items: Wi-Fi Direct row wording kept from main, one-directional i18n guard).

The earlier candidate and lane sections are preserved below it, each with its own merge table and exits.
Left unmodified by this gate.

## 2. Full Node sweep on this head

The standard set: every `shared/test/*.js` except `movebench.js` (367 files), every `mac/test/*.js`
except `mirror-toolbar-electron.js` and `wake-watch.js` (82 files), all seven `tools/build/*.test.sh`
fixtures, and `node --test mac/test/ios-developer-sign.test.js`. 457 checks total, each run with
`NODE_PATH` pointing at the coordinator `node_modules` (so `ws` resolves and nothing self-skips for it).

| Run | Pass | Fail |
|---|---|---|
| First pass (per-file cap 300 s) | 456 | 1 |
| `mac/test/network-cache.js` re-run alone, 20-min budget | 1 | 0 |
| **Effective** | **457** | **0** |

The single first-pass miss was `mac/test/network-cache.js`, killed by my per-file timeout (exit 124),
not by an assertion: it is a Darwin-only suite with deliberate 5-60 s waits. Re-run alone it reports
36 tests, 36 pass, 0 fail, exit 0 (443 s). Nothing is left red: all 367 shared suites, all 82 mac
suites, the seven `tools/build` fixtures (including `release matrix fixtures passed`), and the
`node --test` sign suite exit 0.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `9db270e0907c850014c9a572ba8548d15f621b48`.
- `git merge-base --is-ancestor 9db270e0 d8c9bebb` -> exit 0. Fast-forward: **YES**.
- Base used: `9db270e0`, the CURRENT `alexfoxtm/main` at gate time. `d8c9bebb` is 11 commits ahead of it
  (four lane merges, the lane commits, and the receipt).

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is
  `alexfoxtm` (the fork) only.
- None of the 11 commits in `9db270e0..d8c9bebb` is an `upstream/*` or `duodesk/*` ref tip
  (exact-SHA comparison against all 61 local tips: 0 matches).

## Deliverables

This gate added exactly one markdown, `gate-push.md` (untracked), plus the verified `receipt.md`.
No other file changed.

## Verdict

**PUSH-GO.** The receipt is present with its merge table and exits, the full sweep is green
(457/457, the one timeout re-run to a pass), `alexfoxtm/main` is `9db270e0` and is an ancestor of
`d8c9bebb` so the push is a fast-forward, and no upstream or duodesk ref is involved.

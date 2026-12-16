# Fork push gate: round 1/3 (candidate 12b)

- Gate commit under test: `8ce203a7` (branch `t3-push-gate-13`, worktree `~/orca/tmp/t3-push-gate-13`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) and
  `gh run list/view` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `8ce203a7` root. Its top section (integrated candidate 12b) carries:

- the merge table: two lanes `t3-buildapp-node` `d27cf178` -> merge `18e89b7d` and `t3-headless-fix2`
  `0360a9ff` (round 1 `811f3ec9`) -> merge `19a14503`, each with its conflicts and resolution
  (`receipt.md` union only; `docs/tests.md`, the build-app sources and tests auto-merged);
- a test-results table with an exit for every check: toolchain pins 0 (`ok, 34 pins, 0 warnings`),
  toolchain self-test 0 (`self-test ok`), headless install contract 0 (`iossign-headless: ok`),
  build-app-stale 0 (`build-app-stale: ok`), release-matrix 0 (`release matrix fixtures passed`);
- an "Unresolved" section (one inherited item: the headless contract models `install()`).

The earlier candidate and lane sections are preserved below it, each with its own merge table and
exits. Left unmodified by this gate. Both lane SHAs are ancestors of HEAD
(`git merge-base --is-ancestor` -> exit 0 for `d27cf178`, `0360a9ff` and `811f3ec9`).

## 2. Full Node sweep on this head

The standard set: the hosted CI shared job (every `shared/test/*.js` except `movebench.js`, the
named Mac fork/phone/menu-bar/Direct-pairing/MCP suites, `node --check` on tracked `*.js` outside
`web/` and `node_modules`), the macOS job's remaining `mac/test/*.js` except the two Electron
suites (`mirror-toolbar-electron.js`, `wake-watch.js`), an extra `node --test` of
`mac/test/ios-developer-sign.test.js`, and all seven `tools/build/*.test.sh` fixtures.
Interpreter: the repo pin, Node 22.24.0. `NODE_PATH` pointed at the coordinator `node_modules`
(`ws` 8.18.0, the version CI installs) for the whole sweep. Script:
`~/orca/tmp/t3-push-gate-13-sweep.sh`, log `~/orca/tmp/t3-push-gate-13-sweep.log`.

| Run | Pass | Fail |
|---|---|---|
| Full sweep | 460 | 1 |

The single miss is `mac/test/embedded-tailnet.test.js`, exit 1: its last two subtests are
`cancelledByParent` ("Promise resolution is still pending but the event loop has already
resolved"), with 4 passed and 0 assertion failures. It is **inherited, not introduced**:

- re-run alone under the pin: identical, 3/3 runs (4 pass, 2 cancelled, exit 1);
- at the base commit `a4b25ba4`, exported clean with `git archive`: identical (4 pass, 2 cancelled,
  exit 1), so current `alexfoxtm/main` fails it the same way;
- under this Mac's Node 26.15.0 it passes (6/6, exit 0), so it is a Node-22.24.0 behaviour issue;
- the candidate touches none of the suite's files (last changed 2026-12-12, before the candidate).

Hosted CI on `main` is already red (the latest `Test` runs fail, the newest in the `shared` job),
so this is not a regression this candidate adds. Every other check exits 0, including all seven
`tools/build` fixtures and the syntax check of 1101 tracked files.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `a4b25ba48e4e631b2fb2ca4c1ca31c31f6108558`.
- `git merge-base --is-ancestor a4b25ba4 8ce203a7` -> exit 0. Fast-forward: **YES**.
- Base used: `a4b25ba4`, the CURRENT `alexfoxtm/main` at gate time. `8ce203a7` is 6 commits ahead
  of it (two lane merges, their lane commits, the earlier merges, and the receipt), 0 behind.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is
  the fork (`alexfoxtm`/`origin` -> `github.com/alexfoxtm/TwinDesk`) only.
- None of the 6 commits in `a4b25ba4..8ce203a7` is an `upstream/*` or `duodesk/*` ref tip
  (exact-SHA comparison against all 21 local tips: 0 matches).

## Deliverables

This gate added exactly one markdown, `gate-push.md` (untracked), plus the verified `receipt.md`.
No other file changed.

## Verdict

**PUSH-GO.** The receipt is present with its merge table and exits, the full sweep passes every
check except one suite that fails identically on current `main` under the pinned Node 22.24.0 and
passes on Node 26.15.0 (recorded above, not introduced by this candidate), `alexfoxtm/main` is
`a4b25ba4` and is an ancestor of `8ce203a7` so the push is a fast-forward, and no upstream or
duodesk ref is involved.

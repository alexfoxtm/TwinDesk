# Fork push gate: round 1/3 (candidate 12c)

- Gate commit under test: `f9abcb4e` (branch `t3-push-gate-14`, worktree `~/orca/tmp/t3-push-gate-14`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) and
  `gh run list` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `f9abcb4e` root. Its top section (integrated candidate 12c) carries:

- the merge table: three lanes `t3-docs-headless` `a189a168` -> merge `dc58c220`,
  `t3-runbook-final` `11751131` -> merge `0607f45c`, and `t3-agents-status` `e81f78bc` -> merge
  `356cd7a0`, each with its conflicts and resolution (`receipt.md` union only, plus `docs/tests.md`
  auto-merge in lane 1 and the `AGENTS.md` § 2.4 line in lane 3);
- a test-results table with an exit for every check: reachability 0
  (`scope: docs - 26 files, 26 reachable, 0 not`, re-run by this gate: 0, same summary) and headless
  install contract 0 (`iossign-headless: ok`);
- an "Unresolved" section (two inherited items: the runbook commands stay unexecuted, and the
  headless contract models `install()`).

The earlier candidate and lane sections are preserved below it, each with its own merge table and
exits. Left unmodified by this gate. All three lane SHAs are ancestors of HEAD
(`git merge-base --is-ancestor` -> exit 0 for `a189a168`, `11751131`, `e81f78bc`).

## 2. Full Node sweep on this head

The standard set: the hosted CI shared job (every `shared/test/*.js` except `movebench.js`, the
named Mac fork/phone/menu-bar/Direct-pairing/MCP suites, `node --check` on tracked `*.js` outside
`web/` and `node_modules`), the macOS job's remaining `mac/test/*.js` except the two Electron
suites (`mirror-toolbar-electron.js`, `wake-watch.js`), an extra `node --test` of
`mac/test/ios-developer-sign.test.js`, and all seven `tools/build/*.test.sh` fixtures.
Interpreter: the repo pin, Node 22.24.0. `NODE_PATH` pointed at the coordinator `node_modules`
(`ws` 8.18.0, the version CI installs) for the whole sweep, so the mesh suites ran with it. Script:
`~/orca/tmp/t3-push-gate-14-sweep.sh`, log `~/orca/tmp/t3-push-gate-14-sweep.log`.

| Run | Pass | Fail |
|---|---|---|
| Full sweep | 460 | 1 |

The single miss is `mac/test/embedded-tailnet.test.js`, exit 1: subtests 4 and 5 are
`cancelledByParent` ("Promise resolution is still pending but the event loop has already
resolved"), 4 passed, 0 assertion failures. It is **inherited, not introduced**:

- at the base commit `8ce203a7` (= current `alexfoxtm/main`), exported clean with `git archive` and
  run under the pin: identical (4 pass, 2 cancelled, exit 1);
- under this Mac's Node 26.15.0 in this worktree: passes (6/6, exit 0), so it is a Node-22.24.0
  behaviour issue;
- the candidate touches none of the suite's files (last changed 2026-12-12, `7bc25f1a`, before the
  candidate).

Hosted CI on `main` is already red (the latest `Test` runs on `main` fail), so this is not a
regression this candidate adds. Every other check exits 0, including all seven `tools/build`
fixtures and the syntax check of tracked `*.js`.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `8ce203a7bcfbf707cfbe0326aa94cd07e32cad99`.
- `git merge-base --is-ancestor 8ce203a7 f9abcb4e` -> exit 0. Fast-forward: **YES**.
- Base used: `8ce203a7`, the CURRENT `alexfoxtm/main` at gate time. `f9abcb4e` is 7 commits ahead
  of it (three lane commits, three lane merges, and the receipt), 0 behind.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is
  the fork (`alexfoxtm`/`origin` -> `github.com/alexfoxtm/TwinDesk`) only.
- None of the 7 commits in `8ce203a7..f9abcb4e` is an `upstream/*` or `duodesk/*` ref tip
  (exact-SHA comparison against all 19 local tips: 0 matches).

## Deliverables

This gate added exactly one markdown, `gate-push.md` (untracked), plus the verified `receipt.md`.
No other file changed.

## Verdict

**PUSH-GO.** The receipt is present with its merge table and exits, the full sweep passes every
check except one suite that fails identically on current `main` under the pinned Node 22.24.0 and
passes on Node 26.15.0 (recorded above, not introduced by this candidate), `alexfoxtm/main` is
`8ce203a7` and is an ancestor of `f9abcb4e` so the push is a fast-forward, and no upstream or
duodesk ref is involved.

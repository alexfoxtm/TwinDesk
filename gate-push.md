# Fork push gate: round 1/3 (candidate 12f)

- Gate commit under test: `8bc38b07` (branch `t3-push-gate-17`, worktree `~/orca/tmp/t3-push-gate-17`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `8bc38b07` root (committed, worktree clean). Its top section (integrated candidate 12f) carries:

- the merge table: one source, `t3-integrated-candidate-12e` `09496f0d` -> this commit; conflicts `receipt.md` only (union) and
  `shared/test/i18n-extra-keys.json` (auto-merged to the lane's strict superset), each with its resolution;
- a test-results table with an exit for every check: gap 7a 0, gap 7b 0, gap 8 0, gap 9 0,
  i18n full set (21 suites) 0 each, release-matrix 0 (`release matrix fixtures passed`), about-fork-link 0;
- an "Unresolved" section (two items: gap-lane docs rows left to the coordinator, and the one-directional i18n allowlist guard).

The earlier candidate and lane sections are preserved below it, each with its own merge table and exits.
Left unmodified by this gate. All lane SHAs are ancestors of HEAD (`git merge-base --is-ancestor` ->
exit 0 for `86da6307`, `78653adf`, `09496f0d`, `0851a049`). Spot-check of the superset claim: no base key is
missing from HEAD, and zh-TW is 47 vs 4, pt-BR 583 vs 78, he 889 vs 67 - as the receipt says.

The receipt's exits are consistent with the full sweep below: every suite it names exits 0 there too,
except the inherited `embedded-tailnet` artifact described next.

## 2. Full Node sweep on this head

The standard set: the hosted CI shared job (every `shared/test/*.js` except `movebench.js`, the
named Mac fork/phone/menu-bar/Direct-pairing/MCP suites, `node --check` on tracked `*.js` outside
`web/` and `node_modules`), the macOS job's remaining `mac/test/*.js` except the two Electron
suites (`mirror-toolbar-electron.js`, `wake-watch.js`), an extra `node --test` of
`mac/test/ios-developer-sign.test.js`, and all seven `tools/build/*.test.sh` fixtures.
Interpreter: the repo pin, Node 22.24.0. `NODE_PATH` pointed at the coordinator `node_modules` for
the whole sweep. Script: `~/orca/tmp/t3-push-gate-17-sweep.sh`, log `~/orca/tmp/t3-push-gate-17-sweep.log`.

| Run | Pass | Fail |
|---|---|---|
| Full sweep | 461 | 1 |

The single miss is `mac/test/embedded-tailnet.test.js`, exit 1: 6 tests, 4 pass, 0 fail, 2 cancelled
("Promise resolution is still pending but the event loop has already resolved"). It is **inherited, not introduced**:

- re-run alone under the pin with `NODE_PATH`: identical, 3/3 runs (4 pass, 2 cancelled, exit 1);
- at the base `f9abcb4e`, exported clean with `git archive`: identical (4 pass, 2 cancelled, exit 1);
- under this Mac's Node 26.15.0 it passes (6/6, exit 0), so it is a Node-22.24.0 behaviour issue;
- the candidate touches none of the suite's files (`git diff f9abcb4e..HEAD -- mac/test/embedded-tailnet.test.js network/` empty).

Every other check exits 0, including all seven `tools/build` fixtures and the syntax check.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `f9abcb4ecd34f5ad4cccb30a9edbc335f4039ad3`, the CURRENT `alexfoxtm/main` at gate time.
- `git merge-base --is-ancestor f9abcb4e HEAD` -> exit 0. Fast-forward: **YES**.
- Base used: `f9abcb4e`. `git rev-list --left-right --count f9abcb4e...HEAD` -> `0\t14` (0 behind, 14 ahead).

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is
  the fork (`alexfoxtm`/`origin` -> `github.com/alexfoxtm/TwinDesk`) only.
- None of the 14 commits in `f9abcb4e..HEAD` is an `upstream/*` or `duodesk/*` ref tip
  (exact-SHA comparison against all 61 remote-tracking tips: 0 matches).

## Deliverables

This gate added exactly one markdown, `gate-push.md` (untracked), plus the verified `receipt.md`.
No other file changed.

## Verdict

**PUSH-GO.** The receipt is present with its merge table, exits and unresolved items; the full sweep is
green except one inherited Node-22.24.0 suite that fails identically on `alexfoxtm/main` and passes on
Node 26.15.0; the push is a fast-forward onto `f9abcb4e`; and no upstream or duodesk ref is involved.

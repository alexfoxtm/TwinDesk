# Fork push gate: round 1/3 (candidate 12e)

- Gate commit under test: `09496f0d` (branch `t3-push-gate-16`, worktree `~/orca/tmp/t3-push-gate-16`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `09496f0d` root (committed, worktree clean). Its top section (integrated candidate 12e) carries:

- the merge table: two lanes, `t3-gaps-789-hardened` `86da6307` (base `e8af6ea8`; already an ancestor, no merge commit) and
  `t3-shared-reverse` `78653adf` -> merge `c26a72fd` (conflicts: `receipt.md` union, and
  `shared/test/i18n-extra-keys.json` add/add resolved to the lane's strict superset), each with its resolution;
- a test-results table with an exit for every check: gap 7a 0, gap 7b 0, gap 8 0, gap 9 0,
  i18n full set (21 suites) 0 each, release-matrix 0 (`release matrix fixtures passed`);
- an "Unresolved" section (two items: gap-lane docs rows left to the coordinator, and the one-directional i18n allowlist guard).

The earlier candidate and lane sections are preserved below it, each with its own merge table and exits.
Left unmodified by this gate. All lane SHAs are ancestors of HEAD (`git merge-base --is-ancestor` ->
exit 0 for `86da6307`, `e8af6ea8`, `78653adf`).

## 2. Full Node sweep on this head

The standard set: the hosted CI shared job (every `shared/test/*.js` except `movebench.js`, the
named Mac fork/phone/menu-bar/Direct-pairing/MCP suites, `node --check` on tracked `*.js` outside
`web/` and `node_modules`), the macOS job's remaining `mac/test/*.js` except the two Electron
suites (`mirror-toolbar-electron.js`, `wake-watch.js`), an extra `node --test` of
`mac/test/ios-developer-sign.test.js`, and all seven `tools/build/*.test.sh` fixtures.
Interpreter: the repo pin, Node 22.24.0. `NODE_PATH` pointed at the coordinator `node_modules` for
the whole sweep. Script: `~/orca/tmp/t3-push-gate-16-sweep.sh`, log `~/orca/tmp/t3-push-gate-16-sweep.log`.

| Run | Pass | Fail |
|---|---|---|
| Full sweep | 461 | 1 |

The single miss is `mac/test/embedded-tailnet.test.js`, exit 1: 6 tests, 4 pass, 0 fail, 2 cancelled
("Promise resolution is still pending but the event loop has already resolved"). It is **inherited, not introduced**:

- re-run alone under the pin: identical, 3/3 runs (4 pass, 2 cancelled, exit 1);
- at the base `8ce203a7`, exported clean with `git archive`: identical (4 pass, 2 cancelled, exit 1),
  so current `alexfoxtm/main` history fails it the same way;
- under this Mac's Node 26.15.0 it passes (6/6, exit 0), so it is a Node-22.24.0 behaviour issue;
- the candidate touches none of the suite's files (`git diff alexfoxtm/main..HEAD -- mac/test/embedded-tailnet.test.js` empty; last changed by `7bc25f1a`).

Every other check exits 0, including all seven `tools/build` fixtures and the syntax check.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `f9abcb4ecd34f5ad4cccb30a9edbc335f4039ad3` (M12c pushed while this gate ran; the first read was `8ce203a7`, M12b).
- `git merge-base --is-ancestor f9abcb4e HEAD` -> exit 1. Fast-forward: **NO**.
- Base used: `f9abcb4e`, the CURRENT `alexfoxtm/main` at gate time. HEAD is 11 ahead and 4 behind it
  (`git rev-list --left-right --count f9abcb4e...HEAD` -> `4\t11`).
- Against the earlier main `8ce203a7` it was a fast-forward (exit 0, 14 ahead, 0 behind).
- Containment: M12d `14c0fb9c` **is** an ancestor (exit 0). M12c `f9abcb4e` as a commit is **not**
  (exit 1); its three merged lanes `a189a168`, `11751131`, `e81f78bc` are all ancestors, so only
  M12c's merge/receipt commits are missing, not the lane content.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is
  the fork (`alexfoxtm`/`origin` -> `github.com/alexfoxtm/TwinDesk`) only.
- None of the commits in `8ce203a7..HEAD` is an `upstream/*` or `duodesk/*` ref tip
  (exact-SHA comparison against all 21 remote-tracking tips: 0 matches).

## Deliverables

This gate added exactly one markdown, `gate-push.md` (untracked), plus the verified `receipt.md`.
No other file changed.

## Verdict

**NO-GO** as a direct push. The receipt is present with its merge table and exits, the full sweep is
green except one inherited Node-22.24.0 suite that fails identically on main and passes on Node 26.15.0,
and no upstream or duodesk ref is involved - but `alexfoxtm/main` is now `f9abcb4e` (M12c) and this head
does not contain it, so the push is not a fast-forward. Merge `f9abcb4e` into this head (the only expected
conflict is `receipt.md`) and re-gate.

# Fork push gate: round 1/3 (candidate 12d)

- Gate commit under test: `14c0fb9c` (branch `t3-push-gate-15`, worktree `~/orca/tmp/t3-push-gate-15`)
- Read-only: no push, no network write, no build, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `14c0fb9c` root. Its top section (integrated candidate 12d) carries:

- the merge table: five lanes `t3-bundle-pin` `64f47e30` -> `9c9afb84`, `t3-screen-row` `90fb0c95` -> `8ffe2b2d`,
  `t3-docs-headless` `a189a168` -> `335cc0d6`, `t3-runbook-final` `11751131` -> `f38b7ae7`, `t3-agents-status`
  `e81f78bc` -> `c10bffdf`, each with its conflicts and resolution (`receipt.md` union in every case;
  the lane's own files auto-merged);
- a test-results table with an exit for every check: fork bundle ids 0 (`fork-bundle-ids: ok`), syntax 0,
  reachability 0 (`scope: docs - 26 files, 26 reachable, 0 not`);
- an "Unresolved" section (one accepted-as-is item: Android TV stays `com.twindesk.tv` and the webpush
  VAPID `SUBJECT` stays the upstream URL).

The earlier candidate and lane sections are preserved below it, each with its own merge table and exits.
Left unmodified by this gate. All five lane SHAs are ancestors of HEAD (`git merge-base --is-ancestor`
-> exit 0 for `64f47e30`, `90fb0c95`, `a189a168`, `11751131`, `e81f78bc`).

## 2. Full Node sweep on this head

The standard set: the hosted CI shared job (every `shared/test/*.js` except `movebench.js`, the
named Mac fork/phone/menu-bar/Direct-pairing/MCP suites, `node --check` on tracked `*.js` outside
`web/` and `node_modules`), the macOS job's remaining `mac/test/*.js` except the two Electron
suites (`mirror-toolbar-electron.js`, `wake-watch.js`), an extra `node --test` of
`mac/test/ios-developer-sign.test.js`, and all `tools/build/*.test.sh` fixtures.
Interpreter: the repo pin, Node 22.24.0. `NODE_PATH` pointed at the coordinator `node_modules`
(`ws` 8.18.0, the version CI installs) for the whole sweep. Script:
`~/orca/tmp/t3-push-gate-15-sweep.sh`, log `~/orca/tmp/t3-push-gate-15-sweep.log`.

| Run | Pass | Fail |
|---|---|---|
| Full sweep | 461 | 1 |

The single miss is `mac/test/embedded-tailnet.test.js`, exit 1: its last two subtests are
`cancelledByParent` ("Promise resolution is still pending but the event loop has already
resolved"), with 4 passed and 0 assertion failures. It is **inherited, not introduced**:

- re-run alone under the pin: identical (4 pass, 2 cancelled, exit 1);
- at the base commit `8ce203a7` (current main when the sweep started), exported clean with
  `git archive`: identical (4 pass, 2 cancelled, exit 1), so `alexfoxtm/main` fails it the same way;
- under this Mac's Node 26.15.0 with the same `NODE_PATH`: exit 0, so it is a Node-22.24.0
  behaviour issue;
- the candidate range `8ce203a7..14c0fb9c` does not touch the suite (0 commits; last changed
  2026-12-12, before the candidate).

So every check that this candidate can affect exits 0; the one miss fails identically on main.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` at sweep start -> `8ce203a7bcfbf707cfbe0326aa94cd07e32cad99`
  (the pushed M12b head, which is this candidate's cut point): `git merge-base --is-ancestor`
  -> exit 0, fast-forward YES at that time.
- **Main moved during the sweep: M12c was pushed first.** Re-read at gate time:
  `git ls-remote alexfoxtm refs/heads/main` -> `f9abcb4ecd34f5ad4cccb30a9edbc335f4039ad3`
  (the candidate 12c head).
- `git merge-base --is-ancestor f9abcb4e 14c0fb9c` -> exit 1. Fast-forward against the NEW main: **NO**.
- Base used for the verdict: `f9abcb4e`, the CURRENT `alexfoxtm/main` at gate time.
  `git rev-list --left-right --count f9abcb4e...14c0fb9c` -> `4	8`: this head is 8 commits behind and
  4 ahead of the new main (12c carries two of the five lanes, 12d carries all five over 12b), so the
  push would not fast-forward until 12d is rebased or main is merged into it.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is
  the fork (`alexfoxtm`/`origin` -> `github.com/alexfoxtm/TwinDesk`) only.
- None of the 11 commits in `8ce203a7..14c0fb9c` is an `upstream/*` or `duodesk/*` ref tip
  (exact-SHA comparison against all 19 remote-tracking tips: 0 matches).

## Deliverables

This gate added exactly one markdown, `gate-push.md` (untracked), plus the verified `receipt.md`.
No other file changed.

## Verdict

**PUSH-NO-GO.** The receipt is present with its merge table and exits, and no upstream or duodesk
ref is involved, but `alexfoxtm/main` moved to the M12c head `f9abcb4e` during this gate and is no
longer an ancestor of `14c0fb9c`: the push is not a fast-forward (8 behind, 4 ahead). The full
Node sweep also carries one miss, `mac/test/embedded-tailnet.test.js`, which fails identically on
`8ce203a7` under the pinned Node 22.24.0 and passes on Node 26.15.0 (recorded above, not introduced
by this candidate). Re-run the gate after 12d is rebased onto or merged with current main.

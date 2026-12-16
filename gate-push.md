# Fork push gate: round 1/3 (SubQ, gate commit 3f174670)

- Gate commit under test: `3f174670` (`Merge t3-integrated-final (6275b350) into t3-integrated-mergefinal`)
- Worktree: `~/orca/tmp/t3-push-gate-23` (branch `t3-push-gate-23` at `3f174670`, worktree clean)
- Read-only: no push, no install, no device. Only `git ls-remote` (read) touched the network.

## 1. Integration receipt

`receipt.md` is present at the `3f174670` root (committed, worktree clean). Its top section (integrated
`t3-integrated-mergefinal`) carries:

- the merge table: one item, `t3-integrated-final` `6275b350`, merged `--no-ff`, conflicts in
  `receipt.md` (union, rebuilt section by section) and `docs/tests.md` (union), `web/app.js` auto-merged;
- a test-results table with an exit for every check: remote trackpad 0, web viewer reconnect 0, media
  transport labels 0, Mac guest sleep pause 0, the seven web suites 0 each, full shared fixture 0
  (`372 files run, 0 failed`), the Mac gate suites 0 each, and `node --check` on the 12 changed `.js` 0 each;
- an Unresolved section: the Android Gradle tests were not run there (this gate runs them, green below),
  and nothing is pushed.

The earlier `t3-integrated-final` section is preserved below it with its own merge table and exits.

## 2. Full Node sweep on this head

The standard set: every `shared/test/*.js` except `movebench.js` (372), every `mac/test/*.js` except the
two Electron suites `mirror-toolbar-electron.js` and `wake-watch.js` (85), the four mesh suites with `ws`
on `NODE_PATH` (`phones`, `autojoin`, `kvm-portals`, `kvm-portal-return`), `node --test mac/test/ios-developer-sign.test.js`,
and all seven `tools/build/*.test.sh` fixtures. 469 checks total.
Interpreter: the repo pin, Node 22.24.0 (`~/orca/tmp/node-22.24.0/bin`). Script:
`~/orca/tmp/t3-push-gate-23-sweep.sh`, log `~/orca/tmp/t3-push-gate-23-sweep.log`, summary
`~/orca/tmp/t3-push-gate-23-sweep-summary.txt`.

| Run | Pass | Fail |
|---|---|---|
| First run, plain `node` (mesh with `NODE_PATH`) | 450 | 19 |
| The 19 failures re-run with `NODE_PATH` = coordinator `node_modules` | 19 | 0 |
| **Effective** | **469** | **0** |

The only error in the log is `Cannot find module 'ws'`; the coordinator `node_modules` holds only `ws`,
so every first-pass failure is that missing module and each passes on re-run. Nothing is left red.

## 3. Fast-forward

- `git ls-remote alexfoxtm refs/heads/main` -> `dc39d1e2debe5a91434524c7899c11b016b2412d`, the CURRENT
  `alexfoxtm/main` at gate time.
- `git merge-base --is-ancestor dc39d1e2 HEAD` -> exit 0. Fast-forward: **YES**.
- `git rev-list --left-right --count dc39d1e2...HEAD` -> `0	17` (0 behind, 17 ahead).
- Base used: `dc39d1e2`, the current `alexfoxtm/main`. The 17 commits in `dc39d1e2..3f174670` are this
  round's lanes and receipts.

## 4. No upstream/duodesk ref touched

- `remote.upstream.pushurl` and `remote.duodesk.pushurl` are both `DISABLED`; the push target is the fork
  (`alexfoxtm`/`origin` -> `github.com/alexfoxtm/TwinDesk`) only.
- None of the 17 commits in `dc39d1e2..HEAD` is an `upstream/*` or `duodesk/*` ref tip (exact-SHA
  comparison against all 19 local remote-tracking tips: 0 matches).

## Android (this merge touches VoiceNote.kt and PointerDisplay.kt)

Under the shared compile slot (`~/orca/tmp/twindesk-compile-slot`, acquired after 0s, released on exit),
from `android/`: `./gradlew :app:testFullDebugUnitTest --tests '*VoiceNoteTest' --tests '*PointerTest'
--tests '*PointerDisplayTest' --tests '*PointerFrameTest' --offline`. `BUILD SUCCESSFUL`, exit 0. Result
XMLs: VoiceNoteTest 3/0, PointerTest 11/0, PointerDisplayTest 5/0, PointerFrameTest 4/0 (23 tests, 0 failures).
Log `~/orca/tmp/t3-push-gate-23-android.log`.

## Deliverables

This gate added exactly one markdown, `gate-push.md` (untracked, in the private worktree), plus the verified
`receipt.md`. No other file changed.

## Verdict

**PUSH-GO.** The receipt is present with its merge table and exits, the full Node sweep is green
(469/469 effective), the VoiceNote and Pointer Android suites are green, `alexfoxtm/main` is `dc39d1e2`
and is an ancestor of `3f174670` so the push is a fast-forward, and no upstream or duodesk ref is involved.

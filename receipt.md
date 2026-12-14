# Receipt: SubQ writer fix, round 2/3 — TurnThread.start() race on Node 22

- Worktree: `~/orca/tmp/t3-turn-race-fix`, branch `t3-turn-race-fix`, base `9db270e0` (`build: bump fork build counter to 172`).
- Date: 2026-12-14. No push, no devices.
- Source diagnosis: `~/orca/tmp/t3-tailnet-flake/tailnet-node22-diagnosis.md` (lane `t3-tailnet-flake`, `9350588b`).

## Root cause

`shared/turn.js` `TurnThread.start()` called `w.unref()` synchronously, before the worker's
readiness message. A caller whose only pending work is `await turn.start()` (the synthetic
`EmbeddedMedia` in two `mac/test/embedded-tailnet.test.js` tests) has no ref'ed handle left,
so the event loop drains and the promise never settles. Node 22's test runner cancels the
pending tests on `beforeExit` (`cancelledByParent`); Node 26's runner added a keep-alive
interval that masks the race.

## Fix

Move `w.unref()` out of the synchronous setup and into the `message` handler before
`resolve()`, and also into the `error` and `exit` handlers. The worker now stays ref'ed
until it answers (so `start()` always settles), and is unref'ed once the relay is up or
gone, preserving "never keeps the app from quitting".

Only `shared/turn.js` changed. The test is unchanged: it correctly caught the bug.

## Test results (exit code read from the log)

Runtime: Node 22.24.0 from `~/orca/tmp/node-22.24.0/bin/node` (the pinned `.node-version`);
Node 26.15.0 is the host `node`. `ws` came from
`NODE_PATH=/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-dec11-coordinator-ba-4c6183476d125dfa/node_modules`
(no install in this worktree).

Command: `node --test mac/test/embedded-tailnet.test.js` from the worktree root.

| Tree | Node 22.24.0 | Node 26.15.0 |
|---|---|---|
| Pre-fix (base tree; the mutant is this tree reverted) | exit 1 — 4 pass, 2 cancelled | not run |
| Fixed | exit 0 — 6 pass, 0 fail, 0 cancelled | exit 0 — 6 pass, 0 fail, 0 cancelled |

The two cancelled tests were `:350` ("iOS screen relay requires the exact viewer…") and
`:382` ("interactive iOS viewer binds Direct input…").

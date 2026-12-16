# TODO / disabled-test / crash-path sweep

- Tree: `8bc38b07` — Merge t3-integrated-candidate-12e (M12e) into candidate 12f
- Branch: `t3-todo-sweep-2` (worktree `~/orca/tmp/t3-todo-sweep-2`)
- Scope: whole tree, excluding `node_modules`, `.git`, `build`, `dist`, `vendor`, `Pods`, `.gradle`
- Audit only: nothing fixed, nothing pushed, no device touched

## Summary

- Real open issues: **0**
- Stale / by design: **19** (17 vendor markers + 2 env-gated Go test skips)

## TODO / FIXME / XXX / HACK

17 hits, every one in the vendored noVNC copy under
`android/app/src/main/assets/novnc/core/`:

`display.js:286`, `inflator.js:23`, `util/cursor.js:219`, `input/util.js:180`,
`input/gesturehandler.js:461`, `input/keyboard.js:110`, `input/fixedkeys.js:39`,
`websock.js:118`, `websock.js:151`, `decoders/tight.js:241`, `rfb.js:238`,
`rfb.js:603`, `rfb.js:1149`, `rfb.js:1825`, `rfb.js:2491`, `rfb.js:2574`,
`rfb.js:2648`

Verdict: **stale** for fork triage. The whole library came in as one import
(`47ea3c13`, 59 files, 16744 insertions), so these are upstream noVNC notes,
not fork-owned debt. They would be fixed by updating noVNC upstream, not by a
fix lane here. There is no first-party TODO/FIXME/XXX/HACK in the tree
(case-insensitive check too: only "todo" in Spanish/Portuguese translations).

## Disabled tests

- `network/engine/integration_test.go:46` — `t.Skip` unless `TWINDESK_NETWORK_TEST_ROOT`
- `network/engine/integration_test.go:481` — `t.Skip` unless `TWINDESK_NETWORK_TEST_CONTROL`

Verdict: **by design, not debt**. Hosted CI sets the root
(`.github/workflows/test.yml:125`), so the test runs there; the second is the
subprocess-only child the first one spawns.

No `xit(`, `xdescribe(`, `it.skip(`, `test.skip(`, `describe.skip(`, `@Ignore`,
`@Disabled` or `XCTSkip` anywhere. The two `{ skip: process.platform !== 'darwin' }`
gates (`mac/test/stage-ios-ipa.test.js:44`, `mac/test/ios-developer-sign.test.js:765`)
run on macOS, the target platform. `shared/test/movebench.js` is a benchmark, not
a test, and is documented as excluded.

## Crash-report handling paths

Reviewed and found current, with tests:

- `shared/applog.js` — `uncaughtException` / `unhandledRejection` (195–196),
  `render-process-gone` (197), `child-process-gone` with clean-exit excluded (202–205),
  crash.log 1 MB × 2 rotation (108–115), repeat dedupe (119–136), dead-terminal
  EPIPE guard (95–104). Tests: `shared/test/applog.js`.
- `shared/watchdog.js` — stuck main thread writes crash.log and relaunches, capped by
  `MAX_RESTARTS`, sleep/pause exempt. Tests: `shared/test/watchdog.js`.
- `shared/peerlogs.js` — peers' crash.log copied every 10th tick behind the share/collect
  switches. Tests: `shared/test/peerlogs.test.js`.
- `shared/debuglocal.js:41` — crash.log and crash.1.log exposed to the local Debug tab.
- Per-window renderer-gone handling: `mac/stream.js:239`, `mac/hud.js:61`,
  `mac/mesh/stream.js:530`, `mac/phoneview.js:952`, `shared/iossign-host.js:117`,
  `shared/proximity-lock-prompt.js:31`.
- `mac/services.js:143` — helper exit restarts it with backoff.
- Crash-leftovers: `mac/drop.js:306`, `shared/received.js:121`.
- Android and iOS have no in-app crash handler and rely on the OS crash reporter; that
  is a platform default, not a marker.

Verdict: no stale handler, no broken path found.

## Ranking by user impact

Nothing real to rank. If a later round finds issues, the ranking key is: crashes or
data loss first, then a feature that silently does nothing, then log noise.

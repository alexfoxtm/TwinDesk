# Receipt: crash-report path test-check, round 1/3 (SubQ writer)

- Worktree: `~/orca/tmp/t3-crashpath-test`
- Branch: `t3-crashpath-test`, base `eef91d92` (integrated candidate 13)
- Files: `shared/test/applog.js`, this receipt. No push, no device, no build.

## What was checked

| Path | Test | Verdict |
|---|---|---|
| `render-process-gone` -> `crash.log` | `shared/test/applog.js` | covered |
| `child-process-gone` non-clean (helper crash) -> `crash.log` | none | **not covered** |
| `child-process-gone` clean exit -> no line | `shared/test/applog.js` | covered |
| watchdog stall -> `crash.log` fields | `shared/test/watchdog.js` | covered |
| peer copies `crash.log` | `shared/test/peerlogs.test.js` | covered |
| `DebugLocal.files()` lists `crash.log` | none | not covered (listing only, not the report) |

The renderer crash was asserted, but the helper branch of the same handler was only
asserted as the clean-exit negative. `docs/tests.md` has no row for applog or watchdog
crash reports at all.

## Change

`shared/test/applog.js`: assert `crash.log` exists, keep the renderer assertion with its
`[crash]` prefix, and emit a synthetic `child-process-gone` (`Utility`, `Network Service`,
`crashed`, exit 9) and assert the kind, process name, reason and exit code are in the line.
Nothing crashes for real; both events are `app.emit`.

## Test results (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node` (`.node-version` 22.24.0).

| Tree | Command | Exit |
|---|---|---|
| Pre-change | `node shared/test/applog.js` | 0 (`applog: ok`) |
| With the new assertions | `node shared/test/applog.js` | 0 (`applog: ok`) |
| Mutant: `child-process-gone` handler always returns | `node shared/test/applog.js` | 1 (`AssertionError: a helper crash: ...`) |
| Mutant reverted | `node shared/test/applog.js` | 0 (`applog: ok`) |
| Adjacent | `node shared/test/watchdog.js` | 0 (`watchdog: ok`) |
| Adjacent | `node shared/test/peerlogs.test.js` | 0 (`peerlogs: all passed`) |

## Unresolved

`docs/tests.md` has no crash-report row; a row covering applog and watchdog would make the
map match the tree. Left out of this round because no new test file was added.

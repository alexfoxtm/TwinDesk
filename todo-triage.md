# TODO and skipped-test triage, round 1

- worktree: `~/orca/tmp/t3-todo-sweep`
- branch: `t3-todo-sweep`, base `af6eaabd`
- scope: the whole tree at the base commit, excluding vendored noVNC, third-party
  licenses and translation catalogs.
- method: case-sensitive `TODO|FIXME|XXX|HACK` over every text file; `unimplemented`,
  `not implemented`, `placeholder`, `coming soon`, `stub`; test skips for
  `xit`, `xdescribe`, `test.skip`, `it.skip`, `describe.skip`, `t.skip`, `t.Skip`,
  `test.todo`, `@Ignore`, `@Disabled`, `XCTSkip`, `pytest.mark.skip`, `#[ignore]`;
  commented-out `it(`/`test(`/`describe(`; Kotlin `TODO()`; `fatalError(`.
- no fix was made. This is an audit only.

## Real open issues (fix lane candidates): 0

No first-party marker or disabled test hides unfinished work. Every hit is either
vendored, a false positive, or a deliberate conditional skip (below).

## Stale text (cleanup candidates): 0

## Conditional test skips: 6, all justified

| file:line | Reason | Verdict |
|---|---|---|
| `network/engine/integration_test.go:46` | Needs `TWINDESK_NETWORK_TEST_ROOT` for a private tailnet scratch directory | real gate, not stale |
| `network/engine/integration_test.go:481` | `subprocess only`: the child half of the tailnet test | real gate, not stale |
| `shared/test/tls-curves.js:48` | Node runtime lacks `X25519MLKEM768` (`ERR_CRYPTO_OPERATION_FAILED`) | capability gate |
| `mac/test/candidate-evidence-dmg-gap.js:122` | `hdiutil` not available (non-macOS) | platform gate |
| `mac/test/candidate-evidence-dmg-gap.js:136` | same | platform gate |
| `mac/test/candidate-evidence-dmg-gap.js:148` | same | platform gate |

No `xit`, `xdescribe`, `test.skip`, `it.skip`, `describe.skip`, `test.todo`,
`@Ignore`, `@Disabled` or `XCTSkip` exists anywhere in the tree. No test call is
commented out.

## Stubs reviewed: deliberate, not unfinished

- `mac-helper/Sources/macshare-dockstub/main.swift`: a real Dock-icon stub app.
- `shared/app-window-ident.js:38` `stubId`: a synthetic identity for tests.
- `mac-helper/Sources/macshare-helper/SpacesAX.swift` `.stub`: an observed
  Mission Control state, not unfinished code.
- `shared/test/*`: Electron, disk and updater stubs are test doubles.

## Non-markers checked

- Vendored `android/app/src/main/assets/novnc/**`: upstream FIXME/TODO/XXX only;
  not ours to edit.
- `shared/photo-backup.js` `todo` array and Spanish "Todo" strings in catalogs:
  not markers.
- `shared/deck.js:637` `it.skip = true`: a per-item launch flag, not a test skip.
- Binary icon files matched `XXX` as raw bytes: not text.

# Receipt — lane S (writer FIX, round 1/3)

- Read `AGENTS.md` in the coordinator repo first.
- Worktree: `git worktree add -b t3-mesh-ref-fix ~/orca/tmp/t3-mesh-ref-fix local/release-168-integrated`.
- No push, no upstream contact, no installs, no devices. `ws` came from the coordinator repo's
  `node_modules` via `NODE_PATH`; nothing was installed into this worktree.

## Bug and root cause

`mac/mesh/test/phones.test.js` failed with `ReferenceError: installedVersion is not defined` at
`mac/mesh/main.js:1509`. This is not a production defect. `mac/mesh/main.js` imports
`installedVersion` from `shared/updates.js` at module scope (line 89), so the real app is fine.

The test runs a *slice* of `main.js` (from `svc.nowPlaying =` onward) in a fresh VM context and
lists every global that slice needs. Commit `a82d8563` ("Compare Mac updates by the installed fork
build") changed the updater line to `installedVersion(app.getVersion(), forkBuild())` and updated
`mac/test/fork-isolation.js`, but did not add `installedVersion` (or `forkBuild`, the next
ReferenceError) to the `phones.test.js` sandbox. The sandbox already stubbed `Updates`, which hid
the gap until the constructor argument was evaluated.

`mac/test/fork-isolation.js` pins the exact source text `current: installedVersion(app.getVersion(),
forkBuild())` in both entry points, so the source is correct as written and the fix belongs in the
test harness, not in `main.js`.

## Fix

`mac/mesh/test/phones.test.js`: added the two globals the slice references, using the real
functions:

- `installedVersion: require('../../../shared/updates.js').installedVersion`
- `forkBuild: require('../../../shared/about.js').forkBuild`

No assertion changed. The existing test already pins the path: it executes the updater line and
asserts startup emits no `MaxListenersExceededWarning` and that the route's `closed` listener count
equals its max. Before the fix it failed at that line; after it, it passes.

## Results (`NODE_PATH=<coordinator>/node_modules node mac/mesh/test/<file>.test.js`)

| File | Exit | Passed | Failed |
|---|---|---|---|
| `phones.test.js` | 0 | 6 | 0 |
| `autojoin.test.js` | 0 | 6 | 0 |
| `kvm-portals.test.js` | 0 | 4 | 0 |
| `kvm-portal-return.test.js` | 0 | 18 | 0 |

Baseline before the fix (lane N): phones 5/1, autojoin 6/0, kvm-portals 4/0, kvm-portal-return 18/0.

Committed on branch `t3-mesh-ref-fix`, not pushed.

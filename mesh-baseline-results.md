# Lane N read-only mesh baseline — round 1/3

- Worktree: `~/orca/tmp/t3-mesh-baseline`
- Branch: `t3-mesh-baseline` (from `local/release-168-integrated`)
- Head SHA: `c29b69c91c35a72ba59a476c4e3b06e6230c3e80`
- Date (UTC): 2026-12-14
- Command per file: `NODE_PATH=<coordinator>/node_modules node mac/mesh/test/<file>.test.js`
  (`ws` 8.18.0 resolved from the coordinator repo root; nothing installed, no repo files touched)

## Results

| File | Exit | Passed | Failed |
|---|---|---|---|
| `mac/mesh/test/phones.test.js` | 1 | 5 | 1 |
| `mac/mesh/test/autojoin.test.js` | 0 | 6 | 0 |
| `mac/mesh/test/kvm-portals.test.js` | 0 | 4 | 0 |
| `mac/mesh/test/kvm-portal-return.test.js` | 0 | 18 | 0 |

## Failure

- `phones.test.js` — `FAILED: the Mac phone stack starts with all its close listeners within the route cap`
  `ReferenceError: installedVersion is not defined` at `mac/mesh/main.js:1509`
  (via `phones.test.js:111`, `runTests` in `test/lib/run.js:9`).
  Looks real (a code defect at this base), not environmental: the reference fails before any
  socket/device interaction, and the other suites using the same loopback mesh + `ws` all pass.
  Per lane rules: recorded only, not fixed.

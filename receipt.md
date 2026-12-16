# Receipt: lane T repro of `installedVersion is not defined` at coordinator HEAD

- Worktree: `~/orca/tmp/t3-n-repro`, detached at `94eb6cd1` (coordinator HEAD, `t3/ipa-receipt-binding`)
- Base of lane N's report: `c29b69c9`
- Command: `NODE_PATH=<main checkout>/mac/node_modules node mac/mesh/test/phones.test.js`
  (no install; dependencies borrowed read-only from the existing main-checkout install)
- Result: **repro YES**. Exit **1**. **5 passed, 1 failed.**
- Exact error line: `ReferenceError: installedVersion is not defined`
  at `mac/mesh/main.js:1509:14`, via `mac/mesh/test/phones.test.js:111:5`
- Failing test: `FAILED: the Mac phone stack starts with all its close listeners within the route cap`
- Read-only: no tracked file changed. Detached HEAD, so nothing was committed and no branch was made.

Lane N's failure still reproduces at coordinator HEAD; no merged lane fixed it. `mac/mesh/main.js`
(line 1509) passes `installedVersion(app.getVersion(), forkBuild())` to `Updates` but the name is
neither defined nor imported in that file at `94eb6cd1`.

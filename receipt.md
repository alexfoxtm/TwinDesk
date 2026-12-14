# Receipt — lane L round 1/3

- Worktree: `~/orca/tmp/t3-evidence-analysis`, branch `t3-evidence-analysis`
- Worktree HEAD: `c29b69c9` (base `local/release-168-integrated`); analyzed coordinator HEAD `94eb6cd1`
- Files added (2, no modifications): `t3-evidence-about-fixture-analysis.md`, `receipt.md`
- Fixtures read: `mac/test/candidate-evidence.js`, `mac/test/about-fork-link.js` at coordinator HEAD
- Code read: `shared/about.js` consumers (`mac/ipc.js`, `mac/mesh/ipc.js`, `mac/ui-about.js`,
  `android-tv/.../MainActivity.kt`) via the fixture's own `facts()`/`opener` references; no execution
- Constraints kept: no push, no upstream contact, no build/install/devices, no existing file modified

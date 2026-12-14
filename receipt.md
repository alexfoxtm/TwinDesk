# Receipt: install-readiness matrix fixture

- Task: a verifiable install-readiness matrix on fake inventory and existing receipts,
  where `unknown` is never eligible.
- Base SHA: `739845e5333453324a726c92d4414df3d105bac6` (`t3/f6105e10`).
- Branch: `t3/f6105e10`. Fork `alexfoxtm/TwinDesk` only. No push, no merge.
- Gap check at the base SHA: no install-readiness test exists. `mac/test/candidate-evidence.js`
  verifies a candidate's artifact metadata against its own record, but never compares an
  inventory entry with the installed build, so it cannot decide eligible/ineligible/unknown
  for an install. No `receipt.md` exists in the tree at this SHA.
- Added: `mac/test/install-readiness.js`.
- Matrix: `unknown` is never eligible; a lower or equal build is ineligible; a wrong id or a
  proven wrong variant is ineligible; a matching id and variant with a higher build and a
  digest sha is eligible; a definite mismatch outranks a missing fact.
- Real facts pinned (read-only from
  `~/orca/workspaces/twindesk-168/rollout/ROLLOUT-171-Mac-Galaxy.md`, nothing read from a
  device): installed Mac 169 `CDHash=73c6d3c2…` with no provable variant; Galaxy
  `versionCode 100169` (build 169, full APK) `sha256 f2ae6a5a…`.
- Not done: no install, build, signing, device, network, version bump, push, or edit to
  `mac/test/candidate-evidence.js`.
- Run: `node mac/test/install-readiness.js` → exit 0 (15 cases: 1 eligible, 5 ineligible,
  9 unknown).

Docs row (for `docs/tests.md`, not added there in this task):

| Install readiness | An inventory artifact may replace an installed one only with matching identity, a higher build and a verified sha | `unknown` is never eligible. A lower or equal build, a wrong id or a proven wrong variant is ineligible. A matching id and variant with a higher build and a digest sha is eligible. A definite mismatch outranks a missing fact. The Mac receipt cannot prove a variant, so a Mac entry stays unknown. Run `node mac/test/install-readiness.js` | `mac/test/install-readiness.js` | unit (synthetic inventory) | new |

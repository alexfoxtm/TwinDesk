# install-targeting lane receipt

- Lane: one-owner installer patch lane (patch + test in this worktree only; the route checkout was not edited).
- Branch: `t3/05af560b`
- Base: `6dbbb54e`
- Deliverables:
  - `mac/install-targeting.patch` — unified diff applying to `mac/fork-install.sh` in the route checkout (`/Users/AleksandrSlobodanyuk/Projects/mj/bobo-audio/twindesk-build`). Verified with `git apply --check` there (exit 0, read-only).
  - `mac/test/fork-install-targeting.js` — stub-tool test; it rebuilds the route copy from `mac/fork-install.sh` + `mac/installer-gaps.patch`, then applies `mac/install-targeting.patch` unless `--unpatched`.
- What the patch changes:
  1. `mac_team` now defaults to the pinned constant `5H4D7574Z4`; the existing env vars (`EXPECTED_MAC_TEAM_ID`, `MAC_TEAM_ID`, `APPLE_TEAM_ID`, `MAC_LOCAL_TEAM_ID`) still override it for tests.
  2. `--device <serial>` gets the same physical-device check the automatic selector uses (`emulator-*` and `ro.kernel.qemu` 1/true), refused before any build or install. Signature/identifier/version/APK checks and the automatic selector are untouched.
- Test exits (read from the log):
  - `node mac/test/fork-install-targeting.js` → 0 (`fork-install targeting: ok (patched)`)
  - `node mac/test/fork-install-targeting.js --unpatched` → 1 (3 failed: other-team Mac app, explicit `emulator-*`, explicit TCP emulator)
  - `node mac/test/fork-install-route-gaps.js` → 0 (existing suite still passes)
  - `bash -n` on the patched route copy → 0; `shellcheck` reports only the pre-existing SC2015 info at line 532, nothing in the added lines.
- docs/tests.md row (not edited here; owner to add):
  `mac/test/fork-install-targeting.js` — install targeting: other-team Mac app refused by default, pinned team passes, explicit `--device` emulator refused, explicit `--device` physical reaches install.
- Must run at the next allowed run: re-run `node mac/test/fork-install-targeting.js` and `node mac/test/fork-install-targeting.js --unpatched`; after applying the patch to the route checkout, `bash -n mac/fork-install.sh` and `node mac/test/fork-install-route-gaps.js`. No Gradle was run in this lane.

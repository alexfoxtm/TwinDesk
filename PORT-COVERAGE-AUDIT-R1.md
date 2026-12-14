# Port-coverage audit, round 1/3

- Worktree `~/orca/tmp/t3-port-coverage`, branch `t3-port-coverage`, base `af6eaabd`.
- Batch: upstream `8172b691..178adf41` (51 non-merge commits), as recorded in `UPSTREAMS.md`
  (December 8/10/12/13 rows) and the lane-record commits on this history.
- Question: which ported or adapted behavior changes have no pinning test (fixture or unit)
  that would fail if the port regressed?
- Read-only: no test written, no product code changed.

## Method

1. Mapped each upstream commit to its fork port commit from `UPSTREAMS.md` and the lane
   records (`git log --all --grep=<upstream sha>`).
2. Read each port commit's file list (`git show --stat`). A test change in the same port
   counts only when it asserts the ported behavior, not when it only adapts a stub.
3. For source-only ports, searched `shared/test`, `mac/test`, `mac/mesh/test`, `ios/test`
   and the Android tests for an assertion on the ported symbol or path.
4. Excluded: commits skipped as Windows/Linux-only (17 in the batch, plus `a7acc4d9`),
   test-only ports (`5b9ee815` → `de45d8a9`, `2b3734c1` → `1905a7c4`), and rows already
   recorded as equivalent with no code change.

## Gaps (9)

Line numbers are in the base `af6eaabd` tree.

| # | Risk | Fork location | Ported by | Upstream | Why no pinning test |
|---|---|---|---|---|---|
| 1 | High | `ios/TwinDesk/Core/Screen.swift:677-712` (`typeText`, `key`), `:807` (`Keys.mods`), `:862`, `:884-892` (`KeyProxy`); `ios/TwinDesk/UI/Pages.swift:387` | `c7d886b4` | `9683e3cf` | No iOS test asserts `in.kd` `mods`. `ios/test/soft-modifiers.swift` tests `HeldKeys` policy (`TextFocus.swift`) only; the UIKit wiring is untested. The Android half IS pinned by `shared/test/viewer-viewport.js:332-366`. |
| 2 | Med-High | `mac/mesh/ipc.js:1095-1108`; `mac/mesh/preload-control.js:41-42` | `03b41228` | `52cf91fc` | `shared/test/sysapps.js` and `shared/test/textbackup.js` test the modules, not the Mesh IPC handlers or preload exposure. A dropped handler leaves Preinstalled apps and Back up texts dead in Multi-device only. |
| 3 | Med-High | `android/app/src/main/java/com/twindesk/android/Services.kt:246` (`PowerTile`); `android/app/src/main/AndroidManifest.xml:412-415` | `69088124` | `15195b72` | No automated test. `docs/tests.md:360` records it as manual only. |
| 4 | Med | `mac/phoneview.js:121` | `42eaca9b` | `e23e39a4` | No test covers the camera popup when wireless debugging is not up; `mac/test/phoneview-*` never asserts `facing` or this path. |
| 5 | Med | `ios/TwinDesk/UI/SignerView.swift:270-310` (`shown`, `appsCard`, per-app Refresh) | `cac7083e` | `eae26a13` | The iOS signer UI has no test; `ios/test/` has no signer suite. |
| 6 | Low-Med | `ios/TwinDesk/UI/SignerView.swift:299` (Refresh all condition) | `4a921bc2` | `612e7e71` | Same: no iOS signer UI test. |
| 7 | Low-Med | `mac/ui-notifs.js:158-161` (`gearView` settings); `shared/ui-search.js:86`; `shared/ui-share-lists.js:167` | `9873ee99` | `d4f1c0b3` | `mac/test/notification-permission.js:21` only adds a `gearView` stub; nothing asserts that battery/disconnect sit in settings or that search opens them. |
| 8 | Low | `shared/ui-feed.js:273` (bubble double-click → `copyHistory`) | `6d7910f5` | `b898e251` | The Recent rules are pinned by `mac/test/clipboard-history.test.js`, but `shared/test/ui-feed.js` never dispatches the double-click. |
| 9 | Low | `shared/ui-glass.css:79` (`.glass .updater-banner`) | `7ab50c83` | `42525c2f` | No test reads this CSS; purely visual. |

## Top 3 by regression risk

1. **#1 iOS viewer key modifiers** (`c7d886b4`, `9683e3cf`): input correctness; a regression mistypes or sticks modifiers on the PC, and only the Android half is pinned.
2. **#2 Mesh control wiring** (`03b41228`, `52cf91fc`): silently disables two phone features in Multi-device while every module test stays green.
3. **#3 Quick Settings power tile** (`69088124`, `15195b72`): a whole Android feature with no automated check; service/tile lifecycle is easy to break.

## Covered ports in the same batch (not gaps)

`04413ce6`/`3e735929` → `shared/test/layout-displays-empty.js`; `610d3243` → `shared/test/mac-login.js`;
`9683e3cf` Android half → `shared/test/viewer-viewport.js`; `b898e251` module → `mac/test/clipboard-history.test.js`;
`d065fe61` → `shared/test/imgsize.js`, `shared/test/notificon.js`, `BitmapsTest.kt`;
`64dcaebf`/`314c79c9` → `shared/test/received-names.js`; `a42e8ddb` → `shared/test/atomicfile.js`;
`902af2f4` → `shared/test/foldershare-links.js`; `a062297e` → `shared/test/pair-control-api.js`, `shared/test/localapi.js`;
`41c39753`/`1cf5d20a`/`48aa6e69`/`178adf41` → `shared/test/iossign.js` (and `ui-ios-sign.js`);
`01e611a7` → `shared/test/sysapps.js`; `12912d30` → `shared/test/textbackup.js`;
`058ca3d5` → `shared/test/disconnect-alerts.js`; `065ab6b4`/`edf84a7f` → `shared/test/cursor-portals-ui.js`;
`82447391` → `mac-helper/test/portal-edge.swift`, `shared/test/cursor-portals-kvm.js`;
`a8d44cd2`/`2b3734c1` → `shared/test/layout-api.js`, `shared/test/mesh-layout-api.js`;
`a758c50b`/`2c769aa0` → the i18n suites.

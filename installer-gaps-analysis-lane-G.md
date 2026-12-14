# Installer-gap analysis: live `mac/fork-install.sh` vs `mac/test/fork-install-route-gaps.js`

Lane G, round 1/3. Read-only analysis; no code changed. Base: `local/release-168-integrated`
at `c29b69c9`. Live file has none of the patch markers (no `EXPECTED_MAC_TEAM`, no
`getprop`, no `cannot be checked`, no `the built Mac signature identifier`), so every
route below in Table A is fixture-only via `mac/installer-gaps.patch`, and every route in
Table B runs live but is not asserted by the gaps fixture (deliberate fixture scope: it
asserts only the five patched route groups; sibling fixtures `fork-install.js`,
`fork-install-targeting.js`, `fork-install-auto-target.js` own the rest).

## Table A — fixture routes the live installer does not apply

| # | Route | Fixture evidence | Live evidence | Verdict |
|---|---|---|---|---|
| A1 | Refuse APK whose package is not `applicationId` | gaps.js:249-259; patch:40-43 | fork-install.sh:453-464 (checks code/name only) | safe-now |
| A2 | Refuse built Mac whose `CFBundleIdentifier` is not `bundle_id` | gaps.js:262-269; patch:60-62 | fork-install.sh:559-562 (version keys only) | safe-now |
| A3 | Refuse ad-hoc-signed built Mac | gaps.js:280-287; patch:66-68 | fork-install.sh:553-557 (`codesign --verify` accepts ad-hoc) | safe-now |
| A4 | Refuse built Mac with no signing team | gaps.js:280-287; patch:72-75 | fork-install.sh:553-557 (no team read) | safe-now |
| A5 | Refuse built Mac whose `codesign` Identifier is not `bundle_id` | gaps.js:262-287; patch:69-71 | fork-install.sh:553-558 (no `--display` read) | safe-now |
| A6 | Pin expected signing team via `EXPECTED_MAC_TEAM_ID` (et al.), refuse other teams; refuse malformed team id | gaps.js:271-278; patch:18-24,76-78 | fork-install.sh:47 (no `mac_team`); no team env read anywhere | needs-owner-decision |
| A7 | Auto-detect: probe `ro.kernel.qemu` per serial so TCP emulators are excluded; real TCP phones still install | gaps.js:290-311; patch:106-121 | fork-install.sh:837-844 (excludes only `emulator-*`) | safe-now |
| A8 | Announce the installed-app move only after the main-process check and `mv` | gaps.js:314-323; patch:86-91 | fork-install.sh:784-787 (`moving…` before `require_main_stopped`+`mv`) | safe-now |
| A9 | Phone-step wording: `The Mac app was already installed.` (adb-missing and apk-missing); `emulators are ignored` | gaps.js:326-358; patch:136-148 | fork-install.sh:901-911 (`was not changed`); :894 (`emulator-* is ignored`) | safe-now |

A1–A5, A7 are purely additive refusals or filters; the fixture proves the happy path still
installs (TCP physical serial installs, gaps.js:302-311). A3/A4 align with AGENTS.md §1.2
(ad-hoc refused). A8/A9 are log wording only. A6 is owner-decision because it adds new env
knobs (`EXPECTED_MAC_TEAM_ID`/`MAC_TEAM_ID`/`APPLE_TEAM_ID`/`MAC_LOCAL_TEAM_ID` precedence)
and overlaps `mac/install-targeting.patch`, which already pins team `5H4D7574Z4`
(targeting.js:21,245-263): the owner picks which patch owns the team gate before live
application, or blesses both.

## Table B — live routes the gaps fixture does not cover

| # | Live route | Live evidence | Verdict |
|---|---|---|---|
| B1 | Flag/env validation: unknown flag, `--android-only` requires `--device`, `QUIT_TIMEOUT`/`POLL_INTERVAL`/`POST_WAIT` numeric guards | fork-install.sh:1024-1063 | safe-now |
| B2 | Identity fork guards: refuse `org.macshare.*` bundle, `applicationId`/`APP_ID` mismatch, unsafe log/version names | fork-install.sh:220-244 | safe-now |
| B3 | Dirty-checkout refusal without `--allow-dirty` | fork-install.sh:260-263 | safe-now |
| B4 | Full Android build path: gradle assemble, commit-APK naming, `selected_full_apk` must equal `NEW_APK`, `--skip-android` requires commit APK | fork-install.sh:347-451 | safe-now |
| B5 | Mac build path: archive existing `dist` app, `npm run dist` with `TWINDESK_FULL_APK` | fork-install.sh:466-493 | safe-now |
| B6 | Newer-fork-build guard (bump `ios/ForkBuild.xcconfig`) | fork-install.sh:495-507 | safe-now |
| B7 | `--android-only` path with `verify_android_retry` (installed build + bundled-APK match) | fork-install.sh:509-525,1071-1076 | safe-now |
| B8 | Mac install quit flow: two AppleScript quits, `wait_for_main`, `restore_installed_app` on ditto/codesign failure, `verify_mac_launch` stale-pid refusal | fork-install.sh:628-661,716-816 | safe-now |
| B9 | Phone auto branches: adb-missing skip, `adb devices` failure, multi-device skip, `--dry-run` phone branch | fork-install.sh:858-899 | safe-now |
| B10 | Post-install report: Mac log `NO_START`/`CLEAN`/warnings branches, phone `pidof`/crash-buffer branches, `POST_WAIT` | fork-install.sh:922-1022 | safe-now |
| B11 | Global `--dry-run`/`--no-install` modes; bundled-APK sha256 mismatch refusal | fork-install.sh:320-339,527-572 | safe-now |

All B rows are long-standing live behavior; several are asserted by sibling fixtures
(auto-target.js:236-338 covers B9's auto branches; targeting.js:245-311 covers explicit
serials). Non-coverage by the gaps fixture is deliberate scope, not a live defect.

## Table C — separations that must stay separate

| # | Separation | Evidence | Verdict |
|---|---|---|---|
| C1 | Live pid matching stays `ps`-based; no `pgrep` route is ever added | fork-install.sh:579-612 uses `ps -axo`; gaps.js:134 stubs `pgrep` to fail with `should not be used` | must-stay-separate |
| C2 | Emulators never receive installs, auto-detect or explicit | fork-install.sh:843-844,894; gaps.js:290-299; targeting.js:264-290 | must-stay-separate |

Fixture stubs (fake git SHAs, stub adb/ps/codesign/plutil, `delete-apk-after-open`) exist
only inside the fixture's temp checkout (gaps.js:139-183) and must never leak into live;
that boundary is structural, not a numbered gap.

## Recommendation

Port patch hunks for A1–A5, A7–A9 to live when the owner schedules it (all safe-now).
Hold A6 for an owner decision on team-pin ownership vs `install-targeting.patch`.
No live change needed for Table B. Tables C1–C2 are invariants the fixtures guard.

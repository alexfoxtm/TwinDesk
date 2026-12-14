# Port-coverage audit, round 1/3 - older ports (before upstream 8172b691)

- Worktree `~/orca/tmp/t3-port-cover-old`, branch `t3-port-cover-old`, base `eef91d92` (pushed main).
- Batch: every adopted row in `UPSTREAMS.md` before the December 8 section (which starts from
  `8172b691`): the December 1-4 rows, the December 3 Deck row, and DuoDesk v2.5.0 - 18 fork port
  groups covering 28 upstream commits plus one DuoDesk release.
- Question: for each port, is there a test that would fail if the port regressed (name it), or is
  it unpinned?
- Read-only: no test written, no product code changed.

## Method

1. Read `UPSTREAMS.md` in the coordinator worktree and took every adopted row before the
   `8172b691` section. Skipped rows (`90abecc7`, `3a474919`, `11a07106`, `eaceac43`, `d58caa71`,
   `0835fd37`, `86baa29a`, `366c5ae1`), the version-only `91daf3ad`, and `78b5585c`
   ("already equivalent") are not ports.
2. Mapped each upstream commit to its fork port commit with `git log --all --grep=<upstream sha>`
   (and `git log -S` for the Deck and DuoDesk rows).
3. Read each port commit's stat and diff. A test changed in the same commit counts only when it
   asserts the ported behavior.
4. For source-only ports, searched `shared/test`, `mac/test`, `mac/mesh/test`, `ios/test`,
   `mac-helper/test` and the Android tests for the ported symbol.
5. Host-retired ports (`win`/`linux`/`windows-helper` trees, removed from the fork on 2026-12-11)
   are listed separately: the code no longer exists, so a regression is impossible.

## Ledger

| Upstream | Fork port | Pin |
|---|---|---|
| `679abc80`, `53bc39b5`, `6f8b7ff4` | `66aa8bd8` | **unpinned** (Mac half) |
| `f58c8824` (With computer) | `d8e2522a` | `mac/mesh/test/sidebar-rest.test.js` |
| `f80e22df` (Debug / Phone Files) | `fa3e2304` | `shared/test/ui-pfiles.js`; **Debug card unpinned** |
| `6a4b5618` (Share screen labels) | `44b25a2c` | `shared/test/peer-labels.test.js` |
| `6302a179` (Android 17 LAN) | `713034aa` | `shared/test/android-lnp.js` |
| `f3087904` (Jump to a device) | `b694a73c` | **unpinned** |
| `68282f8d`, `b0c41dab` (Mouse guard) | `991811c9` | `shared/test/hotkey-picker.js` (Mac page) |
| `a97ef05c` (lane coalesce) | `7c3356ae` | host retired |
| `02235701`, `58a5e857` (modifiers) | `fb444890` | `mac-helper/test/synthetic-mods.swift` |
| `4a4b1c2e` (Deck OBS) | `a4883977` | `shared/test/deck-obs-ipc.js` |
| `f58c8824` (Deck dashboard) | `68228884` | `shared/test/deck-look.js`, `deck-obs-ipc.js` |
| DuoDesk v2.5.0 | `57b07f50` | `shared/test/feedback.js`, `updates.js` |
| `28fab902`, `4a7045f4`, `5eb6b395` (touchpad zoom) | `f992ba05` | `shared/test/viewer-zoom-detail.js` |
| `64da0eb5`, `f914ec9f`, `85e32ca1` (return portals) | `d0a9ddea` | `mac/mesh/test/kvm-portals.test.js`, `portal-edge.swift` |
| `d419ad22` (Android 17 EPERM) | `f992ba05` | **unpinned** |
| `b6e2ba03`, `4c7b776b`, `e5a8a39c`, `098bb62e` (Bluetooth) | `2100c2fc` | **unpinned** (iOS half) |
| `306dd41c` #410 (typed desktop) | `a224ce1b` | host retired |
| `306dd41c` #414 (clipboard picture) | `f6312632` | **unpinned** |
| `306dd41c` #415 (folder mount) | `24a89170` | `shared/test/foldershare-quiet.js` |

## Gaps (6)

Line numbers are in the base `eef91d92` tree.

| # | Risk | Fork location | Ported by | Upstream | Why no pinning test |
|---|---|---|---|---|---|
| 1 | High | `ios/TwinDesk/Core/BleServe.swift:41` (`wanted`), `:67` (`want`), `:111` (`current`); `ios/TwinDesk/Core/Ble.swift:69` (`serving`), `:148-150` (`has`) | `2100c2fc` | `b6e2ba03`, `4c7b776b`, `e5a8a39c`, `098bb62e` | The shared half is pinned (`shared/test/ble-lan.js`, `ble-retry.js` test `blepipe`), but the 351-line iOS server that advertises and serves INFO/CTRL/UP/DOWN has no test. `ios/test/ble-guard.swift` only checks `ReverseBle.accept` and `BleAttempt`; nothing references `BleServe`. |
| 2 | Med-High | `mac/displays.js:521-529` (`extraConfigs`, `extraConfig`); `mac/mesh/ui-display.js:184-199` (`drawVirtuals`, `resizeVirtual`), `:231` | `66aa8bd8` | `6f8b7ff4` (adapted) | No test references `configId`, `resizeVirtual` or `extraConfig`; `mac/test/displays-reshape.js` and `displays-headless.js` never assert an extra display's config identity. A stale id resizes the wrong virtual display. |
| 3 | Med | `android/app/src/main/java/com/twindesk/android/Discovery.kt:315`, `:357-363`; `MainActivity.kt:1042`, `:2684` | `f992ba05` | `d419ad22` | `shared/test/android-lnp.js` pins the manifest permission contract, not the EPERM detection or the "Open permissions" action. No Android test asserts either. |
| 4 | Low-Med | `shared/phonehub.js:461-462`; `shared/web/webwire.js:100` | `f6312632` | `306dd41c` #414 | `shared/test/clipimage.js` covers `writeClipImage` itself, but nothing checks these two call sites, so a regression silently loses Photos and web picture copy. |
| 5 | Low | `shared/ui-debug.js:16-30` (`recentDebugging`, `UI.debugCard`), `:42` (`navHidden`) | `fa3e2304` | `f80e22df` | `shared/test/debug-settings.js` pins `normalizeDebug` only. Nothing asserts the General Debug card, its 2-minute hint or its hidden nav tab. |
| 6 | Low | `shared/lang/en.js:3100-3104`; `shared/ui-monitor-map.css:26` (`.jump-hint`) | `b694a73c` | `f3087904` | No test names the Jump strings; the i18n suite only rejects extra locale keys, so it catches a half-removed key at best, and never the CSS inset. |

## Host-retired ports (no pin needed)

`7c3356ae` (`windows-helper/`, LaneMoveRing) and `a224ce1b` (`windows-helper/src/Shell.cs`) live
only in trees removed from the fork. The Windows/Linux halves of `66aa8bd8` (Linux ARM packaging,
`shared/pcscreen-set.js`, now gone), `991811c9` (flat Windows/Linux Mouse pages) and `a4883977`
(Windows brightness) are retired the same way; the surviving Mac/shared halves are in the ledger.

## Top 3 by regression risk

1. **#1 iOS BLE server** (`2100c2fc`): a regression silently breaks the iPhone link to a computer
   that cannot advertise, and no test touches `BleServe.swift`.
2. **#2 virtual display config identity** (`66aa8bd8`): a wrong `configId` resizes or removes the
   wrong display during screen sharing, and nothing asserts it.
3. **#3 Android 17 EPERM path** (`f992ba05`): the warning and "Open permissions" action can vanish
   with every permission test still green.

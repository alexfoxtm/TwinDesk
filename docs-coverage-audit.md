# Test-map coverage audit (round 2)

Scope: every test file at `8bc38b07` (integrated main) checked against `docs/tests.md`. Audit only - no rows were written.

## Method

- Inventory: `git ls-tree -r --name-only HEAD` filtered to test paths (`*/test/*`, `*Test.kt`, `*_test.go`, `*.test.*`, `test-*` scripts, simulator/share fixtures). 676 files; 12 support files (`lib/*`, `TestSupport.kt`, stubs, vectors) are not tests and were dropped, leaving 664.
- A file counts as having a row only when its basename appears in a table row of `docs/tests.md`. A mention only in the Gate paragraph is not a row.
- Gate membership comes from the Gate section of `docs/tests.md`: all `shared/test/*.js` except `movebench.js`, the named Mac/phone/MCP suites, every other `mac/test/` suite, the `network/` Go tests, and `DiagnosticFilesTest.kt`.
- Stale candidate: a test file cited by a row gained or lost assertion lines in a commit after that row line was last edited, and that commit did not touch `docs/tests.md`.

## Findings

1. **346 test files have no row.** 248 of them run in the hosted gate, so a green gate already proves behavior the map does not record. 98 run only locally.
2. **31 rows are stale candidates** under the strict rule below. A wider rule (any post-row assertion change, including commits that also edited another row) flags 144 rows; shared test files serve many rows, so that set attributes changes loosely.
3. No row cites a test file that is absent at HEAD.

## Uncovered test files, ranked by gate relevance

### Tier 1 - runs in the hosted gate, no row (248)

By area: mac 37 · network 4 · shared 206 · android 1. Within an area, security- and boundary-sounding names come first.

<details><summary>Full tier-1 list</summary>

- `mac/test/files-relay.test.js`
- `mac/test/local-signing-identity.js`
- `mac/test/mission-control-key.test.js`
- `mac/test/permission-reset.js`
- `mac/test/shared-folder-settings.test.js`
- `mac/test/smb-secret.test.js`
- `network/engine/profile_test.go`
- `shared/test/adbtrack.js`
- `shared/test/android-lnp.js`
- `shared/test/android-relay-routes.test.js`
- `shared/test/android-relay.test.js`
- `shared/test/apkinstall.js`
- `shared/test/appinfo.js`
- `shared/test/applog.js`
- `shared/test/appsize.js`
- `shared/test/appturn.js`
- `shared/test/asked-send.js`
- `shared/test/aurora-window.js`
- `shared/test/ble-host-notice.js`
- `shared/test/ble-lan.js`
- `shared/test/ble-retry.js`
- `shared/test/bleinput.js`
- `shared/test/cableonly.js`
- `shared/test/cam-multi.test.js`
- `shared/test/capsync.js`
- `shared/test/carrier-ask-phone.js`
- `shared/test/clipact.js`
- `shared/test/clippoll.js`
- `shared/test/clipsync.js`
- `shared/test/console-lock.js`
- `shared/test/crossing-all-platforms.js`
- `shared/test/cursor-portals-ipc.js`
- `shared/test/cursor-portals-process.js`
- `shared/test/cursorlock.js`
- `shared/test/debuglocal-update.js`
- `shared/test/deck-android.js`
- `shared/test/deck-ios.js`
- `shared/test/deck-look.js`
- `shared/test/deck-obs-ipc.js`
- `shared/test/deck.js`
- `shared/test/device-overview-top.js`
- `shared/test/docfind.js`
- `shared/test/drive-folders.js`
- `shared/test/drive-link.js`
- `shared/test/drive-mesh.js`
- `shared/test/drive-reconnect.js`
- `shared/test/drive-wake.js`
- `shared/test/drive.js`
- `shared/test/emergency-return.js`
- `shared/test/emergency-shortcut-settings.js`
- `shared/test/emitters.js`
- `shared/test/engines.js`
- `shared/test/fastfile-regressions.js`
- `shared/test/fastfile.js`
- `shared/test/fclip-mesh.js`
- `shared/test/feedback.js`
- `shared/test/file-shelf.js`
- `shared/test/filedrop-mesh.js`
- `shared/test/files-fallback.js`
- `shared/test/files-relay.js`
- `shared/test/foldershare-folders.js`
- `shared/test/foldershare-multiple.js`
- `shared/test/foldershare-quiet.js`
- `shared/test/framegen-regressions.js`
- `shared/test/fx2-quit.js`
- `shared/test/fx2-welcome.js`
- `shared/test/helper-move.js`
- `shared/test/hotkey-picker.js`
- `shared/test/hub-audio-route.test.js`
- `shared/test/i18n-callaudio.js`
- `shared/test/i18n-callpop-owner.js`
- `shared/test/i18n-callpop-window.js`
- `shared/test/i18n-hud-window.js`
- `shared/test/i18n-hud.js`
- `shared/test/i18n-mac-shell.js`
- `shared/test/i18n-phone-errors.js`
- `shared/test/i18n-player-owners.js`
- `shared/test/i18n-player-window.js`
- `shared/test/i18n-update-notifications.js`
- `shared/test/inputlane-kvm.js`
- `shared/test/inputlane-mesh-native.js`
- `shared/test/inputlane-protocol.js`
- `shared/test/inputlane.js`
- `shared/test/intro.js`
- `shared/test/ios-ddi.test.js`
- `shared/test/ios-links.test.js`
- `shared/test/iossign-keyring.js`
- `shared/test/jumpkeys.test.js`
- `shared/test/keylayout-regressions.js`
- `shared/test/keylayout.js`
- `shared/test/kinds-mac-window.js`
- `shared/test/kvm-edges.js`
- `shared/test/kvm-geom.js`
- `shared/test/kvm-map-identify.js`
- `shared/test/kvm-map-ui.js`
- `shared/test/kvm-moves.js`
- `shared/test/lanaddrs.js`
- `shared/test/lantype.js`
- `shared/test/layout-phones.test.js`
- `shared/test/layout-whole.test.js`
- `shared/test/layout-world.js`
- `shared/test/layout.js`
- `shared/test/lazy-features.js`
- `shared/test/link-memory.test.js`
- `shared/test/localsend-android.js`
- `shared/test/localsend.js`
- `shared/test/lock-page.js`
- `shared/test/locksync.js`
- `shared/test/locktunnel.js`
- `shared/test/look-still.js`
- `shared/test/mac-clipboard-repeat.js`
- `shared/test/mac-clipboard-tenure.js`
- `shared/test/mac-headless.js`
- `shared/test/mac-scroll-speed.js`
- `shared/test/mac-spaces.js`
- `shared/test/mesh-cell.test.js`
- `shared/test/mesh-chain.js`
- `shared/test/mesh-edges.test.js`
- `shared/test/mesh-graph.test.js`
- `shared/test/mesh-mgr.test.js`
- `shared/test/mesh-pool.js`
- `shared/test/mesh-registry.js`
- `shared/test/mesh-roster.js`
- `shared/test/meshdebug.test.js`
- `shared/test/mic.js`
- `shared/test/mirror-save.js`
- `shared/test/modmap.js`
- `shared/test/modules.js`
- `shared/test/multi-layout-watch.js`
- `shared/test/netlink-fallback.js`
- `shared/test/netlink-regressions.js`
- `shared/test/notif-copy.js`
- `shared/test/notif-from-apps.js`
- `shared/test/notif-guard.js`
- `shared/test/notif-look.js`
- `shared/test/notifpop.js`
- `shared/test/obs.js`
- `shared/test/otp-offer.js`
- `shared/test/otp.js`
- `shared/test/outbox.js`
- `shared/test/pad-share.test.js`
- `shared/test/pairlimit.js`
- `shared/test/pairsync-mesh.test.js`
- `shared/test/papps-mesh.test.js`
- `shared/test/peerlogs.test.js`
- `shared/test/peerstate.test.js`
- `shared/test/perphone.js`
- `shared/test/phone-info-caps.js`
- `shared/test/phone-mic.js`
- `shared/test/phone-relay-compat.test.js`
- `shared/test/phone-relay.test.js`
- `shared/test/phone-remote-pad.js`
- `shared/test/phone-want-select.js`
- `shared/test/phonechat.js`
- `shared/test/phonehub-link.test.js`
- `shared/test/phonenet.test.js`
- `shared/test/phonepan.js`
- `shared/test/phonephoto.js`
- `shared/test/phonetype.js`
- `shared/test/photo-alerts.js`
- `shared/test/photo-backup-lazy.js`
- `shared/test/photo-backup.js`
- `shared/test/photobackup-flow.js`
- `shared/test/photobackup-process.js`
- `shared/test/photobackup-worker.js`
- `shared/test/photobackup.js`
- `shared/test/pinch.js`
- `shared/test/proximity-lock.js`
- `shared/test/qr.js`
- `shared/test/quiet-servers.js`
- `shared/test/reclaim.js`
- `shared/test/relay.js`
- `shared/test/request-timeout.js`
- `shared/test/rezume-watch.js`
- `shared/test/rzlive.js`
- `shared/test/screen-ch.test.js`
- `shared/test/screen-mesh.js`
- `shared/test/screen-pick.js`
- `shared/test/screen-place.test.js`
- `shared/test/screencodec.js`
- `shared/test/sharemap-default.js`
- `shared/test/sidebar-model.js`
- `shared/test/silence-fail.js`
- `shared/test/silence-mac-fail.js`
- `shared/test/silence-mac.js`
- `shared/test/silence.js`
- `shared/test/smb-share-undo.js`
- `shared/test/sound-mesh.test.js`
- `shared/test/sound-route.test.js`
- `shared/test/sshconfig-mesh.test.js`
- `shared/test/tailnet-5g.js`
- `shared/test/task-alerts.js`
- `shared/test/tdfast-interop.js`
- `shared/test/terminal-ask.test.js`
- `shared/test/terminal-authorized-keys.js`
- `shared/test/tether.js`
- `shared/test/tetherrelay.js`
- `shared/test/trackpad-cue.js`
- `shared/test/traymenu.js`
- `shared/test/uhidkbd.js`
- `shared/test/ui-away.js`
- `shared/test/usbadb.js`
- `shared/test/vcam.js`
- `shared/test/video-handoff.js`
- `shared/test/viewer-capture-unavailable.js`
- `shared/test/viewer-es2019.js`
- `shared/test/viewer-lock-revocation.js`
- `shared/test/viewer-login-overview.js`
- `shared/test/viewer-metrics.js`
- `shared/test/viewer-zoom-detail.js`
- `shared/test/watchdog.js`
- `shared/test/web-usbc.js`
- `shared/test/wheelscale.js`
- `android/app/src/test/java/com/twindesk/android/DiagnosticFilesTest.kt`
- `mac/gmessages/transport_test.go`
- `mac/test/capture-tap.js`
- `mac/test/companion-advertise.js`
- `mac/test/control-visible.js`
- `mac/test/displays-headless.js`
- `mac/test/focus-quit.js`
- `mac/test/fork-update.test.js`
- `mac/test/fx2-session.js`
- `mac/test/google-messages.js`
- `mac/test/helper-main-thread.js`
- `mac/test/ios-native-screen.test.js`
- `mac/test/iosctl.js`
- `mac/test/iosusb-control.test.js`
- `mac/test/mirror-toolbar.js`
- `mac/test/notif-reply.test.js`
- `mac/test/page-idle.js`
- `mac/test/pcs-rtt.js`
- `mac/test/phone-apps-owners.test.js`
- `mac/test/phone-bridge-takeover.js`
- `mac/test/phone-enter.test.js`
- `mac/test/phone-pinch.test.js`
- `mac/test/phone-pointer-diag.test.js`
- `mac/test/pushstate-headless.js`
- `mac/test/quit-no-revive.js`
- `mac/test/space-look-demand.js`
- `mac/test/stream-retry.js`
- `mac/test/wake-pace.js`
- `mac/test/win-chrome.js`
- `mac/test/win-idle.js`
- `mac/test/win-visible.js`
- `mac/test/ws-close-info.test.js`
- `network/engine/forward_test.go`
- `network/fileops/rename_linux_test.go`
- `network/mobileif/snapshot_test.go`

</details>

### Tier 2 - local only, no row (98)

By area: android 48 · ios 6 · mac-helper 11 · mac/mesh 27 · shared 1 · tools 3 · mac 1 · native 1.

<details><summary>Full tier-2 list</summary>

- `android/app/src/test/java/com/twindesk/android/ClipAwayTest.kt`
- `android/app/src/test/java/com/twindesk/android/EmbeddedAdbGrantTest.kt`
- `android/app/src/test/java/com/twindesk/android/LocalSendTlsTest.kt`
- `android/app/src/test/java/com/twindesk/android/PcSharePolicyTest.kt`
- `android/app/src/test/java/com/twindesk/android/RuntimeGrantTest.kt`
- `ios/test/file-share-targets.swift`
- `mac-helper/test/key-flags.swift`
- `mac-helper/test/mission-control-key.swift`
- `mac-helper/test/portal-return-key.swift`
- `mac/mesh/test/kvm-lock.test.js`
- `mac/mesh/test/regrant.test.js`
- `shared/test/movebench.js`
- `tools/netem/relay.test.mjs`
- `android/app/src/test/java/com/twindesk/android/AllAppsActionTest.kt`
- `android/app/src/test/java/com/twindesk/android/AppShellTest.kt`
- `android/app/src/test/java/com/twindesk/android/AuroraShellTest.kt`
- `android/app/src/test/java/com/twindesk/android/BeaconScheduleTest.kt`
- `android/app/src/test/java/com/twindesk/android/DesktopSelectTest.kt`
- `android/app/src/test/java/com/twindesk/android/DeviceStateAskTest.kt`
- `android/app/src/test/java/com/twindesk/android/DeviceStateTest.kt`
- `android/app/src/test/java/com/twindesk/android/DockTest.kt`
- `android/app/src/test/java/com/twindesk/android/DropTest.kt`
- `android/app/src/test/java/com/twindesk/android/embedded/AdbAdmissionTest.kt`
- `android/app/src/test/java/com/twindesk/android/embedded/EmbeddedRouteTest.kt`
- `android/app/src/test/java/com/twindesk/android/embedded/EmbeddedTurnTest.kt`
- `android/app/src/test/java/com/twindesk/android/ForkUpdateTest.kt`
- `android/app/src/test/java/com/twindesk/android/IdleTimersTest.kt`
- `android/app/src/test/java/com/twindesk/android/InputAllAppsTest.kt`
- `android/app/src/test/java/com/twindesk/android/LanTest.kt`
- `android/app/src/test/java/com/twindesk/android/LocalSendIdleTest.kt`
- `android/app/src/test/java/com/twindesk/android/MacWidgetTest.kt`
- `android/app/src/test/java/com/twindesk/android/MediaMoveTest.kt`
- `android/app/src/test/java/com/twindesk/android/MediaTrashTest.kt`
- `android/app/src/test/java/com/twindesk/android/MemoryTrimTest.kt`
- `android/app/src/test/java/com/twindesk/android/MessageChatTest.kt`
- `android/app/src/test/java/com/twindesk/android/MessagesDispatchPolicyTest.kt`
- `android/app/src/test/java/com/twindesk/android/MulticastOwnershipTest.kt`
- `android/app/src/test/java/com/twindesk/android/PcMediaTimelineTest.kt`
- `android/app/src/test/java/com/twindesk/android/PhotoBackupTest.kt`
- `android/app/src/test/java/com/twindesk/android/PingKeepaliveTest.kt`
- `android/app/src/test/java/com/twindesk/android/PointerDisplayTest.kt`
- `android/app/src/test/java/com/twindesk/android/PointerFrameTest.kt`
- `android/app/src/test/java/com/twindesk/android/PointerTest.kt`
- `android/app/src/test/java/com/twindesk/android/QuietLinkTest.kt`
- `android/app/src/test/java/com/twindesk/android/ReleaseShrinkRulesTest.kt`
- `android/app/src/test/java/com/twindesk/android/ResponsivenessCallSitesTest.kt`
- `android/app/src/test/java/com/twindesk/android/RezumeWatchTest.kt`
- `android/app/src/test/java/com/twindesk/android/SensitiveNotifTest.kt`
- `android/app/src/test/java/com/twindesk/android/SessionIconTrimTest.kt`
- `android/app/src/test/java/com/twindesk/android/StaleDialTest.kt`
- `android/app/src/test/java/com/twindesk/android/SwitchRowSemanticsTest.kt`
- `android/app/src/test/java/com/twindesk/android/TaskAlertsTest.kt`
- `android/app/src/test/java/com/twindesk/android/TetherOfferTest.kt`
- `android/app/src/test/java/com/twindesk/android/TrustedRouteTest.kt`
- `android/app/src/test/java/com/twindesk/android/VideoHandoffTest.kt`
- `android/app/src/test/java/com/twindesk/android/VoiceNoteTest.kt`
- `ios-signer/test/main.swift`
- `ios-signer/test/seal.sh`
- `ios/test/ble-guard.swift`
- `ios/test/drop-policy.swift`
- `ios/test/run-updates-fork.py`
- `mac-helper/test/crossing-modifier.swift`
- `mac-helper/test/emergency-input-gate.swift`
- `mac-helper/test/emergency-shortcut.swift`
- `mac-helper/test/input-source-shortcut.swift`
- `mac-helper/test/otp-fill.swift`
- `mac-helper/test/portal-deadline.swift`
- `mac-helper/test/portal-return-chord.swift`
- `mac-helper/test/synthetic-mods.swift`
- `mac/mesh/test/audioset.test.js`
- `mac/mesh/test/bus-isolation.test.js`
- `mac/mesh/test/computers-roster.test.js`
- `mac/mesh/test/connect-plan.test.js`
- `mac/mesh/test/dropset.test.js`
- `mac/mesh/test/fastfiles.test.js`
- `mac/mesh/test/fastfiles2.test.js`
- `mac/mesh/test/kvm-chain.test.js`
- `mac/mesh/test/kvm-edges.test.js`
- `mac/mesh/test/kvm-selection.test.js`
- `mac/mesh/test/layout-sync.test.js`
- `mac/mesh/test/mesh-3.test.js`
- `mac/mesh/test/mesh-5.test.js`
- `mac/mesh/test/mesh-tiebreak.test.js`
- `mac/mesh/test/phone-apps.test.js`
- `mac/mesh/test/phone-enter.test.js`
- `mac/mesh/test/phone-pinch.test.js`
- `mac/mesh/test/pooled.test.js`
- `mac/mesh/test/sendset.test.js`
- `mac/mesh/test/server-links.test.js`
- `mac/mesh/test/sidebar-rest.test.js`
- `mac/mesh/test/sleepwake.test.js`
- `mac/mesh/test/smbset.test.js`
- `mac/mesh/test/switch.test.js`
- `mac/mesh/test/wired.test.js`
- `mac/test/wake-watch.js`
- `native/tdfast/tests/vectors.rs`
- `tools/netem/recovery.test.mjs`
- `tools/netem/turn.test.mjs`

</details>

## Stale rows

Each row below was last edited before an assertion-bearing change to a test file it cites, and that change did not update `docs/tests.md`. The owner decides whether the row text or the test moved.

| Row line | Use case | Row last edited | Test change after it (file · commit) |
|---|---|---|---|
| 120 | Mac iOS signing identity | 2026-12-13 | `iossign.js` +3 · 2026-12-13 Signer: remember a device only for a live pairing<br>`iossign.js` +1 · 2026-12-13 Network cache: one publisher per key, never read a foreign l<br>`iossign.js` +3 · 2026-12-13 Signer: a bound device is the only target; verify the IPA's  |
| 125 | Mac packaging inputs | 2026-12-13 | `build-app-stale.js` +3 · 2026-12-13 Assert the packager's current work directory is cleaned<br>`build-app-stale.js` +3 · 2026-12-13 Assert exactly the packaged Mac helpers and locales |
| 128 | Mac app replacement | 2026-12-10 | `fork-install.js` +2 · 2026-12-13 Installer fixtures: the no-adb refusal in both shapes<br>`fork-install.js` +5 · 2026-12-13 Installer fixture: fail-closed device cases and stub default<br>`fork-install.js` +1 · 2026-12-13 Installer fixtures follow the patched route |
| 129 | Update install transaction | 2026-12-14 | `updates.js` +6 · 2026-12-13 Require comparable newer builds for Mac fork update offers<br>`updates.js` +3 · 2026-12-13 Updates: the global fork build decides before the marketing <br>`updates-install-race.js` +6 · 2026-12-13 Serialize updater operations and isolate partial download fi |
| 140 | Phone App info | 2026-12-11 | `phone-apps-ui.test.js` +12 · 2026-12-11 fix(phone-apps): split App info eligibility from the assets  |
| 141 | Profile Apps inventory | 2026-12-11 | `i18n-mac.js` +2 · 2026-12-10 Traditional Chinese (zh-TW) on every app (#335): the compute |
| 155 | Mac clipboard pins | 2026-12-11 | `clipboard-history.test.js` +16 · 2026-12-13 Clipboard › Recent: pin items, pause it, choose whether a co |
| 157 | Mac restored clipboard text | 2026-12-12 | `clipboard-history.test.js` +16 · 2026-12-13 Clipboard › Recent: pin items, pause it, choose whether a co |
| 158 | Mac clipboard Copy targets | 2026-12-12 | `clipboard-history.test.js` +16 · 2026-12-13 Clipboard › Recent: pin items, pause it, choose whether a co |
| 159 | Mac clipboard Open targets | 2026-12-12 | `clipboard-history.test.js` +16 · 2026-12-13 Clipboard › Recent: pin items, pause it, choose whether a co |
| 173 | Quick Settings power tile wiring | 2026-12-14 | `android-power-tile.js` +3 · 2026-12-14 Harden the Android power-tile test with a real XML parse |
| 176 | Mac fork SSH config | 2026-12-10 | `fork-isolation.js` +4 · 2026-12-13 About: name the fork as the app source on Mac and TV<br>`fork-isolation.js` +2 · 2026-12-13 Compare Mac updates by the installed fork build |
| 184 | Local API | 2026-12-05 | `localapi.js` +7 · 2026-12-13 Local API: the pair's switches, sound and microphone, and wh<br>`localapi.js` +2 · 2026-12-08 feat: live layout Local API and multi.json hot-reload |
| 186 | Phone update asset | 2026-12-10 | `ApkPickTest.kt` +8 · 2026-12-13 Decide Android updates by the global fork build |
| 224 | Sounding notification shown | 2026-12-11 | `notif-quiet-wiring.js` +2 · 2026-12-11 Test Mesh silent pop-up never holds media quiet |
| 225 | Cursor portal direction | 2026-12-10 | `cursor-portals-ui.js` +24 · 2026-12-13 Portals: familiar shortcuts and icons in the portal editor<br>`cursor-portals-ui.js` +141 · 2026-12-10 Portals: in-place portal editor with clearer drawing and lis |
| 287 | Keyboard on a tap in a Mac text field | 2026-12-12 | `viewer-viewport.js` +2 · 2026-12-13 Viewer: a cancelled touch is not a tap<br>`viewer-viewport.js` +2 · 2026-12-13 Viewer: a cancel clears the held modifier state too |
| 297 | Dock visibility | 2026-12-06 | `DockModelTest.kt` +10 · 2026-12-05 Keep every Multi-device display in the Dock<br>`dock-model.swift` +8 · 2026-12-05 Keep every Multi-device display in the Dock |
| 301 | Viewer Apps row | 2026-12-13 | `deck-apps.js` +38 · 2026-12-12 mac: hold this Galaxy viewer's Apps row to its exact request |
| 303 | Notification icons | 2026-12-10 | `notificon.js` +2 · 2026-12-13 Pictures from another device can't run TwinDesk out of memor |
| 304 | Identify labels | 2026-12-10 | `id-labels.js` +2 · 2026-12-09 Keep the last-resort identify labels on the first monitor. |
| 307 | Search rows on the iPhone's pages | 2026-12-11 | `search.js` +3 · 2026-12-11 Run the phone tab saved order in the search fixture<br>`search.js` +1 · 2026-12-11 File the USB search rows on the pages that show them. |
| 310 | Search rows on the Galaxy's pages | 2026-12-11 | `search.js` +3 · 2026-12-11 Run the phone tab saved order in the search fixture |
| 311 | Android search generator skips non-code alike | 2026-12-11 | `search.js` +3 · 2026-12-11 Run the phone tab saved order in the search fixture |
| 312 | Mobile Biometric unlock search | 2026-12-11 | `search.js` +3 · 2026-12-11 Run the phone tab saved order in the search fixture |
| 314 | Mac open at login | 2026-12-13 | `mac-login.js` +2 · 2026-12-13 Open at login: a disk-image copy leaves the installed login  |
| 316 | Local API pairs, sound and keyboard | 2026-12-13 | `mesh-control-api.js` +36 · 2026-12-13 Local API: wire the Multi-device pair, sound and KVM control |
| 334 | Mac About fork link | 2026-12-14 | `about-fork-link.js` +1 · 2026-12-14 Pin the handset About upstream-licence row in the fork-link <br>`about-fork-link.js` +7 · 2026-12-14 fix(ios): About releases hint names the fork's downloads<br>`about-fork-link.js` +5 · 2026-12-14 test(about): pin the TV About's absence of release and sourc |
| 335 | Candidate evidence | 2026-12-14 | `candidate-evidence.js` +6 · 2026-12-14 fix(mac): verify the .dmg's embedded app build |
| 347 | Language loading | 2026-12-14 | `i18n.js` +4 · 2026-12-14 test(i18n): allowlist each catalog's extra keys explicitly |
| 370 | iPhone headless install contract | 2026-12-14 | `iossign-headless.js` +25 · 2026-12-14 test: model the live renewer in the headless install contrac |

Evidence and commands: `receipt.md`. Row text: `docs/tests.md` at the line named.

## Not checked

- Whether a row's Expected text still matches its test semantically: that needs reading each row against the test; this round only locates the rows whose tests moved.
- Source behavior that changed with no test change, and test files changed only for formatting or fixtures.
- The two Electron-only suites (`mirror-toolbar-electron.js`, `wake-watch.js`) stay outside the gate, as the map already says.


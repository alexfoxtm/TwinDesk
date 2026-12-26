# Changelog

## [TwinDesk fork 3.3.4 (228)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-228)

### Fixed

- #220 Mac updater: About no longer shows "Up to date" when a check or install error is active; install and browser-download failures resurface the update banner even if previously dismissed (via monotonic `installErrorSeq`), keep skipped releases hidden, and report download failures clearly (#340, #368).
- #265 Mac accent: Multi-device (Mesh) now subscribes to live macOS accent-colour changes (`AppleColorPreferencesChangedNotification`), Phone View uses CSS `AccentColor` instead of fixed `#0a84ff`, and source CSS accent scanning has zero exemptions (#337, #372).
- #292 Mac & Web focus rings: Direct, Mesh (`control-pages.css`), and TwinDesk Web (`web/app.css`) replace `outline: none` + `box-shadow`-only rings with solid CSS outlines and `@media (forced-colors: active)` fallbacks while keeping selected clipboard row contrast (#341, #371).
- #227 #226 Android Material 3 & accessibility: filled buttons, layout picker, outgoing SMS bubble, media play button, Deck zone badge/chips/symbol picker use Material 3 `primary`/`onPrimary` contrast pairs; Settings section Back uses a 48 dp `IconButton`; small German shortcut tiles auto-hyphenate instead of clipping (#336, #342, #361, #367).
- #335 Android TV: option focus borders and About screen RTL/LTR focus outlines clear text cleanly without clipping (#338, #361).
- #327 Android tests: restored the previously skipped Android test (#339).
- iOS security & file safety: external LAN and Tailscale `twindesk://pair` deep links require confirmation and verify `macId == expectedId` on `pair.ok` (#354); USB cable listener (TCP 47820) is restricted to loopback (#344); `Files.adopt` copies `Documents/` instead of moving user originals and guards `FileHandle` close/write races (#345); `Peer.swift` reserves destinations atomically, guards single-writer `PUT` and instance identity, and strips NUL/control bytes (#347); `Hub.swift` `fs*` and `Drop.swift` harden path containment, symlinks, and atomic `renamex_np` (#366).
- Android & Android TV security & concurrency: external `twindesk://pair?ts=` deep links require confirmation (#349); `Dav.kt`, `FsBrowse.kt`, `Peer.kt` `fs.save`, and `Drop.kt` enforce canonical symlink containment and non-following safe delete/copy (#357, #369, #370, #400); `Peer.kt` drains batches on disconnect, enforces single-writer `PUT`, detects short reads, and fixes `get()`/`inOffer()`/`moved()` races (#348, #364); Android TV `Files.kt` defers `park()`/`drop()` until fast-file `pull()` exits (#353); Android TV `Phones.kt` rate-limits pairing failures and synchronizes pairing/session state (#355).
- Mac, Shared & Web security & reliability: `WebHub` enforces `notifs`/`muted` and `control` permissions (#350, #360); `rezume.js` / `rzlive.js` gate live mounts, enforce symlink/sidecar caps and atomic `PUT` staging (#356, #360); `foldershare.js`, `drive-link.js`, and `ios-ddi.js` stage temp files exclusively (`wx`/`0o600`), open reads with `O_NOFOLLOW`, and reject dangling symlink targets (#362, #363); `mac-helper` serializes `Deck.handle`, snapshots `NSWorkspace`/`NSScreen` on the main thread, and handles non-contiguous `CMBlockBuffer` NALUs (#343, #359); Mesh brackets IPv6 Tailscale `wss://` URLs and forwards file-resume `have`/`rangeRecv` while preventing `fx2` double-decrement (#346, #358); `tetherrelay.js` guards port-0/malformed UDP and advances packet framing before callbacks (#352); Google Messages `Pairing.swift` forwards `"attachment"` commands and events (#351).

### Performance (`10WH`)

- **Mac, Shared & Native:** Mesh visibility-gated `pushState` & lazy `PageIdle` tabs (2,562×–5,433× off-screen, 44× fewer sync builds, single peer-roster reuse; #376, #397); Mac helper HID tap WindowServer/CoreGraphics IPC elimination & event-driven `Screens` cache (634× lower edge max latency; #406); Rust `tdfast` deadline-driven `recv_from` & zero-alloc wire crypto (200× fewer wakeups, 19.2× less idle CPU; #403); `tetherrelay.js` O(1) UDP LRU, head-indexed TCP drain & linear framing (13×–110×; #390); NativeScreen linear frame reassembly (63.8×) & async AirPlay probe (#377); Clipboard DOM reuse (55.1×), WebHub broadcast (15.9×) & WebWire coalescing (#375); History in-place age ticks (9×), WebHub batched `sendFiles` (22×) & constant-time `WeakMap` token cache (17.7×; #396); macOS Now Playing linear-position & artwork dedup (100× fewer emissions; #401); PhotoBackup durable NDJSON transition journal (4,373× fewer bytes written; #392); Drive bounded-parallel scan (4.6×–15.5×) & resume early-stop (#379); FolderShare bounded-parallel directory listing (9.7×; #391); LocalSend pinned keep-alive TLS (#383); `drop.js` collision cache (100×), `terminal.js` (13.8×), `embedded-tailnet.js` adaptive polling (12.5×), and `histkeep.js` (#382).
- **TwinDesk Web:** `web/app.js` incremental DOM & progress patching eliminates full-page wipes across Drop (75,550 → 0 elements), Files (45,250 → 0), Overview/Receive heartbeats, and Notifications (119× fewer elements; #407).
- **iOS:** Keychain read cache (440× warm `Store.hosts()`), off-main FIFO `Files.chunk` (255× less main-thread CPU), Discovery pre-encoding (125×), and guarded `@Published` refreshes (#412); zero-copy cursor framing in `Mirror`/`PeerServer`/`SampleHandler` (264×–372×), off-main ReplayKit video relay, and single-allocation IDR packets (#408).
- **Android & Android TV:** History per-store coalesced AES-GCM encryption (1,636× fewer bytes written, 100× fewer encryptions; #405); Drop batched `room.json` `fsync()` (150×), linear Base64 validator (23×), bounded 20 MiB thumbnail `LruCache` (33.3× lower peak RAM) & off-main decode (#402); LocalSend pinned keep-alive TLS (101× fewer handshakes, 10.4× transfer) & O(1) session accounting (#404); Android/TV `Files.createNew` LRU suffix cache (39× / 15×), O(1) outgoing queue (580×) & dedupe (785×; #409); `EmbeddedNetwork` adaptive polling (30× fewer screen-off polls), zero idle TV ticks & lock-free `Store` cache (156× / 99×; #411); single-`lstat` `FsBrowse` & WebDAV `PROPFIND` with `DateTimeFormatter` (6.5×–11.1×; #413).

### Changed

- Removed adversarially verified dead code, dead test-only helpers, and retired Windows/Linux host shims across Mac, Shared, Android, iOS, and `mac-helper` (~2,700+ net LOC removed) while keeping peer OS values and guards intact (#365, #380, #385, #386, #393, #394), fixed the `inputlane-mesh-native.js` test flake (#387), and removed the duplicate `shared/test/mac-headless.js` wrapper (#410).
- Build, CI & test tooling: added `--use-mock-keychain` and `--password-store=basic` to all headless Chrome launchers (#388); `tools/build/local-check.py` disables Gradle VFS watching, runs lockless pure-interpreter `--plan-check`, executes isolated checks in 4 workers, parallelizes `syntax` (28×–42×) and `local-check.test.py` (6.9×), scopes gate locks per worktree, and uses a non-starving blocking `FileLock` queue (#373, #389, #399); closed Fx2 listeners on shutdown and minted throwaway test certs in pure Node (19.7× faster across Fx2 suites, 50/53 OpenSSL fallbacks eliminated; #395); sped up `network-cache.js` (14.9×; #374), iOS Swift test runners (−39%; #378), parallel Mac builds (−44%; #381), Android JVM-only Gradle tests (−38.6%; #384), and CI workflows (−64.8% Shared tests + Gradle/Cargo/Electron caches; #398).
- This cut is fork build 228. The marketing version stays 3.3.4. The Android phone `versionCode` is 100228.

### Known issues

- Device proofs for #220, #227, #236, #270, #272, #321, and #326 run on installed build 228 and are recorded on each issue.
- Owner aesthetic decisions (#293) remain open.
- The Mac signature is Apple Development, not Developer ID.

---

## [TwinDesk fork 3.3.4 (225)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-225)

### Fixed

- #320 Drive no longer reads a missing, unreadable, replaced or partly listed folder as deleted files. It pauses, says why, and sends no deletion.
- #321 A folder upload to the phone never overwrites or deletes a file with the same name in a subfolder. The new file is numbered.
- #325 A cancelled or failed upload is deleted only while the file at its path is still the upload's own.
- #326 A clipboard file offer cannot name a folder outside the Android app's clipboard cache.
- Mac and Android: a case-only rename or a move onto itself no longer deletes a file on the phone's mounted storage. On Android, an upload that is cut off leaves the existing file alone.
- Mac: a copy to the mounted phone that was cut short is reported as a failure. A file interrupted twice keeps what had arrived. Save As, photo moves and photo backup work on volumes without hard links.
- Mac: Forget removes both halves of a two-way pairing and the SSH key, and cuts transfers still running. In Multi-device, a forgotten device is not introduced again until it is paired by code.
- Mac, one-to-one: a network invite no longer releases this Mac's session or takes over a host.
- Mac: a paired computer can raise or close only the windows this Mac listed to it.
- Mac: Take over goes only to the host Connect was pressed for, within 15 seconds.
- Mac, Multi-device: a switch turned off with nothing connected stays off for every paired device. Turned on, it goes only where it was on before. Pointer sharing follows each device's own switch.
- Mac: a pairing made after Disconnect comes back by itself after a drop, and forgetting a sleeping or busy host lets the others be tried. Two Macs that dial each other at once keep one session.
- Mac: sound to another computer retries after a failure or a change of route. The phone's sound and microphone restart after their session ends. A modifier held as the pointer leaves the phone is released.
- Mac: the one-to-one Drop page gets its room state. The full Android install finishes its steps, and phone setup grants notification access to the right listener.
- Android: a pairing link from outside the app asks first, and cannot replace another paired computer.
- Android: phone-to-phone notifications follow the allow list, a connection gets one pairing code, and shared sound no longer loops.
- Android: every connect and pairing attempt has a deadline, a computer paired only over Bluetooth or cable is retried, and an update download is no longer cut at 20 seconds.
- Android: folder sync skips a refused file and goes on. Long non-Latin file names are saved. The Deck window view and the shortcut editor no longer crash. Another phone's Messages and Photos pages open in every language.
- Android TV: a cancel stops the file being sent, a shared file is sent once, the service stays up for a phone alone, and the computer is told when nobody is watching.
- Network: a restart, an interrupted start or a sign-out no longer registers another Tailscale node. Sign out revokes the node when the network is stopped or has failed.
- #241 Files and Phone Files are tables with keyboard control.
- #238 Settings stays in the Dock and Command-Tab when the main window is closed.
- #236 The sidebar names its Devices section, and ReZume shows its title once.
- #265 The Mac's controls use the system accent instead of a fixed blue.
- #292 Keyboard focus on the Mac is one visible ring.
- #260 An empty Size cell in Clipboard history is named "No size".
- #266 The File Shelf uses system colours and follows light and dark mode while open.
- #267 The phone and computer view windows are named after the device, and their toolbars line up with the window buttons.
- #273 Typed text and open sections survive a fold on Android.
- #276 Android's window bars follow the theme picked in TwinDesk.
- #259 The Mouse page's pointer line is translated.
- #268 #269 General settings and the Deck have 48 dp targets and names for TalkBack.
- #290 Android page and group titles are TalkBack headings.

### Changed

- #304 An upload in progress in TwinDesk Web can be cancelled.
- #305 Calls and the call window say where the call's sound is, and a move that is not possible is disabled instead of hidden.
- #264 Mac feature pages start with a labelled switch, and the introduction no longer hides the settings.
- #263 The Mac sidebar has no New labels.
- #231 #270 Android explains a permission, and which device asked, before the system prompt. The microphone is included.
- #230 #233 #234 #271 Overview, the share pages, About, and the phone and media pages use Material 3. Forget on Calls asks first.
- #272 In-app messages on Android are Snackbars.
- #291 Search and history preview the back gesture.
- With Multi-device off, Connect no longer ends another device's session on a Mac that only connects to this one, or undoes a Disconnect made there.
- A folder uploaded to the phone twice makes numbered copies in its subfolders instead of replacing the files.
- Drive does not make a missing folder again, and sends no deletions while it holds more than 100,000 files.
- TwinDesk Network stops with an error when its saved sign-in is damaged, instead of registering a new device.
- This cut is fork build 225. The marketing version stays 3.3.4. The Android phone versionCode is 100225. The iPhone and iPad app has no changes since 212.

### Known issues

- #220, #227, #236, #238, #265, #270, #272, #292, #321 and #326 still need a check on a device.
- Connect and Take over between two Macs, Forget during a transfer, and Android sound and file transfers still need a check on a device.
- A disk mounted inside the Drive folder that drops to an empty folder still reads as deleted files.
- If Tailscale can't be reached at sign-out, the device stays in the Tailscale account.
- The signature is Apple Development, not Developer ID.

---

## [TwinDesk fork 3.3.4 (212)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-212)

### Fixed

- #220 A release with no Mac download is no longer offered. v3.3.4-212 publishes the signed disk image and its checksum.
- #236 The Mac window remembers its frame, and the sidebar is a source list.
- #237 The menu bar hides the sidebar, and the toolbar keeps a 78 pt inset so the window controls stay off the title.
- #238 Settings opens in its own window, in the app's language.
- #239 Connection rows are titled, and feature rows are switches.
- #240 The Clipboard page drops the intro card and lists Recent as a table.
- #242 The pairing question is an alert, and the notification toast is a named control.
- #227 Android colour and type come from a Material 3 scheme, and the picked accent stays the accent.
- #228 Connection and About use Material 3 rows, switches, and menus.
- #229 The compact bar has at most five destinations, and Back returns to the start page.
- #232 One screen mode is marked, and the pointer line is stated once.

### Known issues

- #241, #230, #233, and #234 are still in review and are not in this build.
- The Mac is still on 203 and the Galaxy is still on 204. This cut was not installed because those locks were held.
- The signature is Apple Development, not Developer ID.

## [TwinDesk fork 3.3.4 (203)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-203)

### Fixed

- #172 Terminal.view and the ssh.info answer called os.userInfo().username with no guard, so a throw aborted the state push. Both now use one helper in mac/terminal.js that yields an empty user name on a throw, as lockview.js already does, and the view still returns. mac/test/terminal-userinfo.test.js covers it.
- #174 The iOS root layout chose the iPad split from userInterfaceIdiom. RootView now uses the split at regular width and the tabs at compact width, so a fold swaps them and a Plus or Max iPhone in landscape gets the split. HomeView offers its search field at compact width only.
- #175 Duo tab bar placement was forced from the hinge pose. DuoTabSidebar is gone: no sidebarAdaptable style and no defaultTabBarPlacement. The TabView runs only at compact width, and iOS places its bar there itself.
- #176 iOS orientation lock read interfaceOrientation and split iPhone from iPad. freeMask is the app's declared orientations mapped to mask bits once, and WindowShape.isWide decides portrait or landscape. The Deck hands the phone back to the app's own mask. PhoneInfo observes the scene's effectiveGeometry by KVO, re-attached on activation, instead of the device-orientation notifications and a 0.4 s delay.
- #177 iOS screen size fell back to UIScreen.main. Orientation.scene prefers the foreground-active scene, and Orientation.pixels is the key window's points times its display scale, then the scene's screen. Screen's policy, Peer's maxSize and PhoneInfo's display read it; with no scene, Screen sends nothing and PhoneInfo leaves the display out.
- #178 Duo fold clearance was manual padding. FoldNavigationPane and its stack modifiers are gone. Columns lays its sides out in ArrangementView with the split style at iOS 27.1+, and PageView, Sidebar and SearchView clear the active division's own reserved frame through ReservedRegionClear. FoldInset pushes a single-column page off one side of the fold's frame and maps leading and trailing to the layout direction, and the margins are kept only when the frame is unusable. ios/test/duo-layout.swift asserts a margins-only inset does not clear the fold.
- #179 Full-screen iOS media always letterboxed. PeerScreenFeed keeps the pane and picks aspect-fill only when the crop stays within MediaFit's allowance, re-deciding when the stream's size changes. The peer screen, the photo preview, the viewer and the Remote draw the dark Backdrop instead of flat black, and the layer is clear.
- #180 iOS full-screen pages bled one safe-area rectangle. The viewer's picture and the Remote's fallback pane bleed only top and bottom through EdgeBleed, so the vertical tab bar and the Dynamic Island in landscape never cover them, while the hidden status bar and home indicator still may.
- #181 The Mirror guide used a fixed iPhone or iPad frame. The device drawing is GuideFrame's clamped aspect of Orientation.size, and the Control Center copy follows the home indicator or a regular width and height.
- #183 Duo sheets were framed into one hinge pane. FoldClearPane and its call sites are gone: the share, search, arrange, history and pairing sheets, the Deck editor and picker, and the peer photo and screen sheets use the system sheet, which moves off the fold on its own. The Duo layout guard gains rule 183, and the ReservedRegionClear page clearance is unchanged.
- #185 The Android shell never read a window size class. WidthClass (compact under 600 dp, medium to 839, expanded from 840) and a compact height come through LocalWindowClass, and shellNav() is the one place that turns the class and the hinge into a sidebar or a bottom bar. Expanded also caps the page column at 840 dp and centers it, and showDock follows the width class.
- #186 Android locked orientation in the manifest and in onCreate. The Deck and DeskDeck manifest locks are gone, and automatic holds go through OrientationPolicy, which applies them only below 600 dp smallest width so a Fold's inner screen keeps its own shape. A person's own choice passes through unchanged on every screen, and the cover screen keeps the holds. MirrorRail's first rule is applied after its overlay is laid out.
- #187 Fold pose changes were not animated. One Animatable settle per pose change eases the controls pane in: the layout snaps to the target panes, so the WebView and SurfaceView are not resized on every frame, and the controls pane starts 12 dp further from the crease and fades from 0.6. The content pane gets a backdrop scrim instead of a translation, and Remove animations snaps to the end.
- #188 The viewer and the peer picture letterboxed on pure black. The bands are now ViewerBackdrop (#0B0B0D), the Remote's existing dark: the computer viewer, the peer picture's frame and the viewer web page behind object-fit: contain use the same color, and a source check keeps #000 out of the viewer page's backgrounds.
- #189 Full-screen viewer and remote inset only the cutout, or only the bottom bar. FullScreenInsets unions the system bars with the display cutout, each side on its own, so a side navigation bar or a cutout in landscape is padded too while a hidden bar is still 0. The viewer rail now always aligns to the padded controls pane, not only when folded. The Dock handle and tiles clear a side bar too. The IME keeps its own handling in the controls pane.

### Changed

- This cut is fork build 203. The marketing version stays 3.3.4. The Android phone versionCode is 100203.

### Known issues

- The iPhone Duo unfolded vertical pose and one pushed page were not confirmed.
- The Galaxy poses were not run: unfolding with the Deck, the gamepad, and a non-Mac viewer, then folding back; a person's rotation lock on the inner screen; the taskbar leaving no gap under the viewer or the Dock; the fold settle over the stream.
- No device was installed from commit a75a7ec2. The install of this build is after the prerelease, the same build on iPhone Duo, iPad, and Galaxy.

## [TwinDesk fork 3.3.4 (202)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-202)

### Fixed

- #163 twindesk-mcp looked for local-api.json under the upstream MacShare profile. apiFile() in tools/twindesk-mcp/server.js now defaults to ~/Library/Application Support/io.github.alexfoxtm.twindesk/local-api.json, the folder mac/store.js writes. TWINDESK_API_FILE still returns first. MACSHARE_PROFILE still selects the profile folder and loses when both are set. tools/twindesk-mcp/api-file.test.js compares paths only and does not read the file.
- #164 PRIVACY.md told a fork user to delete the upstream data folder. It now names ~/Library/Application Support/io.github.alexfoxtm.twindesk and ~/Library/Logs/AlexfoxtmTwinDesk.
- #165 A later English copy of "Show fewer" and "Show {count} more" in de, es, ru, tr, zh-CN, and zh-TW overrode the translation. Those later copies are gone. The six portal keys still exist once per catalog, and en.js keeps one copy. shared/test/i18n-duplicate-keys.js fails on a repeated key. pa.js is untouched.
- #166 An unexpected exit of macshare-calls left the call dead. The exit handler in mac/callaudio.js calls the existing bounded _retry() when the session was not stopped. stop() nulls the process first, so a requested stop does not start the helper again. shared/test/call-audio-respawn.js covers that. No Apple framework file changed.

### Changed

- This cut is fork build 202. The marketing version stays 3.3.4. The Android phone versionCode is 100202.

## [TwinDesk fork 3.3.4 (201)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-201)

### Fixed

- #156 Multi-device welcomed a device forgotten while its hello waited on the fast-files wait. `closeDevice` in `mac/mesh/server.js` also matches an unauthenticated pending id and sets `released` before `fail`, so the queued welcome cannot commit. Forgetting a different device still lets that hello commit. No 1 second force-close was added.
- #157 `shared/test/mic-socket.test.js` stubs `electron` through `Module._load`. `node shared/test/mic-socket.test.js` exits 0 with no `NODE_PATH` and no `electron` package.
- #158 `docs/multi-device.md` names `mac/ui-multi.js` for the one-to-one tab and `mac/mesh/ui-multi.js` for the Mesh page. `shared/ui-multi.js` does not exist and is no longer named.

### Changed

- This cut is fork build 201. The marketing version stays 3.3.4. The Android phone versionCode is 100201.

## [TwinDesk fork 3.3.4 (200)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-200)

### Fixed

- #151 The live installer treated an unreadable phone answer as a physical device. The automatic path and --device accept only ro.kernel.qemu of 0 or false. Empty, unknown, 1, true, a failed read, missing adb, only emulators, or two non-emulator devices refuse before anything is installed. --dry-run and --no-install skip that check.
- #152 docs/tests.md names node --test for the seven Run headers that already say it: shared/test/ui-media.js, shared/test/ui-hub.js, mac/test/rtt-send.js, mac/test/peer-held-owner.test.js, mac/test/pcs-rtt.js, mac/test/control-visible.js, and mac/test/clip-skip-apps.test.js. Those headers stayed. The workflow run list and skip case stayed.

### Changed

- This cut is fork build 200. The marketing version stays 3.3.4. The Android phone versionCode is 100200.

## [TwinDesk fork 3.3.4 (199)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-199)

### Fixed

- #146 Mac Camera page drops its picture and status line. `shared/ui-camera.js` now calls `el('div', {}, [img, said])`, so the picture and the status line are children. Both Mac windows load that page.
- #147 wake-watch fails under the command its header names. The `electron` stub stays for the whole process. `node mac/test/wake-watch.js` exits 0 without Electron and without `NODE_PATH`. `mirror-toolbar-electron.js` still needs Electron. The macOS job still skips `wake-watch.js`. No workflow run list changed.

### Changed

- This cut is fork build 199. The marketing version stays 3.3.4. The Android phone versionCode is 100199.

## [TwinDesk fork 3.3.4 (198)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-198)

### Fixed

- #143 Android TV test list omits FileResumeTest. `docs/tests.md` now names AboutVersionTest, FileResumeTest, and ViewerInputTest. Those are the three tests in `android-tv/app/src/test`. The coverage row was already correct. No Gradle run. No workflow edit.

### Changed

- This cut is fork build 198. The marketing version stays 3.3.4. The Android phone versionCode is 100198.

## [TwinDesk fork 3.3.4 (197)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-197)

### Fixed

- #136 The sourceless extra-key row no longer claims a cleanup that is not in the tree. The allowlist now equals each catalog's extras: zh-TW 4, pt-BR 78, he 67, pa 6. `shared/test/i18n.js` fails both an unlisted extra and a stale allowlist entry. No language-catalog keys were deleted.
- #137 Two helper tests now have a `// Run:` header, and `key-flags` runs. `portal-edge` compiles `PortalEdge.swift` and `Screens.swift` only, then runs. `crossing-modifier` compiles `CrossingModifier.swift` only, then runs. `key-flags` still compiles `KeyCodes.swift` and now runs `/tmp/key-flags`.
- #138 The iOS share-session fixture now has a runner. `ios/test/run-share-session.py` compiles `ShareSession.swift` and the fixture with `swiftc -swift-version 5` and runs it. The doc names `python3 ios/test/run-share-session.py`. It runs outside hosted CI. No workflow file was edited.

### Changed

- This cut is fork build 197. The marketing version stays 3.3.4. The Android phone versionCode is 100197.

## [TwinDesk fork 3.3.4 (196)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-196)

### Fixed

- #129 The shared loop and the Gate section skip `shared/test/localsend-android.js`. A direct run with an empty Gradle cache prints skipped and exits 0. `shared/test/localsend.js` still runs. No Gradle job was added.
- #130 The seven Mac helper Swift tests now name the sources each test calls in their `// Run:` headers. `portal-return-key` compiles `CrossingModifier.swift` only. `input-source-shortcut` writes a one-line `InputSources` stub, then compiles `InputSourceShortcut.swift`.
- #131 The three Mesh tests now name `node mac/mesh/test/<file>.js` and `NODE_PATH=mac/node_modules` in their headers. The old `node mac/test/...` paths are gone. Comment-only.

### Changed

- This cut is fork build 196. The marketing version stays 3.3.4. The Android phone versionCode is 100196.

## [TwinDesk fork 3.3.4 (195)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-195)

### Fixed

- #118 The shared loop no longer counts the two native lane tests as passes when the example peer is missing. A direct run still prints skipped and exits 0. No cargo step was added.
- #119 The five Electron window suites are excluded from the shared loop. A direct node run still prints the Electron line and exits 0.
- #120 Eight Mesh tests remove the temp folders they create when the process exits.
- #121 Runners compile and run the iPhone BLE guard, Drop policy, and file-share target fixtures. The two existing file runners still run.
- #124 The two headless Chrome suites are excluded from the shared loop. A direct run without Chrome prints skipped and exits 0. The doc no longer says they exit 2.

### Changed

- This cut is fork build 195. The marketing version stays 3.3.4. The Android phone versionCode is 100195.

## [TwinDesk fork 3.3.4 (194)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-194)

### Fixed

- #113 The Gate section names the suites hosted CI leaves out: the two Electron suites, every mac/mesh/test file except phones.test.js and autojoin.test.js, the tools/build fixtures other than release-guard.test.sh and local-build.test.sh, and the ios/test/run-*.py runners. The Ubuntu job's two build fixtures are named. The workflow file is unchanged.
- #114 Thirteen covered rows moved from Proposed tests into Existing coverage. Quick Settings power tile stays proposed. Three Existing coverage rows that had the wrong number of cells now have six.

### Changed

- This cut is fork build 194. The marketing version stays 3.3.4. The Android phone versionCode is 100194.

## [TwinDesk fork 3.3.4 (193)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-193)

### Fixed

- #108 The iPhone interrupted-file fixture compiles and runs. `python3 ios/test/run-files-resume.py` compiles Proto.swift, Fx2.swift, and ios/test/files-resume.swift and exits 0. The received-file runner is unchanged.
- #109 The area audit note names the 2026-12-17 hunt of pairing, reconnect, and notifications, and the Mac test pass that landed #95 through #100. It no longer says those areas were not covered.

### Changed

- This cut is fork build 193. The marketing version stays 3.3.4. The Android phone versionCode is 100193.

## [TwinDesk fork 3.3.4 (192)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-192)

### Fixed

- #95 In Multi-device, an Android phone's messages on its authenticated Mesh ingress are accepted when the Mac's live link is a different outbound socket. A replaced, released, closed, or detached socket still changes nothing.
- #96 The CamShare replaced-socket test slices the CamShare callback, not the Drive callback that now comes first.
- #97 The Mac packaging fixture includes the Punjabi locale the build copies.
- #98 The iPhone mirror-state test sends on the live socket. Another socket of the same iPhone delivers nothing.
- #99 A screen opt-in on a fallback socket leaves the primary Apps-row grant as it was.
- #100 The portal-return test gives the phone stub a live socket, so a phone key still reaches the shared injector.

### Changed

- This cut is fork build 192. The marketing version stays 3.3.4. The Android phone versionCode is 100192.

## [TwinDesk fork 3.3.4 (191)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-191)

### Fixed

- #83 An iPhone file that was cut off and never continued is removed after 24 hours. A launch also removes a partial left by an earlier run. A finished file stays.
- #84 A `file.resume` that arrives after the Mac has already restarted the transfer does not stall the file. An answer of 0 keeps the bytes already written. The offset the phone proposed ends the transfer at once with "The resume answer came too late".
- #90 Forgetting a phone no longer holds the Mac for 30 seconds against paired computers.
- #91 Forgetting a phone clears its Disconnect alert on the Mac, in Direct and in Mesh.

### Changed

- #82 The release docs no longer call #53 the open bug. Build 190 shipped that fix.
- This cut is fork build 191. The marketing version stays 3.3.4. The Android phone versionCode is 100191.

## [TwinDesk fork 3.3.4 (190)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-190)

### Fixed

- #53 An interrupted file on iPhone resumes. Bytes that already match are not sent again, and a pause or a dropped session keeps the prefix that was offered.

### Changed

- This cut is fork build 190. The marketing version stays 3.3.4. The Android phone versionCode is 100190.

## [TwinDesk fork 3.3.4 (189)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-189)

### Added

- #62 Keyboard presets for one-to-one sharing on the Mac. A preset can send another key, a shortcut, or an action. With no preset selected, modifier settings and Ctrl/Command swap stay as they are.
- Contract tests for shared modules that had none: #63, #64, #65, #66, #68, #69, #70, #71, #72, #74, #75, #77, #78, #79, #80, and #81.

### Fixed

- Command-K still closes search when the key event has no target.
- #67 An iOS network port above 65535 is refused, and a join stays on this computer.
- #73 Setting the volume with no helper no longer throws.
- #76 Outside the Mac app, a file transfer does not hold the computer awake.

### Changed

- This cut is fork build 189. The marketing version stays 3.3.4. The Android phone versionCode is 100189.
- #53 An interrupted file on iPhone stays open for a later build.

## [TwinDesk fork 3.3.4 (188)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-188)

### Fixed

- A computer's monitors stay where they were placed when a display appears or goes. A later drag keeps that stored origin.
- A pointer that crosses a middle computer is not held on every edge for a quarter of a second.

### Added

- A live microphone can follow the computer in use. It stays off until that is turned on.
- Punjabi joins the languages on Mac, iPhone, Android, and web.

### Changed

- This cut is fork build 188. The marketing version stays 3.3.4. The Android phone versionCode is 100188.
- An interrupted file on iPhone stays open for a later build.

## [TwinDesk fork 3.3.4 (187)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-187)

### Fixed

- A Mac that cannot decrypt its sealed identity still starts when the older key matches.
- The Mac update check can see a newer fork prerelease.
- Multi-device Local API send files the way a one-to-one send already does.
- The Mac signer can install to a paired iPhone or iPad from profiles it already has.
- An interrupted file continues on Android and Android TV. A Mac partial survives a restart.
- A sound switch for a mesh device that is not on screen starts or stops that device's audio when the switch changes.
- The Mac loads its device identity once per open. A second ask does not decrypt again, and a denial is not tried again.

### Changed

- This cut is fork build 187. The marketing version stays 3.3.4. The Android phone versionCode is 100187.
- Fork build 186 was not published. An interrupted file on iPhone stays open for a later build.

## [TwinDesk fork 3.3.4 (185)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-185)

### Fixed

- A one-to-one activity copy drops a quiet one-time code before it writes the clipboard.

### Changed

- This cut is fork build 185. The marketing version stays 3.3.4. The Android phone versionCode is 100185.

## [TwinDesk fork 3.3.4 (184)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-184)

### Fixed

- A Direct guest no longer saves a host id that is not a device id. An id already saved still loads.
- A host does not store a pairing id that is not a device id.
- Copying notification text invalidates a quiet one-time-code copy.
- A live web screen passes its session into viewer input, so a pointer move injects. A move with no session still does nothing.

### Changed

- Mesh stream tests call the real socket guards.
- This cut is fork build 184. The marketing version stays 3.3.4. The Android phone versionCode is 100184.

## [TwinDesk fork 3.3.4 (183)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-183)

### Fixed

- A mesh guest no longer saves a host id that is not a device id. An id already saved still loads.
- A multi.json that is null, a list, or a number no longer throws, and an existing imported list is kept.
- Replacing or forgetting a web pairing during push setup does not subscribe for the new computer or send the old key. Save All does not download the old files under a later token.
- Dismissing a notification that was relayed to other computers clears it there too. A replaced socket still changes nothing.
- Removing a virtual display stops an additional screen that was mirroring it. A display that comes back under a new id is followed.

### Changed

- This cut is fork build 183. The marketing version stays 3.3.4. The Android phone versionCode is 100183.

## [TwinDesk fork 3.3.4 (182)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-182)

### Fixed

- Switching desktops from another device ignores a socket that is no longer the live one. A message with no socket still switches the desktop.

### Changed

- This cut is fork build 182. The marketing version stays 3.3.4. The Android phone versionCode is 100182.

## [TwinDesk fork 3.3.4 (181)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-181)

### Fixed

- Cancelling an in-progress developer disk image, storing a mesh chat conversation, switching or refreshing the Mac desktop, and applying a relayed phone screen's state ignore a socket that is no longer the live one. A message with no socket still does what it did before.

### Changed

- This cut is fork build 181. The marketing version stays 3.3.4. The Android phone versionCode is 100181.

## [TwinDesk fork 3.3.4 (180)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-180)

### Fixed

- Screen control, clipboard policy, direct screen policy, phone mirror and awake, the phone hub, and the mesh phone bridge ignore a socket that is no longer the live one. A message with no socket still does what it did before. A closing phone link still clears the message read role (`0065f587`).

### Changed

- This cut is fork build 180. The marketing version stays 3.3.4. The Android phone versionCode is 100180.

## [TwinDesk fork 3.3.4 (179)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-179)

### Fixed

- The mesh listeners in `mac/mesh/main.js` now ignore a socket that is no longer the live one. A message with no socket still does what it did before. This covers Drive wake, controller share, the ReZume policy, and network caps (`aced6b75`).

### Changed

- This cut is fork build 179. The marketing version stays 3.3.4. The Android phone versionCode is 100179.

## [TwinDesk fork 3.3.4 (178)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-178)

### Fixed

- The replaced-socket listeners that missed 177 now ignore a socket that is no longer the live one. A message with no socket still does what it did before. This covers layout, terminal nicknames, silence, iOS signing messages, chat pictures, per-phone dispatch, the ReZume link, mesh input, terminal keys, wake info, the unlock link, a clipboard request, the desktop list, the Android phone bridge, and microphone sync (`e7d461a0`).

### Changed

- This cut is fork build 178. The marketing version stays 3.3.4. The Android phone versionCode is 100178.

## [TwinDesk fork 3.3.4 (177)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-177)

Highlights since fork build 172. Builds 173 through 176 were installed on the paired devices and were not published here.

### Added

- Mac windows name every control, and a clickable row is a keyboard target (`c2e48459`, `a3e4300d`).
- iPhone controls are named, and the small tap targets are larger (`5abace8f`).
- Android pages name each control for TalkBack, including Now Playing (`0d67fb1f`, `2629e5d4`).

### Fixed

- A connection this computer has already replaced can no longer type, paste, unlock, share a screen, change the phone, or drive the other Mac and mesh actions. Only the live socket counts (`ff0594be`, `975aeb6b`, `2ce29c79`, `378d3262`, `ca0f7541`).
- On Deck, deleting a tile wins over moving that same tile, and a page that would pass the cap stays under it (`b78f9459`). A tile both sides moved is kept once (`71e1ab27`).
- A received Drop name on Android or iOS cannot read as another device (`4d33ef26`, `9797dc6c`).
- A Mac copy that is only rich text, or a picture other than PNG, still sends (`882077f2`).
- Android waiting files, unlock keys, and screen consent stay with the pairing they belong to (`30bebe8d`, `b50cd68d`, `201a984d`).
- On iPhone and iPad, a repeated received path keeps both files, and a cancelled share leaves none (`417bb0bb`). An unsaved Forget stays on the Connection page, and Forget retires its record before a later welcome can write it back (`8f04551b`, `8dad42c5`).
- ReZume does not offer a private browser window, and it looks only while the pair is on (`f02801d6`, `bca43527`).
- Notification text, rich fields, and bounds stay inside Direct and Multi-device (`77ec38b2`).
- A shell key that ends in a line break or trailing spaces is revoked (`54021bba`).
- Sound, calls, and the camera stop when that switch is turned off (`a4adae1a`). Peer logs stop copying when the collector is off (`791233ef`). A lock tunnel ends when its own device closes (`d1bb7e66`).

### Changed

- This cut is fork build 177 (`f18c9d66`). The marketing version stays 3.3.4. The Android phone versionCode is 100177.
- Android renews its performance locks only during a session (`127ee4a3`). Multi-device idle timers run only while they are in use (`dfd4a180`).
- The menu-bar title treats a missing Now Playing view as no track (`90b90a61`).

Signed Mac, Android phone, and iOS packages are attached to this prerelease. See the [fork build instructions](README.md#build-from-source) for the other install paths.

## [TwinDesk fork 3.3.4 (172)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-172)

Highlights since fork build 168

- The About page on every app names this fork. iPhone, iPad and TwinDesk Web open its source, releases and issues; the Mac and the Android handset open its source and releases, with no issues link; Android TV prints its address as plain text that opens nothing. Download and update links go to the fork's releases, and the author's portfolio and the upstream licence stay as they were.
- Traditional Chinese (繁體中文, with Taiwan wording) joins the other eight languages on every app that has translations: the Mac, the Android phone, iPhone and iPad, and TwinDesk Web.
- Mac updates that arrive as a disk image are checked before they install: TwinDesk reads the app's own build from inside the image, so a stale or mismatched one is refused.
- On iPhone and iPad, signing can refresh every app on the device at once: Refresh all is on the App refresh page whenever other apps can be signed, even before the computer has listed them, and an automatic refresh renews them together instead of only the one running out.
- Every computer's Notifications settings has Disconnect alerts, off at first beside Phone battery alerts: a connected phone that drops and stays away for 5 seconds notifies you; a short blip, or a session this computer ended itself, says nothing; the phone coming back takes it away, and clicking it opens TwinDesk.
- Received files left half-written by a crash, a kill or a shutdown are cleared: half a minute after start, TwinDesk removes what nothing has written to for a day, in Downloads (or the chosen received folder) and in its own incoming folder. It goes by when each was last written, so a long transfer cut off lately can still carry on.
- Android: when Wi-Fi Direct's group goes away under a session (Android tore it down, Wi-Fi went off), TwinDesk used to believe the link was still up; it now notices, and if files or a screen are still waiting it starts the link again the same way it does for a first request.

This is a source release. See the [fork build instructions](README.md#build-from-source) for installation options.

## [TwinDesk fork 3.3.4 (168)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-168)

Highlights since fork build 121

- In Receive Screen on Android, tap or swipe up from the bottom handle to switch displays and desktops. With Deck enabled on both devices and Mac control allowed, you can also switch to a running Mac app or launch one from a row of up to 12 Deck choices. On short screens, the display and desktop controls take priority.
- On Android, iPhone and iPad, use **Check now** in Connection Doctor to measure the round trip to the paired computer. The phone can also alert you when a connected Mac laptop reaches 20% battery while discharging. Alerts are off by default.
- Paired phones can reach the Mac over TwinDesk Network on cellular. On iPhone and iPad, the connection label reflects the active transport.
- Mac screen sharing now answers each capture request once and keeps collecting stream statistics when a sample fails. Cursor portals support a return with the shortcut held. Clipboard actions stay with the selected item when new entries arrive.
- In Multi-device mode, **Skip these apps** now keeps copies local when the foreground app changes between clipboard checks. Android preserves viewer reconnection when the Mac updates its pointer position.
- On Android, turning off Folder Sync stops the active transfer. Cancel in Files or in the notification also clears any queued retry for that copy.
- Android TV builds include the shared connection helper. The iPhone and iPad update screen links to this fork and only offers a download when a newer release includes an iOS installer.
- On updated Macs, iPhones and iPads, managed installs use the confirmed release and device. Turning off automatic updates cancels any pending automatic request.
- The fork now targets macOS, Android, Android TV, iPhone, iPad and Web. Windows and Linux hosts have been retired. Separate Android work and clone profile windows remain disabled.

This is a source release. See the [fork build instructions](README.md#build-from-source) for installation options.

## Upstream changelog

The entries below describe the [original TwinDesk releases](https://github.com/InukaAsith/TwinDesk/releases), including features for platforms this fork no longer builds.

Update every device you pair. A newer TwinDesk still talks to an older one, and a new feature
switches on only when both sides have it ([how that's decided](docs/capabilities.md)).

Numbers like (#143) are [issues and pull requests](https://github.com/InukaAsith/TwinDesk/issues).
Everyone who sent code, reported a problem or tested is thanked under their version.

## Unreleased

- Photos: the viewer stays beside the grid, so it covers the whole window.
- **Windows: an iPhone's Bluetooth link stays up beside Wi-Fi**: Bluetooth no longer goes quiet on
  the same Wi-Fi while an iPhone or iPad is in the session or linked, since iOS ends its Wi-Fi
  socket in the background and Bluetooth is what keeps the session. The computer's invites to a
  linked iPhone failed every time (sent with the wrong Bluetooth subscription), so it was never
  woken to come back. The log now says when this computer advertises, which phone links or goes,
  and which device read its Bluetooth service.

## 3.3.4

### New
- **Hebrew, with right-to-left layout** (#440 by [@181aff](https://github.com/181aff)): every app
  in Hebrew (Mac, Windows, Linux, Android, iPhone and iPad, TwinDesk Web), mirrored for reading
  right to left. Pairing codes, addresses and the phone's mouse buttons stay left to right.
- **Multi-device: cursor portals between displays of the same Mac** (#454 by
  [@pengusto](https://github.com/pengusto)): a portal can lead to *This Mac*, so two monitors whose
  edges don't touch can still pass the pointer, with or without a held key. Each rule shows its
  direction; right-click one to delete it or, for a rule on this Mac, reverse it.
- **Local API: read and change the Multi-device layout live** (#455 by
  [@hughesyadaddy](https://github.com/hughesyadaddy)): `GET` and `POST /v1/layout` rearrange the
  screen grid from a script without a restart, and an outside edit of `multi.json` is picked up.
  See [docs/local-api.md](docs/local-api.md).
- **Phone windows: type Korean, Chinese and Japanese with this computer's input method** (#447):
  what can't go over as keys is pasted. Thanks to [@tyjs1876-bit](https://github.com/tyjs1876-bit).
- **Windows: Phone › App size** (#437): an Android app window at 85%, 75% or 66% density shows more
  of the app, as on a tablet. Applies to the next app opened. Thanks to
  [@m-mddev](https://github.com/m-mddev).
- **Windows: Mouse › Shake strength**: gentle, normal or firm, for Shake to bring the pointer back.
- **Remote (Android, iPhone): the Keyboard button in Air mouse, and Reverse touchpad scrolling** for
  the touchpad and the air mouse's strip (#449). Thanks to [@uqfktcehyef](https://github.com/uqfktcehyef).

### Improved
- **Notifications › Recent is a notification list**: the app's icon, app and device, time, title and
  up to three lines; newest first under a heading per day, repeats folded into one row with ×n.
- **iPhone** (#448, thanks to [@uqfktcehyef](https://github.com/uqfktcehyef)): Remote pages stay
  clear of the Dynamic Island and the home bar; Drop sends photos as JPEGs that fit (HEIC, 48 MP)
  and says when one can't be read; the model shows by name (iPhone 16 Pro, not iPhone17,1); a Wi-Fi
  tip on the cable card.
- **Better Brazilian Portuguese on the desktop** (#424 by [@alexlsilva7](https://github.com/alexlsilva7)).

### Fixed
- **Windows: stuck on “starting”, no QR code, phones can’t connect to port 47800** (#409): when
  this PC’s certificate could no longer be opened with its saved passphrase (INCORRECT_PASSWORD in
  the log), the session server never started. TwinDesk now makes a new certificate; devices paired
  before pair again once. Thanks to [@freakingdan](https://github.com/freakingdan) and
  [@szokwei](https://github.com/szokwei).
- **Security fixes** (#450 by [@icariantk](https://github.com/icariantk)): ws 8.23.0, so no one on
  the network can exhaust memory through unanswered pings; the Linux helper's input copy runs only
  for its own user; the Full KVM client on Windows checks the pipe belongs to the service; a
  beacon's address is tried, not trusted, until a session authenticates there; TwinDesk Web locks
  typing for longer after each wrong code, never sends the device key and refuses other sites;
  Drop can't be used to pose as another device and cleans misleading file names; Drive never
  follows a link out of its folder.
- **A frozen TwinDesk after a graphics driver update** (#452 by [@icariantk](https://github.com/icariantk)):
  a watchdog notices a main thread stuck for good, logs it and starts TwinDesk again. Clipboard
  pictures no longer hold up the start.
- **Windows: wireless debugging pairing failed with Android Studio or another SDK installed**
  (#441, #387, #403, #405; #442 by [@ChrisMorris26](https://github.com/ChrisMorris26)): an SDK's adb
  older than 37.0.0 no longer shadows TwinDesk's own.
- **Windows: Bluetooth advertising restarted every 8.6 s for days** (#453 by
  [@icariantk](https://github.com/icariantk), #443 by [@ChrisMorris26](https://github.com/ChrisMorris26)):
  a working service is kept, and the retry pause grows and gives up on a flapping adapter.
- **Windows: a handle leak in TwinDesk.exe** (#445): about one registry handle a second while
  connected, 70,000 after a few days. Thanks to [@yq101101](https://github.com/yq101101).
- **Windows: two TwinDesk items in the right-click menu** (#451) where Windows 11's full menu is
  turned back on. Thanks to [@caliban511](https://github.com/caliban511).
- **Android: a dozing phone's dropped session comes back by itself** (#439): the phone dials again
  when it sees the computer, and Prioritize performance keeps Wi-Fi awake while connected. Thanks
  to [@Deeptanil](https://github.com/Deeptanil).
- **Mac: a restart that never finished** (#429): Mesh mode, a new language or Restart could leave
  the old copy running with its ports closed and the phone disconnected. A quit now ends within
  15 s. Thanks to [@nxbeeeel](https://github.com/nxbeeeel).
- **Linux: Input access › Fix failed from the AppImage** (#432) with "Permission denied". Thanks to
  [@arangaran](https://github.com/arangaran).
- **Linux: Share screen on Wayland with fractional scaling was blurry** (#421, #423 by
  [@skylightlim](https://github.com/skylightlim)): it streams at physical pixels.
- **Num Lock follows the input, as Caps Lock does**, Full KVM too (#435 by
  [@icariantk](https://github.com/icariantk)).
- **Share screen from a Mac: a stuck Shift on the PC**: a modifier whose key-up macOS kept to
  itself no longer stays down (digits as symbols, capitals, Shift+Enter), and Caps Lock toggles
  off on the PC.

## 3.3.3 upstream changes adopted by the fork

### Improved
- **Multi-device portals: back through any portal, and when to hold the keys** (#401, #408 by
  [@pengusto](https://github.com/pengusto)): the pointer can come back through any of the driving
  computer's portals and lands on that portal's own stretch, also after coming over an ordinary
  edge. The Cursor portals card has a new "When to hold the keys": going there, coming back or both.
- **Android screen viewer: zoom in Touchpad mode on any screen** (#390 by
  [@alexlsilva7](https://github.com/alexlsilva7)): pinch to enlarge the picture even when the
  computer can't send a sharper one, three fingers to pan, and clicks and drags still work while
  zoomed.

### Fixed
- **iPhone and Windows PCs whose Bluetooth can't advertise**: some Windows adapters abort Bluetooth
  advertising every time, so an iPhone never found that computer and its session had nothing to fall
  back on when Wi-Fi went. The iPhone now advertises for such a computer and Windows links to it, so
  reconnecting, Bluetooth in the background and Bluetooth-only pairing work. The Windows helper
  reports the advertising state as Windows does, retries an aborted one with a growing pause, and
  stops after five aborts in a row. Macs are unchanged.
- **Windows: "Location is not available" for Z:\ at every phone connect** (#415): with the phone's
  shared folder set to mount by itself, each connect opened Explorer on its drive, and Windows said
  the drive was unavailable when the phone's server didn't answer yet. The automatic mount now maps
  it quietly; Open still shows it. Mac and Linux the same (no Finder or file manager window each time).
- **Photos › Copy did nothing on the computer** (#414): Electron 44 took out the call it used; the
  picture goes on the clipboard as every other picture does. Pictures sent from TwinDesk Web too.
- **Windows: copying files selected on the desktop with the copy shortcut** (#410): the desktop's
  selection is read through a typed call to Windows' shell, as the late-bound one could fail and
  gave nothing to copy. When it can't be read, the log says why.

## Fork 3.3.2, build 120

- The Galaxy Mac viewer uses one toolbar row, expanding across the unfolded screen. Its menus keep scale and desktop actions accessible on the cover.
- On iPhone, tapping an editable field in a Mac full-screen view opens the software keyboard when the session has input permission. Moving to a second field keeps it open.
- PC window crops follow display changes, ReZume keeps windows inside the available physical display, and an active viewer can take over virtual-display sizing when another switches to Bluetooth.
- A return portal can use a shortcut held on the driving Mac. Releasing a dragged file during an interrupted handback preserves its release position.

[Build 120 release notes](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.2-120)

## Fork 3.3.2, build 119

- Full screen can open on a TwinDesk display shaped to the viewing device. Rotating or folding the device updates its display size. Mirror fills the viewer and offers Fit for the entire picture.
- The bottom Dock lists displays and Mac desktops, marks the current selection, and hides after a selection or three seconds of inactivity.
- Galaxy adds direct Fill, Fit, actual-size and previous/next desktop controls. The viewer remembers its display selection.

[Build 119 release notes](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.2-119)

## 3.3.1

### Fixed
- **Deck: OBS Connect did nothing in Multi-device** (#394): the computer's Deck page had no way to
  save OBS's port and password there. It does now on the Mac, Windows and Linux, and OBS tiles show
  OBS's scenes and sources in Multi-device too.
- **Deck: a new Go to page tile turned into a Label** (#394): it stays a Go to page tile with
  Choose a page until one is picked. A tile whose page was removed waits for another the same way.
- **Deck brightness on Windows laptops** (#395): the built-in display is also found through Windows'
  own brightness (WMI), which most Windows 11 laptops answer, when the display driver's doesn't.

## 3.3.0 

### Fork build 106 (Mac)

- Disconnected desktop descriptions such as Share screen use the localized words “this computer”. Connected headings preserve the selected device’s name.
- Fixed a Mac error that could interrupt the peer label refresh.

See [v3.3.0-106](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.0-106) and [upstream ports and credits](UPSTREAMS.md).

### Fork build 105 (Mac)

- **Multi-device Debug:** open Debug from General. Search can still find it, and using Back preserves the selected browser. General shows activity from the last two minutes.
- **Phone Files:** open Saving and Shared folders from the gear, including when browsing is unavailable. Starting an import returns to files.

See [v3.3.0-105](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.0-105) and [upstream ports and credits](UPSTREAMS.md).

### Fork build 104 (Mac)

- **Multi-device:** while a TV or browser is selected, **With {computer}** opens the named computer's pages after its selection is confirmed.
- **Virtual displays:** the documentation now describes four added displays alongside Extend.

See [v3.3.0-104](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.0-104) and [upstream ports and credits](UPSTREAMS.md).

### Fork build 103 (iOS)

- On iPhone Duo, the native tab bar stays visible in Dark Mode. In book and tabletop poses, pages stay clear of the hinge, including when opening a detail page.
- Build this iOS package with Xcode 27.2 and `BUILD_NUMBER=103 ./ios/build.sh`.

### Fork build 102

Installed on 2026-12-02. Mac, iPhone, and iPad are build 102. Galaxy `versionCode` is 100102.
The fork release is [v3.3.0-102](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.0-102).

- **Refresh now:** when the selected profiles are still valid, the page returns the current build and does not run xcodebuild. A signalled codesign failure stays a short message. Authorization headers and structured records stay off the page and out of the log.
- **Tailscale:** a 100.x address does not replace the computer's stored LAN address.
- **Android viewer:** screenshot and auto-rotate on the computer screen use the same rotation flag as the side rail, so the release package builds.
- **iPhone photo backup:** the file offer keeps the batch id the phone named.

### Fork upstream sync, December 1

- **Linux on ARM:** AppImage and Debian packages build on native x64 and arm64 runners. The arm64
  package uses the distribution's `adb`. Thanks to [@Spifey](https://github.com/Spifey) for [#384](https://github.com/InukaAsith/TwinDesk/pull/384).
- **Multi-device Share screen:** Mirror and Extend share a card. Windows and Linux X11 offer that
  card's Mirror to each viewer independently. Mac and Windows list added virtual displays with size controls.
  See [upstream ports and credits](UPSTREAMS.md).

### Fork build 094

- **Multi-device Android screen:** open a paired Android phone from a second computer on the local
  mesh through the computer connected to the phone over LAN or USB. The last viewer releases the
  bridge after a short idle period. A viewer closes if its route leaves the local mesh.
- **Multi-device:** a failing message handler no longer interrupts the other handlers.
- **Mac:** Fn keys, navigation keys and the numeric keypad carry their native flags when sent from
  another device. The Share screen map follows the selected Extend or Mirror mode for default targets.
- **Clipboard on Mac:** the settings page explains how to turn off Handoff if a copy stalls a switch.
- **Shared folders:** an offer can be accepted with Drive off. File-manager Share also reaches
  TwinDesk when it is already running.
- **ReZume:** the computer that turns it on second learns that the other computer already has it on.
- **Linux packages:** CI builds the iPhone USB control helper alongside the other helpers.

### New
- **Several virtual displays** (Mac and Windows, Multi-device › Share screen): Add virtual display (1280 × 720 up to
  3840 × 2160) creates up to four added displays alongside the existing Extend display. Drag an added display onto
  a device to share it like a real screen. Remove gives the devices it was shared
  to nothing. The map has no separate Extend tile now: the TwinDesk virtual display shows among the
  screens while Extend is on. Older devices that ask for Extend get it as before.
  On Windows they are more monitors of the display driver Extend uses, there as long as they're added;
  adding or removing one starts the driver again, so its monitors blink once.
- **iPhone over USB** (iOS 27 and later, Developer Mode): an iPhone on a computer's cable, its screen
  and real touches, buttons and keys through the cable, on the Mac, Windows and Linux; and from any
  other computer of the mesh through the one with the cable. The cable is linked to the iPhone's
  TwinDesk app once (a Link prompt on the iPhone) and recognised on every computer after that. The
  developer disk image comes from Xcode, a Mac of the mesh or the public mirror. On Linux without an
  HEVC decoder the picture is converted with ffmpeg (#357 by [@icariantk](https://github.com/icariantk)).
- **Phone's internet** (Connection, off by default, #361): this computer's browsers and most apps go
  through the phone's mobile data, Wi-Fi or VPN (NetBird, WireGuard, a work VPN), on the same Wi-Fi or
  the phone's hotspot, with no hotspot setup, root or per-app proxy. The system proxy points at
  TwinDesk while it's on (Windows; Linux with GNOME's settings; elsewhere the card gives the address)
  and comes back when it stops, when the phone goes, when TwinDesk exits, or at the next start after a
  crash. Each connection proves the session's secret to the phone. Apps that ignore the system proxy
  keep this computer's own network. Shows the data passed and whether the phone's VPN is up.
- **Deck look and ready-made pages** (#362): Classic, Glass, Minimal or Big text to start from, then
  solid, glass or outline tiles, text size, spacing, corners and background, previewed live on the
  Deck page and drawn on Android and iPhone. Ready-made Media, Development, Gaming and Streaming pages
  for the phone held sideways. A page or the whole Deck as a file to share, and Import (files,
  folders and scripts of this computer are left out). On Android the media widget shows the cover,
  and wide CPU, memory and heat widgets a graph of the last minutes.
- **Debug in General** (Multi-device): the Debug page opens from General › Debug, which also shows
  when someone is debugging this computer, instead of a place of its own in the sidebar.
- **Phone Files settings behind a gear**: Saving and Shared folders open from the gear at the end of
  the file bar, so the files fill the page.
- **Enter sends in every app** (Phone windows › In every app, off, #359): with the phone's
  Accessibility, Enter in any app presses the field's Send, Post, Reply or Comment, else its own
  Enter action (search, go), else adds a new line; Shift+Enter is a new line. Linux gets Enter sends
  with its keyboard on the phone, as Windows and the Mac had.
- **Hide the on-screen keyboard** (Android › Keyboard, off, #359): while a computer is connected, a
  tap in a text field leaves Android's keyboard closed.
- **Mission Control key** (Mac): F3 on an Apple keyboard opens Recent apps on the phone (#358 by
  [@rayjaywolf](https://github.com/rayjaywolf)).
- **Modifier keys** (Keyboard, one-to-one, off by default): set how each modifier key from the other
  computer lands here, left and right apart, e.g. a Mac's left Option as this PC's left Ctrl while
  its right Option stays Alt. A key left As it is behaves as before, Swap Ctrl and Command included,
  and a key held while the table changes still comes up as it went down. Multi-device comes later.
- **Capsule notifications** (Notifications › Showing here › Look, with TwinDesk's pop-ups): a phone's
  notification as a small capsule at the top centre of the screen that opens into the whole card,
  with Reply, the app's buttons and pictures, while the pointer is on it. Card stays the default (#355).
- **Network fallback** (General › Network and Bluetooth, off by default, one-to-one, #345): when the
  Wi-Fi drops and the session carries on through Bluetooth, the phone makes a Wi-Fi Direct link and
  the computer joins it, so screens, sound and files go on. When the phone sees its own Wi-Fi again
  the link goes and the session moves back onto the network. A computer that hosts the link itself
  (Windows) watches its own network instead. Not with an iPhone, which hosts nothing. Untested
  between devices.
- **Network for TwinDesk** (Linux, General): with Ethernet and Wi-Fi on separate networks, pick the
  one whose address TwinDesk shows, puts in the pairing QR code and uses for Wake. Automatic now
  prefers the network of the default route after the connected device's, so a direct cable to
  another computer no longer comes first; discovery still looks on every network (#350).
- **TwinDesk TV** (new app for Android TV and Google TV, Android 7.0 and later, under 400 KB): pair it with
  a computer as you would a phone (the code shows on the TV), then the computer's screen on the TV
  (Mirror or Extend, sized to the TV), its sound, files both ways (to Downloads › TwinDesk, or Share
  from any TV app) and the computer's cursor and keyboard over the TV (switch on TwinDesk TV in the
  TV's Accessibility settings; the arrows and Enter move the TV's focus on Android 13 and later).
  Computers show it with a TV icon and only the pages a TV can use, with its own Overview.
  The TV app is laid out like the TV's own settings: a rail with Overview, Connection, Screen
  (Mirror or Extend, Resolution and Smoothness, shared with the computer's Share screen), Sound
  (on or off, volume), Files (send, recent), General and About, and the computer and its ping
  under the title with a green dot while connected.
  A phone connects to a TV too (Connection › Connect with Android lists TVs; pair with the code on
  the TV): its Remote page becomes a trackpad for the TV (drag to move a pointer, tap to click, hold
  for a long press, two fingers to scroll) with Back, Home, Recent, the arrows and OK. The TV keeps a
  computer connected at the same time. Tested against the TV emulator with a scripted phone; the
  phone's page is untested on a device.
  Nothing runs on the TV while it isn't connected or open. A TV whose Android System WebView is
  older than 72 is asked to update it for the screen and sound (files and the cursor still work).
  Untested on a real TV: built and checked against Android 7 APIs, and the computers' pages for a TV
  tested in the Mac and Windows windows.
- **Biometric unlock** (Full KVM, Windows and Linux, off by default): a phone's fingerprint, Face ID or
  Touch ID unlocks this computer's lock screen, and its login screen in Always. Add a device from the
  Full KVM tab: one administrator prompt, and both screens show the key's fingerprint to compare.
  **Ask the phone when the lock screen opens** (on): waking the lock screen asks the phone by itself and
  the computer signs in once it says yes; on Windows TwinDesk's tile is the default sign-in option, with
  the password and PIN still under Sign-in options. The phone also gets a notification when the
  computer locks, and Unlock on Overview. Each unlock is a fresh signature that the computer's service
  checks itself; on Windows the password is kept encrypted under a key only the phone holds. Only on
  this network or USB; 5 failures lock it for 15 minutes. **Allow phones** (on) and **Allow computers**
  (off) on the computer; General › Biometric unlock on the phone (off).
- **TwinDesk Pro**: the Full KVM edition is now called TwinDesk Pro (free; Pro as in professional) and
  shows a PRO pill next to the app's name. Nothing else changes in it.
- **Unlock other computers** (Mac with Touch ID, Windows with Windows Hello, off by default): unlock a
  TwinDesk Pro computer that allows computers, in one-to-one from Overview and in Multi-device from
  the Mesh manager page.
- **Mesh managers** (Multi-device, off by default): a TwinDesk Pro computer or any Mac can be a manager.
  It picks computers one by one, and each is added only once it accepts on its own screen; then the
  manager may lock, sleep, restart or shut it down. Biometric unlock is a separate choice per computer,
  off by default, only for a TwinDesk Pro computer, and that computer accepts the risk itself. Revoke
  on the managed computer, or the manager turning the mode off, drops everything. Phones are never
  managers: a phone shows the mesh's computers read only and unlocks only the computer it's connected
  to, directly. Other editions show the switch grayed with a link to the Professional edition.
- **Battery levels of computers**: a laptop's battery (and Charging) shows on the phone's Overview ›
  Computers and on a computer's Overview. A computer without a battery shows none. Untested on devices.
- **Jump to a device** (Multi-device, Mouse › Screen and Keyboard): click a device on the map and record
  a shortcut of 2 to 4 keys; pressing it puts the cursor on that device, in the middle of the edge it's
  reached by. This computer can have one too, to come back. Works while driving another computer; at
  home it's a global shortcut, so not on Linux under Wayland, and a shortcut another app holds shows
  an error under the map.
- **Controller sharing** (Camera & Controller › Controller, one-to-one and Multi-device, off by default): pick
  which of this computer's controllers to share (the ones it sees are listed once a button is pressed)
  and the computers it plays on, several at once in Multi-device. A receiving Windows or Linux computer
  turns on **Let a shared controller play here**, sees the controllers shared with it and picks the one
  that plays (only one at a time); games there see an Xbox 360 or DualShock 4 controller through the
  same driver as Real gamepad, with **Install driver** (Windows, ViGEmBus) or **Set up** (Linux) on the
  page. It lets go after 30 seconds without input. The states go straight to that computer on the
  input lane (UDP) with the session as backup, about 7 KB/s while playing. Sending works while a
  TwinDesk window is on screen (not minimized or hidden); a Mac sends but can't receive, and the page
  says so. Older settings keep working. Untested between devices.
- **Camera & Controller in two tabs**, each with its own switch at the right edge of the tab bar; the
  page's switch turns the whole module on or off. In Multi-device, sharing this computer's camera asks
  who may see it (the device selected in the sidebar ticked), with Change later; a computer that gets
  more than one camera picks where it comes from (**Camera from**).
- **Photo backup** (Photos › the settings button, Mac, Windows and Linux, with Android and iPhone; off by
  default): pick the phone's albums and they're copied into a folder here (Pictures/TwinDesk/<phone>, or
  one you choose), each album in a folder of its own, new photos following whenever the phone is
  connected over USB or Wi-Fi. **Videos too** and **Remove here what's removed on the phone** (to the
  Trash or Recycle Bin, only this backup's unchanged copies) are off too. One file at a time, after any
  files you're sending yourself, never over Bluetooth. While it's off nothing of it loads or runs, here
  or on the phone; on, it works only when the phone connects or says its library changed, with no
  polling. The iPhone's Photos page lists albums too now.
- **New** pill on what this version adds (the sidebar's pages, Photo backup's button, File Shelf), on
  the computers, Android and iPhone, gone once it's opened.
- **File Shelf** (Mac, Windows and Linux, one-to-one and Multi-device; tray menu and Files › Recent): the
  last files received, to drag into another app or show in Finder, Explorer or the file manager (#377
  by [@alexfoxtm](https://github.com/alexfoxtm)). It now also holds files of your own: drop or paste them
  in, drag them out (one or all), or right-click for Copy, Copy to… and Move to…; they stay where they
  are, held while the shelf is open, and its close button lets them go. Each shake opens a new shelf;
  the tray and Files show the last one open. File Sharing › File Shelf (its own tab) shows how it works and has
  **Shake to open** (off by default): shake a file while dragging it and the shelf opens under the
  pointer (Mac, Windows, Linux under X11; while off nothing watches the pointer; a firm shake does it,
  longer and quicker than shaking the pointer home), and it turns on or off with nothing connected.
  The icon at its top
  right switches to Recently received. Files dragged from the shelf into its share corner show the
  devices connected: let go on one to send to its Downloads, or hold for its choices, where **Portal**
  takes the pointer there with the files still held (a Mac one-to-one for now).
- **Sidebar spaces and separators** (Mac, Windows and Linux): the groups are set apart by a space again,
  with a line only above Multi-device, General and About. Arrange has both: Add space and Add separator.
- **Task alerts** (#378 by [@alexfoxtm](https://github.com/alexfoxtm)): put `twindesk-notify` before a command in a terminal on the
  Mac, Windows or Linux and the phone tells you when it ends, with its exit code. General › Local API
  installs the command (it runs with TwinDesk's own runtime, no Node.js needed); turn on Task alerts on
  the phone (Android: per computer; iPhone: Notifications).
- **Phone battery alerts** (Notifications, off): one notice when the phone falls to 15% and one when
  it's full (#379 by [@alexfoxtm](https://github.com/alexfoxtm)).
- **Lock when the phone disconnects** (General › Security, off; Mac, Windows and Linux): this computer
  locks when the phone goes. On Linux the logind watcher runs only while the switch is on (#380 by
  [@alexfoxtm](https://github.com/alexfoxtm)).
- **Activity** (every computer, Android and iPhone): one searchable page with the recent clipboard,
  notifications, files and calls, newest first, built from what TwinDesk already keeps. It has its own
  switch (off: nothing is read or listed) and is a module (off: none of it loads) (#381 by
  [@alexfoxtm](https://github.com/alexfoxtm)).
- **Scan document** (Camera, Android and iPhone): pages from the phone's camera into one PDF on the
  computer; the iPhone uses the system's document camera, and also takes photos for the computer
  (#382 by [@alexfoxtm](https://github.com/alexfoxtm)).
- **Modules on the iPhone** (General › Modules): a switch per page, as on the computers and Android.
- **Stay while an app is fullscreen** (Mouse, off; Mac, Windows and Linux on X11): the pointer doesn't
  leave at an edge while a game, video or presentation fills the screen; the hotkey still switches (#373).
- **Use the whole edge** (Multi-device › Layout, per device, off): a small device takes the whole edge
  of the monitor it alone touches, positions scaled along it, both ways (#376).
- **Linux on ARM** (Raspberry Pi 5 and other 64-bit ARM computers): AppImage and .deb for arm64, with every
  helper built for ARM. Phones use the system's adb (`sudo apt install adb`, recommended by the .deb), as
  Google ships adb for x64 Linux only (#384 by [@Spifey](https://github.com/Spifey)).
- **Send with TwinDesk** (Mac, Finder › Quick Actions): send any files and folders. In one-to-one they
  go to the other device; in Multi-device TwinDesk asks which devices.

  Tested: the PAM module against the service on Ubuntu 24.04 (yes signs in; a no and a forged key don't),
  and every message flow with simulated devices. Not yet on devices: the Windows credential provider and
  Windows Hello (built by CI), Android's and the iPhone's prompts, the Mac's Touch ID, and unlocking
  from a mesh manager.
- **Drop** (Share › Drop, Mac, Windows, Linux, Android, iPhone and iPad, one-to-one and Multi-device): one
  conversation with every TwinDesk device. Send text, links, pictures and files (up to 5 MB) to
  everyone or to one device. No server: the mesh passes each message on, and each device keeps a
  history (500 messages on a computer, 300 on a phone). A device that was away catches up when it
  connects, in the same order everywhere. Delete for me, Delete for everyone (your own messages),
  Block a device, Clear All, an unread badge, and a notification while TwinDesk isn't in front. Off
  on a new install: turn it on on each device that takes part. TwinDesk Web keeps its own Drop. Tested with
  simulated devices; not yet between real ones.
- **Audio mixer** (Audio, Mac, Windows and Linux, Multi-device and one-to-one): From this computer, tick
  the computers that play its sound, and on each one the speakers, several at once, with a volume per
  speaker; To this computer, the same for each computer's sound here. Each computer shows Playing and
  the delay heard (ms). The receiver keeps the choice, so it stays when either side changes it. A phone
  keeps the Audio page as before. Untested between devices.
- **Keep speakers in sync** (Audio, off by default): every computer playing this computer's sound
  plays it 0.2 s late, so speakers of several computers in one room play together instead of
  echoing. This computer's own speakers aren't delayed.
- Android, iPhone and iPad, Overview › Computers: every computer of the mesh, connected or not, with a
  laptop's battery, read only. Biometric unlock shows **Unlock needs TwinDesk Pro on the computer
  (free)** when the connected computer can't be unlocked.
- **Pages, simpler** (Mac, Windows, Linux):
  - **Clipboard and Notifications**: a switch to share and one to receive at the top, each with an
    Edit list of devices in Multi-device (All devices by default), then what came in as a feed of
    bubbles. The settings button at the end of the top card opens the rest.
  - **Apps, Phone and Messages**: only the main switches and the content; the settings button at the
    end opens everything else.
  - **File Sharing** in Multi-device: **Receive files from** and **Show shared folders from** lists (All
    devices by default), and **Send to** for Send files.
  - **Sound**: the mixer in sections, this device's speakers first, then each computer with its
    sound sources; in one-to-one too, phones and TVs included.
  - The two-sided direction cards are gone: one section per feature, worded **this device** and
    **the other device** (in Multi-device, the device picked). Overview keeps its routes.
  - **Share screen** (Screens, Quality, Sound and control, Statistics), **Connection** (Nearby, Paired,
    Settings) and **Mouse** (Sharing, Screen, Look and feel, More) are grouped and scroll like General.
  - **Hotkey** moved from Keyboard to Mouse; switching the keyboard alone with it is one-to-one only.
  - TwinDesk Web's list has no Open button.
- Multi-device, phone share sheet: Send to TwinDesk asks which computer, the connected one first. The
  connected computer takes the files and passes them on to the one picked (Android; Mac, Windows, Linux
  pass them on). With no other computer in the mesh it sends straight away, as before.

- **Shared folders** (File Sharing › Shared folders, separate from TwinDesk Drive): up to 10 folders,
  each shared with the devices you choose (or All, which includes devices added later), changeable at
  any time. Stop sharing leaves the files in place. Folders another computer shares with this one
  appear under Shared with you, to Accept or Decline. Phones need no update: their folders appear in
  the phone's Files app. Folders shared only with phones don't load the sync engine. One-to-one and
  Multi-device, on the Mac, Windows and Linux. Tested here; not yet between devices.
- **File Sharing in four tabs**: Send & receive, TwinDesk Drive, Shared folders and Settings, one at a
  time, switched only with the tab bar (glass, the tab shown lit like the sidebar's selection). Shared
  folders are a list (folder, path, a chip per device, sync state, Edit); invitations have their own
  section, Shared with you, with Accept and Decline. Share a folder, Edit and the file manager's Share folder all open one
  centred pop-up: All devices or a tick per device (with its system, or Not connected), Save or Share,
  Stop sharing.
- **Share screen map** (Multi-device, Mac, Windows and Linux): this computer's screens on the left,
  every device on the right. Drag a screen onto a device (or select a screen, then the device) and its
  window opens there: a real screen is mirrored, TwinDesk Virtual Display extends (one device at a
  time). Each device shows what it gets, with Stop sharing here; devices not connected show Wake; the
  Sharing now bar lists every share, with Stop all. The device in use (Multi-device's selected one)
  comes first, marked In use. Fixed on the Mac: a per-device screen choice sent
  only the device, so it never applied. Each device now shows its own monitors as they're arranged
  (two, three, a portrait one, a phone as a phone); drop a screen on the monitor it should fill there.
  One screen can go to several devices, and two or more screens can share one monitor (side by side).
  **More than one screen of a computer to the same device**: each extra screen is a stream of its own
  (up to four screens a device), started only when a second screen goes to a device that already gets
  one and says it can take more; one screen per device works exactly as before, and an older device
  gets the second screen in place of the first. Untested between devices.
  **Mirror | Extend card**: the main screen is one wide card, Mirror on one half and TwinDesk Extend on the
  other; click a half to pick it, drag the card to give what's picked. Under it, which monitor Mirror shows
  or Extend's size. TwinDesk Extend can't be removed: it's made while a device is on it, and a device that
  asks for Extend from its own window gets it alone (the others keep theirs). Other monitors and added
  virtual displays follow as screens of their own; a device shown one of those has no Mirror | Extend
  switch (the Mac, Windows and Linux as the sharer). Share screen › Virtual displays lists TwinDesk Extend
  first, then the added ones, each with its size (Mac and Windows). Only connected devices are listed.
- **Notifications › Across devices** (Multi-device): a grid of who shows whose notifications. A cell on Some has **Configure**, which opens its apps in a pop-up. Each
  cell reads All, the number of apps, or Off; selecting one of this computer's cells opens a panel
  (All, Some, Off, and a switch per app). Any other cell can be changed from any device too (All or
  Off): the change goes to the two devices it belongs to, which take it only while their own top
  switches for that way are on (and never for the device they have selected). Apps are filtered on the receiving computer, so phones and
  older versions need no update. **Receive all notifications** (off by default) shows every device's
  notifications here and greys the grid out. Notifications left the Multi-device grid. Untested
  between devices.
- **Wording**: no middle dots in the interface; the Multi-device heading is just Multi-device.
- **ReZume asks which device** in Multi-device: turned on with none selected, the top of the ReZume
  tab lists the connected devices (a single device is selected automatically); a computer you select
  also selects this one.
  Cancel leaves ReZume off. The ReZume with picker on its page still changes it later.
- **Manage the mesh from the phone** (Android, Overview › Multi-device, on unless a computer turns it
  off): wake, lock, sleep, restart or shut down any computer of the mesh, unlock it (Full KVM),
  approve or remove devices and move them in the layout. Unlock, restart, shut down, approve and
  remove ask for the fingerprint first. Each computer can revoke a phone or switch it off in
  Multi-device › Phones. Untested on devices.
- **TwinDesk in Windows 11's first right-click menu** (not only under Show more options): Send to
  each paired device, and Share folder on a folder. Its own small signed package for this PC's
  architecture (x64 or ARM64), registered for you when TwinDesk starts and removed by the
  uninstaller; Windows 10, the Store build and the portable build keep the classic menu. Needs the
  helper built with Visual Studio's C++ tools. Untested on a PC (built by CI only).
- **Share folder from the file manager**: Explorer (classic and Windows 11 menus), Finder (Quick
  Actions › Share folder (TwinDesk)) and Nautilus, Caja, Nemo, Dolphin and Thunar on Linux. A
  Share "<folder>" window asks which devices (or All); one-to-one confirms the other computer. Finder's Quick Action checked on a Mac with Automator; the
  menus on Windows and Linux untested on a desktop.
- **TwinDesk iPhone › Refresh all**, on the computer's Installed apps and in the iOS app's App refresh:
  every sideloaded app on the device in one run, as AltStore does it. One sign-in, every app's new
  provisioning profiles asked of Apple at once (four at a time) and installed together; only an app
  that has to be signed again is (its certificate or Apple ID changed), TwinDesk last. What Apple's
  limits don't allow yet is skipped with the reason: no app ID left this week (and the day Apple frees
  one), a free Apple ID's 3 apps at a time, or no stored IPA. Progress per app on both sides.
  Automatic refresh uses it too when two or more apps are due at once. Untested on a device.
- **Multi-device, every feature per device** (#313, #256, #344 by [@icariantk](https://github.com/icariantk)): sound both ways with each
  device at once, the microphone and camera, clipboard, notifications and files by each pair's own
  choices, Wake, the Terminal's keys, Apps, Send to (an entry per computer), network folders and
  Chats from every phone, no longer only the selected device's. **Monitor 2 per device**: two
  computers' screens in two windows at once, and only the computer that asked opens it by itself.
  **Multi-device › Who shares what**: one grid of every device and feature across the mesh.
- **Lock together** (General, one-to-one and Multi-device, off): one computer locks, the others do
  too (#322, #344 by [@icariantk](https://github.com/icariantk)).
- **Cursor › Scrolling speed** (Mac): another computer's wheel here from 0.25× to 4× (#315, #344).
- **Phone › Mouse hover** can be switched off (#330); **Shift-click, Ctrl/⌘+A and All** select in
  the phone's Files and Photos (#319); a laptop's **touchscreen in a phone window** is multi-touch
  (#316); a **gamepad plugged into the phone** works on the Remote page (#324); all from #344 by [@icariantk](https://github.com/icariantk).
- **Bluetooth to Wi-Fi without discovery** (#287): a phone that came through Bluetooth on a network
  that drops broadcasts dials the computer's own LAN addresses from the session (#344 by [@icariantk](https://github.com/icariantk)),
  link-local ones too on a network with no DHCP server (#294 by [@alexfoxtm](https://github.com/alexfoxtm)).
- **Displays & desktops** (Android viewer of a Mac): a sheet with this Mac's displays and its
  desktops, a still of each (macOS 14 and Screen Recording; only while the sheet is open, and never
  while the Mac is locked), previous/next desktop on the bar, and a tap switches the desktop on the
  screen being shown. In Multi-device each phone sees the display it is shown (#264 by [@alexfoxtm](https://github.com/alexfoxtm)).
- **Pinch to zoom sharpens** a Mac's, Windows' or Linux's shared screen on Android: the computer
  sends the zoomed part at a higher resolution (#286 by [@alexfoxtm](https://github.com/alexfoxtm)).
- **Touchpad feedback** on Android: a ring shows where the pointer goes on a desktop share, only
  while the computer takes input (#288 by [@alexfoxtm](https://github.com/alexfoxtm)).
- **Connection troubleshooter** (Overview, every computer and Android, folded until opened): the
  link's transport, round trip and the stream's resolution, frame rate and bitrate, read from what
  the session already measures; it starts no checks (#289 by [@alexfoxtm](https://github.com/alexfoxtm)).
- **NixOS:** the flake builds today's Linux app (TwinDesk Web, the fast input lane, the iPhone
  signer, runtime tools), and Full KVM is set in the configuration (`programs.twindesk.fullKvm`);
  the app's Full KVM tab shows it and changes nothing (#281 by
  [@ShivanshuKantPrasad](https://github.com/ShivanshuKantPrasad); the flake wasn't evaluated here).
- **Themed icon** (Android 13 and later): with themed icons on, TwinDesk's icon takes the system's
  colours (#345).
- **Don't ask again** on the phone's Turn on wireless debugging prompt, for a device that can't keep
  it on; Overview still sets it up (#345).
- **Phone screen off while using apps** (Mac, Phone page, off): the phone's own panel stays dark
  while its app windows are open, and a minimized app window stops painting (#284 by [@alexfoxtm](https://github.com/alexfoxtm)).

- **Debug** (a new tab in Multi-device, on Windows, Linux and the Mac; off until a device lets another
  in): from any computer, every device of the mesh, connected directly or through another one. Its
  live status (each link: how long since anything was heard, its round trip, queued bytes, quiet
  links, the input lane; the cursor's mode, Full KVM, the last wake), a verbose log for a while, any
  of its logs (whole, the end, a search; the Full KVM service's too, which only it may read), a
  screenshot, fixed diagnostics (network, adapter power saving, sleep and wake events, reaching
  another device, sockets, firewall), any command while *Allow any command* is on (an hour), and a
  restart. Each device chooses who may debug it; a relayed request counts only if the device that
  passed it on is let in too. Big answers go in pieces that wait for the link, so the link's pings
  keep going. For a code agent on the same computer, **tools/twindesk-mcp** (an MCP server) has the
  same tools through General › Local API, now in Multi-device too ([docs](docs/debug.md)).
- Mac setup and General guide you to TwinDesk Fork’s privacy switches and show live grant status
  when available. Android setup and General explain microphone access and open the right Settings
  page when Android can no longer prompt for a needed grant.
- **Keep phone screen off while using apps** (Mac, Mirroring, off by default): the
  Android screen stays dark while Mac app windows are open. Opening an app from sleep may
  briefly light the phone or require an unlock (#247, #284).
- **Scroll speed here** (Mac, one-to-one and Multi-device): how fast a scroll from the
  other device moves on this Mac, from 1× to 4× (#315).
- **Internet over USB** (Connection page, Android, off until switched on): the phone on the cable
  uses this computer's internet, through a VPN on the phone and USB debugging, with nothing else to
  install. It comes back by itself when the phone is plugged in again; Stop in the phone's
  notification switches it off. IPv4 only; DNS goes to this computer's own DNS server (#277).
- **Multi-device uses the helper's fast input lane for every device**, as one-to-one already did:
  the pointer and keys to each computer go from the native helper, not through the app (#273, from
  #274 by [@hughesyadaddy](https://github.com/hughesyadaddy)). An older helper keeps the old lane.
- **Clipboard › While away** (on every computer, Multi-device and Android; on by default): copies
  made while the other device is away wait (in memory, up to 50) and go to its Recent when it's back,
  not onto its clipboard. **Put the latest on the clipboard** (off) puts the newest one there.
- **Calls from WhatsApp, Instagram and other apps** on the computer: their incoming call shows in the
  call window as Incoming WhatsApp call, with Answer, Decline and End.
- **Phones come back by themselves to Windows and Linux** (#266): a paired Android that dropped for
  longer than half a minute reconnects without Take over or Tap to connect, as with a Mac (never
  taking the session from another device). Overview shows Reconnecting… with Disconnect (#217 by
  [@alexfoxtm](https://github.com/alexfoxtm)).
- **Keep the display awake** on Windows and Linux (General, on like the Mac's): while another
  computer is connected the display stays on and the computer doesn't sleep (#240). Now Off, While
  connected or Always, on every computer (#372 by [@icariantk](https://github.com/icariantk)).
- **Real gamepad as a PlayStation controller** (Remote, Windows and Linux): Controller › PlayStation
  (DualShock 4) for games that take only one (#266).
- **Notifications › Pop-ups › None:** the other device's notifications go in Recent only (#266).
- **Photos and Phone Files:** an Into {folder}… button shows where Save puts things and changes it (#266).
- **Pointer over the lock screen** (Android, Pointer): says why the pointer can't show there and
  turns on the Accessibility service that lets it (#261).
- **Sound › Only on the computer** (Android, on by default): without wireless debugging, the phone's
  speaker goes quiet while its sound plays on the computer, and its volume comes back after.
- **A laptop's battery** on the other computer's page.
- **Waiting to send:** files sent while the other device isn't connected wait for it and go when it
  connects. Files › Keep files to send sets how long (1 hour, 1 day, 1 week, or off). On every
  computer and on Android, phone ↔ computer and computer ↔ computer.
- **Pause and Resume** a Send files batch: the files that hadn't arrived wait under Waiting to send.
  If the connection drops in the middle, the rest goes again by itself when it's back, into the same
  folders.
- **Phone window side rail** (Mac and Linux; Windows' side panel gets the same): Screenshot (copied,
  and saved in Pictures › TwinDesk), Record (the picture and the phone's sound, as MP4 in Movies ›
  TwinDesk; WebM where MP4 can't be made), the volume keys, Rotate, Power and Phone screen off. Its
  button in the title bar shows or hides it; on Windows it switches the side panel.
- **Banking apps** (Android): when a banking app opens, TwinDesk switches off debugging, Developer
  options and its Accessibility service and closes; opening TwinDesk turns them back on. More banks
  are recognized (France, Italy, Brazil, Turkey, Russia, China, the Nordics, Benelux), and the
  notice says to reopen a bank's app that already warned (#279).
- **Linked with Android** (General): link a computer through Android's own companion device
  chooser, and Android keeps TwinDesk running and connected in the background, with no battery
  optimization prompt. **Start TwinDesk when it's near** (off unless switched on, Android 12+):
  Android watches for the computer over Bluetooth and TwinDesk starts and connects when it shows up.
- **Open, Email and Call** in Clipboard › Recent: a copied link, email address or phone number gets
  a button that opens it in the computer's own app (on every computer, and the phone's page in
  Multi-device).
- **Put received files on the clipboard** (Files, off unless switched on): files sent to this
  computer are ready to paste with ⌘V or Ctrl+V.
- **Take a photo with the phone** (Camera, with an Android phone): the phone's camera opens, and
  the photo comes to the computer already copied, ready to paste into a document or a chat.
- **Voice note** (Android, a notification button to choose in General › Notification buttons):
  records on the phone, and Send puts it on the computer (it waits if the computer isn't
  connected). A copy stays in Recordings › TwinDesk.
- **Local API** (General, off unless switched on; Mac, Windows, Linux): your own scripts on this
  computer can send files and set the clipboard, with a key that changes each start; nothing from
  a browser ([docs/local-api.md](docs/local-api.md)).
- **Live Updates on Android 16:** a file transfer's progress shows on the lock screen and as a chip
  in the status bar, with Pause and Cancel.
- **Deck › OBS Studio:** record, pause, stream, switch scenes, mute a source, save a replay and
  turn on the virtual camera, with the tile showing what OBS is doing. Uses OBS's own WebSocket
  server on the computer.
- **Auto-rotate** on the phone window's side rail and Windows' side panel: an app window turns with
  its app (a video in full screen), the phone's screen with the phone; switch it off to keep the
  window's shape. On Android, the computer's screen and another phone's screen get a side rail too
  (a tab at the right edge): Auto-rotate and Screenshot.
- **iPhone and iPad:** the computer's screen gets Auto-rotate and Screenshot (into Photos) in its bar.

- **Cursor portals** (Mac, Windows and Linux): a stretch of one display's edge leads to a chosen stretch of the other
  computer's screen, and the pointer comes back through it (#177 by [@pengusto](https://github.com/pengusto)).
  Now at the bottom of Mouse with its own switch (off by default), drawn instead of typed: click an
  edge on each side's displays and drag the handles; a preview shows the portal opening as the
  pointer comes close and goes through. While portals are on, Hold key to switch steps aside (each
  portal has its own key). Multi-device too, a portal per computer; never towards a phone. On Windows
  and Linux (X11 and Wayland) the helpers place the pointer on the portal and keep the way back to that
  stretch (portal version 3), in one-to-one and Multi-device, with Win/Super, Ctrl, Alt and Shift as
  keys. Untested on real displays.
- **Share screen › Capture** (Windows): Original (Chromium, the default), Automatic, Desktop
  Duplication or Windows Graphics Capture; the pointer is shared at its real size, an enlarged
  accessibility pointer too (#235 by MOVE).
- **Several networks** (Windows): with a cable and Wi-Fi (or a VPN) on both computers, Found nearby
  lists each network, and a paired computer has a Network menu: Automatic or one of them (#236 by MOVE).
- **Mac with no display** (lid closed, monitor unplugged): screen sharing goes on through a TwinDesk
  virtual display until a real one is back (#219 by [@alexfoxtm](https://github.com/alexfoxtm), #184).
- **German and Spanish** on every app: the computers, Android, iPhone and iPad, and TwinDesk Web,
  each picked by the system language until one is chosen in General (German #368 by
  [@pengusto](https://github.com/pengusto); Spanish asked for in #354 by [@xTony7](https://github.com/xTony7)).
- **An Android phone's screen from any computer of the mesh**: the computer the phone is connected
  to serves its screen to the others (touches, keys, Back and screen power go through), and answers
  Debug for the phone with its own log, status, files and a screenshot (#363 by [@icariantk](https://github.com/icariantk)).
- **Mac:** the Clipboard page notes that Handoff shares the clipboard too, and where to turn it off
  if switching or pasting stalls right after a copy (#366 by [@pengusto](https://github.com/pengusto)).

### Fixes

- **Camera, redesigned** (Multi-device): Receive a camera from, at the top of Camera, lists the devices
  sharing theirs (the sidebar's device first, Android phones too) and the one picked shows here,
  whatever the sidebar selects. This computer's camera goes to several computers at once, picked under
  Share this camera with other computers, each listed while viewing it with its own Stop, and one camera
  can show here at the same time. Phones only send a camera; none is offered a computer's.
- **Controller, redesigned**: Receive a controller comes first, with the controller to receive; Share my
  controller with other computers is a switch with a computer picker (several in Multi-device), and the
  controller to share is picked only when more than one is found. The tab's switch turns both off. The
  Controller tab is hidden when a phone is picked in the sidebar in Multi-device.
- **Biometric unlock** asks the phone or computer only when its Unlock is pressed, not as soon as the
  computer locks (Ask the phone when the lock screen opens is now off by default, turned off once on
  every computer). Add a computer and Add a phone list the device by its name instead of its id in
  one-to-one on Windows and Linux.
- **Android:** Screenshot and Auto-rotate are in the computer screen's bar beside Mirror, Extend and
  Stop; the separate handle that covered the bar's own is gone.
- **Lighter**: pages are built the first time they're opened instead of all at start (the Mac's window
  starts with about 900 page elements instead of 6,400), OBS and the iPhone cable code load only when
  used, and Drop and Debug can be turned off in Modules. The window's decorative animations stop after
  a few runs: with the window open and idle, CPU went from about 30% to 2% (Mac, Multi-device). Idle
  with the window open, both editions now use less CPU than 3.2.1 and the main process starts at
  71 MB instead of 117 MB.
- **Monitor map:** a phone or tablet shows at its real size and the way it's turned (#375).
- **Grouped pages:** a card titled like its group no longer shows the heading twice (Connection › Paired).
- **Dialogs** (folder sharing, device picker) are centred.

- **Windows:** a click or drag on TwinDesk's own window from another computer no longer freezes the
  session (#312, #334 by [@vullnetlimani](https://github.com/vullnetlimani), #344); back from a UAC
  prompt, the local mouse isn't needed to reconnect (#210, #344).
- **Full KVM:** no native input lane before the service is up, so on Linux the pointer comes back
  (#311, #338 by [@VISHVAJITH-REDDY](https://github.com/VISHVAJITH-REDDY), #344).
- **Multi-device:** a phone clicked to connect is selected once it's up (#317, #341 by [@VISHVAJITH-REDDY](https://github.com/VISHVAJITH-REDDY));
  the Android clipboard reaches the Mac without its page open (#257); several phones show the right
  screen (#263); every device uses the native input lane (#273); all from #344.
- **Messenger:** Enter sends (#331, #342 by [@VISHVAJITH-REDDY](https://github.com/VISHVAJITH-REDDY)).
- **Mac:** going to sleep ends the session cleanly and waking invites the guests back (#301 by [@alexfoxtm](https://github.com/alexfoxtm));
  a clipboard read still in flight is dropped when a newer copy arrives, and While away copies stay
  with their pair (#280 by [@alexfoxtm](https://github.com/alexfoxtm)); no freeze at the first session after an update; Quit isn't undone
  by opening TwinDesk during it (#307 by [@alexfoxtm](https://github.com/alexfoxtm)); the release DMG is notarized and stapled when the
  credentials are set (#75, #343 by [@VISHVAJITH-REDDY](https://github.com/VISHVAJITH-REDDY)).
- **Linux:** on COSMIC the Full KVM pointer reaches every monitor (#244); Identify's labels no longer
  overlap on KDE Wayland (#182); both from #344.
- **Terminal:** the keys TwinDesk installs can't forward ports (#318 by
  [@OAK06](https://github.com/OAK06)).
- **AirPlay:** no second advertiser when port 7000 is taken (#299 by [@alexfoxtm](https://github.com/alexfoxtm)).
- **Logs:** why a session socket closed, on every computer (#327, #337, #340 by [@VISHVAJITH-REDDY](https://github.com/VISHVAJITH-REDDY)).
- **Android app windows on Mac:** apps can open while the phone is asleep. Minimized app
  windows pause painting unless recording, and refresh when restored (#247, #284).
  Cancelled app launches release their capture, and a stopped window no longer asks to turn
  off the phone screen.
- **Multi-device on Mac:** plugging in a phone restores its screen before moving control
  from Wi-Fi to USB. The desktop list refreshes when the active Space or displays change,
  or when the Mac helper restarts.
- **Windows:** a finger dragged on the phone's mirrored screen stays on the picture,
  instead of the window panning away (#316).
- **Multi-device:** choosing another computer keeps that computer's sound and
  screen-sharing settings, instead of dropping them (#313).
- **Phone pointer** (Android and Mac): the arrow on the phone no longer freezes when its
  overlay stalls, and crossing the edge to or from the phone still delivers the move.
- **Typing into a phone** from a French (AZERTY) or other non-US keyboard: letters, AltGr's @ and
  €, accents and Ctrl+A land as typed, and the numpad works (#260).
- **Several Android phones** (Windows, Linux, Mac): a second phone no longer shows the first one's
  screen or takes its input (#263, #269 by [@alexfoxtm](https://github.com/alexfoxtm)).
- **Phone app windows on Xiaomi, Redmi and POCO** (HyperOS): the app fills its window (#265).
- **Multi-device on Linux and Windows:** Mount works (#259). Two computers that list each other keep
  one link, so control no longer flaps (#272, #275 by [@hughesyadaddy](https://github.com/hughesyadaddy)).
- **Fedora (firewalld):** Fix firewall opens the ports in every active zone (#267, #268 by
  [@DistroAgnostic](https://github.com/DistroAgnostic)).
- **Windows:** the pointer stuck over a window run as administrator now comes home with a note
  about it (#278); a copy arriving from the other device shows once in Win+V, not twice.
- **Mac:** Photos and Files saves from a phone are taken with Accept files off (#270 by
  [@alexfoxtm](https://github.com/alexfoxtm)).
- **Android:** the bottom bar's labels (Shortcuts and the rest) are readable (#266, #271 by
  [@alexfoxtm](https://github.com/alexfoxtm)).
- **Copy code** no longer takes a card's last digits, a price, an account, order or tracking number,
  a date, a phone number or a zip, promo or error code for a one-time code.
- **Phone app windows:** a video in full screen came in landscape into a portrait window, small
  between bars (#258); an app opened on an asleep phone waited for a picture that never came (#247,
  #239), and its window has Phone screen off too.
- **Mac:** Ctrl+Space and Ctrl+Option+Space reach apps on a controlled Mac unless they are its
  input-source shortcut with two or more sources (#241, #243 by [@hughesyadaddy](https://github.com/hughesyadaddy)).
- **Multi-device:** moving the pointer to another computer no longer stops the sound playing to a
  third one, and one computer without cursor sharing no longer blocks the rest (#245, #220, #246 by
  [@icariantk](https://github.com/icariantk)). Move windows sends a window to the computer the pointer went to, also back to the
  one driving this one (#250, #251); Monitor 2 follows a computer that starts sharing (#256).
- **Move windows:** a window brought back returns where it was (Windows Multi-device and Linux,
  #252); the Apps page says when the other computer's Move windows is off (#253), and that Wayland
  can't move windows (#249).
- **Extend to a Linux or Windows viewer** is the viewer's size and shape, portrait too, instead of
  1920 × 1080 (#254), and Monitor 2 takes the shape of what it shows (#255).
- **Linux:** the phone's Media page shows what plays without playerctl (MPRIS over D-Bus, #242); on
  COSMIC the pointer from another computer reaches every monitor (#244); Bluetooth that BlueZ
  refused once is tried again instead of staying off until a restart.
- **Android clipboard:** on a phone whose copies didn't reach the computer in the background
  (Android 17), they do now (#257). A Pixel on the USB cable is no longer asked again and again to
  turn on wireless debugging (#239).
- **Phone windows** no longer wait for the picture for good when the computer's video decoder fails
  on the phone's stream: they switch to software decoding (#233).
- **Several phones on adb:** one phone's address no longer matches another's that starts the same
  (192.168.8.17 and 192.168.8.175), so screens, apps and the camera come from the right phone (#239).
- **Photos › Save and Files › Save** from a phone (Windows, Linux): the files are taken even with
  Take files from {name} off, since they were asked for; they stayed at 0% (#239).
- **Photos › Save and Files › Save** from a phone (Mac): the files are taken even with Accept files
  off, since this computer asked for them on that connection; they stayed at 0% (#239).
- **The log** can't fill the disk: a line repeated in a loop is written once and counted, and a
  packaged Linux app started from the menu no longer copies everything to the desktop's own log (#239).
- **Linux on Wayland** (Hyprland, niri): the log says why a push against the screen's edge didn't cross (#237).
- **Windows:** a key held while the pointer comes home no longer stays down (#248); the pointer
  coming home always gets its cursors back (#238).
- **Android 15 and later:** one-time codes reach Copy code (the phone setup over wireless debugging
  lets TwinDesk read the codes Android hides).
- **Passwords copied on an Android phone** (marked sensitive by the password manager) stay on the
  phone, as the computers' already did.
- **Idle sessions use less:** a computer no longer reads its volume, Bluetooth and Do not disturb
  every minute for the whole session (two PowerShell runs a minute on Windows), only while the
  other computer shows them; and no `adb` process every 2 seconds while a phone is linked.
- A phone on wireless debugging found by name (`adb-…(2)._adb-tls-connect`) kept its state, and
  Mount no longer took it for a phone on the USB cable.

### Fixed
- Sound sent both ways no longer loops. Windows and Linux captured
  everything their speakers played, TwinDesk's own playback of the other computer included, and sent
  it back. Windows now captures with process loopback, leaving TwinDesk out (Windows 10 build 20348
  and later, so Windows 11 in practice; older Windows keep the old capture). Linux plays the other
  apps through a TwinDesk capture output that is passed on to the speakers, and TwinDesk's own sound
  goes straight to the speakers. Mute while sending now works on Linux too. The Linux part was tested
  on Ubuntu 24.04 (PipeWire); the Windows part is compiled by CI and untested on a PC.

- **Drive** no longer sends its whole index to every computer each time a connection comes back.
  A computer whose network card kept dropping every few seconds sent 2.5 MB (10,000 files) to each
  device on every reconnect, tens of MB a minute. Now a returning computer gets only what changed
  since it last had everything (usually nothing), the index goes in parts a little apart, and a
  computer that came back 3 times within a minute waits until its link stays up before Drive syncs.
  An older TwinDesk on the other side still gets the whole index, as before. A merge that changed
  nothing no longer writes the whole index file again (2.7 MB for 10,000 files) (#352, #353 by
  [@icariantk](https://github.com/icariantk)).
- The TwinDesk window no longer keeps repainting while it's open behind other windows, about 5% CPU
  each for it and the GPU process. A connected device's breathing dot (and the other endless
  animations) now wait while another window is in front and go on when you come back; the Debug page
  draws its device list again only when something on it changed, not on every update (more than 100
  changes a second); and a hint or note set to the text it already shows is left alone (#353 by
  [@icariantk](https://github.com/icariantk)).
- **Windows:** installing the display driver (Extend) or the gamepad driver no longer fails on a
  network that reaches GitHub only through a proxy: TwinDesk downloads it itself, through Windows'
  proxy settings, before the administrator prompt, and the prompt checks the file as before. When the
  download fails, the message says why in English instead of question marks on Chinese Windows (#348).
- **Linux:** files sent from a phone open one file manager window, not one per file; on Linux Mint
  (Nemo) and MATE (Caja) the window selects the first file (#346).
- **Linux on Wayland:** with a fast-polling mouse (4-8 kHz), the pointer no longer crosses to the
  other device before it reaches the screen's edge, the slower the earlier: TwinDesk now follows the
  pointer to a fraction of a pixel, as the desktop does. On niri, the `mouse` block's acceleration is
  used for the mouse (it was the touchpad's) (#349). Untested on niri itself.
- **Linux on X11:** the crossing animation Windows has: a glow along the edge and a ring at the
  pointer where it leaves or arrives, one-to-one and Multi-device, only with a compositor and the
  desktop's animations on. Wayland stays without it (no app may place a window there) (#345).
  Its drawing was checked in the Ubuntu VM; on-screen transparency wasn't (the VM's capture can't show it).
- Phone app windows open and resize to a phone-like size (a multiple of 16, no shape past 22:9):
  some apps, a phone maker's Camera among them, stopped on odd sizes.
- **Shared folders between computers** (found testing a Mac and Linux in Multi-device): a folder offered
  to a computer with Drive off and no shared folder of its own now shows there to Accept (its engine
  loads on the first offer), and on Windows and Linux the Shared folders buttons (Share, Accept,
  Remove, devices) did nothing at all; checked live, files and deletes going both ways.
- **ReZume between two computers:** the second to turn ReZume on now hears that the first is on (its
  "on" was said while ReZume wasn't loaded there yet), so offers flow at once instead of only after
  the first is switched off and on again.
- The HUD's page failing to load (its files replaced by a package upgrade under the running app) is
  logged instead of a crash report; the phone link no longer warns of a listener leak (#356's log).
- **Mac:** a copy from another Apple device (Universal Clipboard) no longer blocks switching for
  seconds: the helper reads it off TwinDesk's main thread, up to 3 s, so the other computer's switch
  is still answered; a Mac that only receives no longer fetches it to compare. One-to-one and
  Multi-device (#364, #365 and #367 by [@pengusto](https://github.com/pengusto)).
- **Mac:** injected arrows, navigation keys, F1–F20 and the keypad carry the Fn and numeric-pad
  flags a Mac keyboard gives them, so shortcuts such as Rectangle's ⌃⌥↑ work on the driven Mac (#369,
  #370 by [@pengusto](https://github.com/pengusto)).
- **Linux and Windows:** a focused phone window keeps only the side of the screen it touches from
  crossing, as in Multi-device, instead of every edge; on native Wayland, where a window can't tell
  where it is, it never holds the edge (#356).
- Android's settings search index is up to date again (#371 by [@pengusto](https://github.com/pengusto)).
- **Dock icons of phone and PC apps on the Mac** no longer fill Launchpad and Spotlight. An icon shown only
  while the app has windows (ReZume, phone apps, PC apps) is built in Application Support, out of their
  sight, and deleted when it goes unless you kept it in the Dock. Add to Dock still puts the app in
  ~/Applications/MacShare Apps. The ones older versions left there are removed at start (#389).
- **Pairing code** (Connection › Wireless debugging): the code field stays while wireless debugging is off
  or still being looked for, instead of showing for an instant and going away (#387).
- **KVM after a network hiccup**: a computer that stops hearing the one driving it tells it, so the
  pointer comes home instead of staying on a computer that let go, on every platform, one-to-one and
  Multi-device. Windows Full KVM: TwinDesk is back 2 s after signing in instead of waiting for Windows'
  startup apps, Keep the display awake › Always covers the login screen, and at the login screen each
  device goes by its own permission to drive this computer (#388 by [@icariantk](https://github.com/icariantk)).
- **Linux on ARM**: the .deb builds with the system's fpm, and the package carries only its own
  architecture's iPhone helper (#385 by [@Spifey](https://github.com/Spifey)).

### Thanks

- [@icariantk](https://github.com/icariantk) for iPhone over USB (#357), tested on a four-computer mesh.
- [@rayjaywolf](https://github.com/rayjaywolf) for the Mission Control key (#358).
- [@harafuhub](https://github.com/harafuhub) for the phone's internet (#361) and the Deck look (#362) ideas.
- [@neslokayaa](https://github.com/neslokayaa) for Enter and the on-screen keyboard (#359).
- [@Ksanbah](https://github.com/Ksanbah) and [@iMohamedSamir](https://github.com/iMohamedSamir) for the reports and logs in #356.
- [@pengusto](https://github.com/pengusto) for German (#368), the Universal Clipboard fixes (#365, #366, #367), the Mac key flags (#370) and the search index (#371).
- [@icariantk](https://github.com/icariantk) for an Android phone's screen and log from any computer of the mesh (#363).
- [@xTony7](https://github.com/xTony7) for asking for Spanish (#354).
- [@alexfoxtm](https://github.com/alexfoxtm) for File Shelf, task alerts, battery alerts, lock on disconnect, Activity and Scan document (#377 to #382), and the Google Messages idea (#383).
- [@icariantk](https://github.com/icariantk) for Keep the display awake's three modes (#372).
- [@harafuhub](https://github.com/harafuhub) for the phone's size on the map (#375) and the whole edge (#376).
- [@Spifey](https://github.com/Spifey) for Linux on ARM, built and tested on a Raspberry Pi 5 (#384).
- [@looking-16138](https://github.com/looking-16138) for staying while an app is fullscreen (#373).
- [@nxbeeeel](https://github.com/nxbeeeel) for the Dock bundles report (#389).
- [@xeshan88](https://github.com/xeshan88) for the pairing code report (#387).
- [@icariantk](https://github.com/icariantk) for KVM after a network hiccup and Full KVM at sign-in (#388), tested on a four-computer mesh.
- [@Spifey](https://github.com/Spifey) for the ARM packaging work (#385).

## 3.2.1 

Ideas from [@rahulpatel902](https://github.com/rahulpatel902)'s list of suggestions (#231), in
TwinDesk's own look.

### New

- **TwinDesk pop-ups** (Notifications › Showing here › Pop-ups): a phone's notifications in
  TwinDesk's own small window, if you pick it. Reply is typed right in it, the app's own buttons
  (Mark as read, Mute…) are there, a picture shows when the notification has one, a one-time code
  has Copy, and a download or a timer fills its bar in place instead of a new notification each time.
  The system's notifications stay the default everywhere, as the lightest: with them the phone
  sends no pictures or progress.
- **Buttons on Linux's own notifications:** the phone app's buttons and a one-time code's Copy, as
  on a Mac (through notify-send 0.7.9 or later; without it, the plain notification as before).
- **Each app its own way:** Show, No pop-ups (only in Recent) or Hide for each phone app.
- **Pause pop-ups on a schedule:** from one time to another, overnight too. Notifications still go
  in Recent and Messages.
- **Copy codes by themselves:** a one-time code goes on the clipboard when it arrives, never to the
  other devices or the clipboard history, and off the clipboard after 2 minutes.
- **Messages:** contact and chat pictures with the app's badge, a search box over the chats and the
  texts, Delete for a chat or a text thread (here only), and Apps… to choose which chat apps show.
  Progress notifications ("Sending video…", "Deleting…") no longer turn into chats.
- **Photos:** the phone's albums in a sidebar, with their covers and counts. Open, and on Windows
  Open with…, for the photo in the viewer.
- **The media card** stays compact: its chevron slides open back and forward 10 s, the phone's
  volume and where the sound plays. Its colour can follow the artwork (General).
- **Calls pause the music** (Calls › Sound, off by default): a call ringing or under way pauses what
  plays on this computer, and the end of the call plays it again, only if it was the call that
  paused it.
- **Camera:** Mirror (here, in its window and in the virtual camera), Quality from 720p to 4K, the
  light, zoom in and out, and Snapshot for the picture as it shows.
- **Keep on top:** a pin in the toolbar of the phone's screen, the phone's camera and a computer's
  shared screen keeps that window over the others.
- **Skip adbd** (Mirroring, off unless you switch it on): over Wi-Fi the phone's screen, sound and input go straight to
  this computer, encrypted, instead of through wireless debugging's adbd and adb server. Its
  biggest gain is while adb is busy: with a big file going to the phone, a tap showed up in about
  90 ms instead of 210 ms (400 ms at the slow end). If the phone can't be reached directly, it goes
  through wireless debugging as before. Over USB nothing changes.
- **Low latency** (Mirroring, off): asks the phone's video encoder to send each frame as soon as
  it's ready. Some phones ignore it.

### Fixes

- Multi-device on a Mac: the Camera page's picture showed a broken image (the page didn't allow
  it to load).

### Thanks

- [@rahulpatel902](https://github.com/rahulpatel902) for the suggestions in #231.

## [3.2.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v3.2.0) (2026-11-14)

The first release since 3.0.0: what was going to be 3.1.1, and everything under 3.1.0 below, which
was never released on its own.

### New

- **Hold a key to cross** (#230): pick Command (Win, Super), Control, Alt or Shift on the Mouse page,
  and the pointer leaves this computer at its edge only while it's held. One-to-one, the way back
  needs it too when the other computer has 3.2. In Multi-device it's for this computer's own mouse
  or trackpad at its edges. Mac, Windows and Linux (X11 and Wayland). Thanks
  [@pengusto](https://github.com/pengusto).
- **Emergency return** (#178): a shortcut (Control+Alt+Command+Esc by default, Win or Super for
  Command, or your own, in Mouse) that stops sharing at once: the helper lets go first, then the
  mouse and keyboard come home and sharing turns off. Nothing the other computer sends gets in until
  then. Mac, Windows and Linux, one-to-one and Multi-device. Thanks
  [@pengusto](https://github.com/pengusto).
- **The tour in Multi-device:** someone new to TwinDesk gets the same tour in Multi-device as in
  one-to-one (how to install TwinDesk on the other device, pair it, and what each page does), with a
  last stop on the Multi-device page. After an update, What's new shows there too. Both are in
  General › Tutorial.
- **Every edition on one release:** the installers, TwinDesk Portable and the Full KVM builds
  (Windows and Linux) are all on the 3.2.0 release. The updater takes your own edition's file: Full
  KVM updates to Full KVM, Portable to Portable, and the normal app never to either.
- **What's new for 3.2:** the list after updating covers everything since 3.0, including TwinDesk
  Drive, the monitor map and the touchpad gestures.
- **TwinDesk Drive** (File Sharing): one folder kept the same on your computers, with no cloud.
  Each keeps its own copy and works offline; they swap what changed when they connect. A file
  changed on two at once keeps both, one as "(conflict from …)", and deleted files go to the Trash
  or Recycle Bin. Off until you turn it on, and nothing of it runs until then
  ([how it works](docs/drive.md)). Mac, Windows and Linux, one-to-one and Multi-device: in
  Multi-device every connected computer syncs, and a change passes on to the ones it didn't reach.
- **Multi-device catches up with one-to-one:** ReZume with any one device of the mesh, picked on the
  ReZume page and the same on both (picking a computer picks this one there; the one either was
  with before lets go). Mouse and keyboard over Bluetooth between Macs and Windows PCs. Pages that are
  switched off in General › Modules aren't loaded, and their tray menus go. The Connection page has the
  full wireless debugging card, and Windows and Linux open in the right Style.
- **The monitor map in Multi-device** (#225): every device's monitors in one picture, arranged by
  dragging. The pointer crosses only where monitors touch, keeps its place along the edge, and goes
  through an offline device to the next one. Phones hang off a computer's edge, and red shows where
  an offline computer stops the pointer.
- **Linux touchpad driving another device** (#222): tap to click with one, two or three fingers,
  two-finger scrolling and pinch, read from the desktop's own settings (GNOME, KDE, Hyprland, Sway,
  niri). A pinch reaches an Android phone as two fingers.
- **Pick which Mac display an Android phone mirrors** (#221), from the Screen page or the viewer's
  toolbar. One-to-one only; if that monitor goes, another one is shown.
- **A custom size for Extend** (Windows, #226): any width and height from 320 to 7680, and a
  Resolution that follows it, so the other side gets exactly the extra screen.
- **Overview cards end level** (#224): cards side by side are as tall as each other.
- **The Full KVM page in every build** (Windows, Linux): with its own icon and an animation of it at
  work. The normal build shows what it does and says it's only in the Full KVM builds; none of Full
  KVM's service or helpers are in it. Full KVM is also a module now (General › Modules).
- **TwinDesk Portable** (Windows): one .exe that runs without installing. Run normally it does
  everything that needs no administrator (PORTABLE · LIMITED beside the name); run as administrator,
  also the firewall, folder sharing, Wake on LAN and SSH keys of administrators (PORTABLE · FULL).
  Drivers, OpenSSH Server, the calls' sound and Full KVM need the installed TwinDesk. General ›
  Portable says which is which.

### Fixes

- **Arrange looks like Search:** the sidebar's Arrange popup has the same deeper dim and solid panel
  as Search instead of a blur over the window, in one-to-one and Multi-device.
- **Full KVM at the login screen** (Windows): after signing out, a computer connected but the pointer
  didn't move. The service never told the machine node its helper was ready.
- **Full KVM at the login screen after pairing again** (Windows): a computer paired again (or a
  device forgotten, or the map changed) while signed in couldn't connect after signing out: the login
  screen still had the pairings from when System-wide was turned on, and one the other side refused
  was forgotten there for good. The service now takes them again from your TwinDesk at each sign-out,
  and the login screen never forgets a pairing itself.
- **Coming back to a PC with two monitors** (mesh and one-to-one): with a MacBook under the main
  monitor, the pointer could come back on the second monitor, or in the middle of the screen after a
  fast move. It now comes back on the edge that touches the device it left, where it left.
- **Full KVM** stays at the bottom of the sidebar with Multi-device, General and About; Arrange
  doesn't move it.
- **General's Portable** showed in the list beside the page on an installed TwinDesk, which has no
  Portable card. A card that's hidden has no link there now.
- **Clipboard:** copying the same text again after the other side copied something sends it again
  (#223), on the computers and now on Android and iPhone too (#227).
- **Pinch on Android** from a Mac trackpad or a Linux touchpad (#228): pinching in did nothing,
  because the two fingers started closer than Android needs to see a pinch. They now start far
  enough apart, a long pinch keeps zooming, and it works without wireless debugging too.
- **Phone keyboard layout in Multi-device:** the Phone page on Linux and Windows now has **Type as
  a hardware keyboard**, so an AZERTY or other layout reaches an Android phone as it is (#188).

### Thanks

Code from [@alexfoxtm](https://github.com/alexfoxtm) (#221, #227, #228),
[@youyouhdhd](https://github.com/youyouhdhd) (#226) and [@pengusto](https://github.com/pengusto) (#178, #230).
Reported by [@ElMahaster](https://github.com/ElMahaster) (#188).

## 3.1.0 (not released: in 3.2.0)

### New

- **Deck.** A Stream Deck style grid of buttons on the phone (Android, iPhone, Web) for the computer:
  spaces and pages, tiles of any size, live sliders for sound and brightness, Bluetooth devices, the
  sound output and microphone, files and saved scripts opened like a double-click (never through a
  shell), and a full-screen mode with widgets.
- **The window space on the Deck.** The computer's windows on the phone: tap an app, pick a layout,
  and they're arranged. Save a few apps as a set on the shelf and arrange them again with one tap.
  Snap, minimize, maximize and close from the phone.
- **Air mouse and Presentation** in Remote on Android, iPhone and Web: point the phone to move the
  pointer, hold Left click to drag, and a laser pointer for slides. A three-finger tap on the
  touchpad is a middle click.
- **Search everywhere** (⌘K, Ctrl+K on Windows and Linux, or the search button): settings, shortcuts
  and features found by what they do.
- **Arrange** the sidebar and the phone's bottom bar, and **General › Modules**: every page but
  General, About, Connection and Overview can be switched off, and a module that's off isn't loaded.
- **Clipboard and notification history kept across restarts**, encrypted, when you ask: for a day,
  a week, 30 days or a year. On the phones too, in their own views.
- **Updates install in place.** The Mac swaps in the new app and keeps its permissions, Windows runs
  the installer silently, Android installs the APK over itself, and TwinDesk on an iPhone is
  re-signed by the computer.
- **TwinDesk iPhone** (opt in, off by default): the computer signs TwinDesk for iPhone with your own
  free Apple ID, installs it over the cable or Wi-Fi and refreshes it before it expires.
- **A tour for someone new** on Mac, Windows and Linux: what TwinDesk is for, how to install it on
  the other device (with a QR code for a phone), and a demo device that lights up the real pages.
- **Phone-to-phone sound**: low-latency audio between two Android phones over UDP (#205).
- **Photos**: Copy and Share in the viewer.
- **Overview shortcuts** in as many rows as you want, one to eight.

### Multi-device (Mesh) out of beta

- Fast files (fx and fx2) per session, as in the one-to-one app, phones included.
- The Camera, Remote, Deck, ReZume (with one phone alone), TwinDesk iPhone and Modules pages.
- Every device's notifications with their buttons, Reply and a Copy button for one-time codes.
- Clipboard pictures and screenshots to every device that takes them.
- Now Playing both ways for every phone, and the phone's sound over Bluetooth on Windows and Linux.
- Pair a phone with a QR code, and wireless debugging's Pair with QR code for the active phone.
- Pairing gives up with a reason, says which side to update on a version mismatch, and names once
  what a device with an older TwinDesk lacks.

### Installing

- **APT repository** for Debian, Ubuntu, Mint and Pop!_OS, updated by `apt upgrade`.
- **winget**: each release is sent to winget-pkgs by itself (the first listing is in review).
- **F-Droid** build and recipe (the full app without Google's code scanner and without the updater).
- **Microsoft Store** MSIX build, ready for the Store listing.
- **AltStore and SideStore** install the 3.0.0 IPA again (#229).

### Fixes

- Android reconnects to its computer after a long Wi-Fi interruption (#192, #217).
- Android settings and notification settings refresh at once (#190, #191, #214).
- Mac: the screen capture names its display and size (#198, #199), General asks for a missing
  screen permission (#200, #201), and the screen viewer fits the Android window (#215).
- Mac: a Universal Clipboard item no longer delays pasting (#211).
- Windows: right Shift from keyboards that flag it as extended is no longer lost (#212), and a click
  on TwinDesk's own minimize, maximize or close buttons from the other computer no longer freezes
  the session (#203, #208, #209).
- Windows: dragging and pasting files no longer writes zeros from fast files.
- Windows Multi-device starts without the helper when Windows blocks it (#216).
- Multi-device: sound stays on its device when the selection moves (#194, #196), and per-pair
  switches stay in step when another device is selected (#193, #195).
- Linux: Open at login works under systemd's autostart generator (#189, #202).
- Nix: starts with its window and tray again (#213).

### Thanks

Code from [@alexfoxtm](https://github.com/alexfoxtm) (#190, #199, #201, #214, #215, #217),
[@hughesyadaddy](https://github.com/hughesyadaddy) (#195, #196),
[@ShivanshuKantPrasad](https://github.com/ShivanshuKantPrasad) (#205, #213),
[@Yashkush06](https://github.com/Yashkush06) (#197) and
[@YashvanthSankar](https://github.com/YashvanthSankar) (#202).

## [3.0.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v3.0.0) (2026-11-09)

Now on iPhone, iPad and any browser.

### New

- **TwinDesk for iPhone and iPad**, a native SwiftUI app: the computer's screen on the iPhone
  (mirrored or as a second display) with touch, touchpad mode and the Apple Pencil as a pen; Share
  Screen; files both ways on fx2; Photos on the computer; clipboard, notifications, sound, camera
  and microphone; Remote and Media; Shortcuts and Back Tap. Pairs over Wi-Fi, USB or Bluetooth.
- **TwinDesk Web**: type `twindesk.local` in any browser on the network and pair once. The
  computer's screen, files, clipboard, notifications (Web Push sent by the computer itself, no
  server), Remote, camera and microphone. Add to Home Screen and it runs like an app.
- **Phone to phone**: Android to Android, iPhone to iPhone and Android to iPhone, with clipboard,
  notifications, files, photos, messages and screens.
- **Glass look** (General › Appearance › Style).
- **Receive AirPlay on Windows and Linux**, with sound.
- **Tailscale** (#161): away from home, devices reach each other over your tailnet.
- **Mouse and keyboard over Bluetooth** for crowded Wi-Fi (#158, off by default).
- **The phone keyboard as a real USB keyboard** (#123, off by default).
- **Pens in screen viewers**, real multitouch on Windows, 4K, Playback › Steady and a frame-rate cap.
- **Now Playing on a Mac** for the phone.
- **KDE Plasma on Wayland**: the Screen page shows how to extend with krfb-virtualmonitor (#69).
- **Five languages on every app**: English, Simplified Chinese, Russian, Turkish and Brazilian
  Portuguese (#156).
- **Idle links go quiet** (#143), so phones and laptops can sleep.

### Security (#154)

- Pairing locks out an address after 5 failed attempts in 10 minutes, on computers and phones. A QR
  link pairs only once.
- At most 16 unauthenticated sockets per address. Forget ends a pairing still in progress.
- Android's wireless-debugging shortcut can't be triggered by other apps. Windows downloads are
  pinned by SHA-256.
- [SECURITY.md](SECURITY.md) explains how to report a vulnerability.

### Fixes

- A copy/paste shortcut or lock key no longer freezes input after a fall back to Bluetooth.
- Linux: Open at login no longer feeds a crash loop through a dead terminal pipe (#172).
- Snapping irregular display groups (#174), and permission resets that targeted another app (#173).

### Thanks

Brazilian Portuguese by Jairo Abreu ([@jairo-ab](https://github.com/jairo-ab), #156).

## [2.5.3](https://github.com/InukaAsith/TwinDesk/releases/tag/v2.5.3) (2026-11-05)

Hot patches on 2.5.0 (2.5.1 to 2.5.3).

- Big single files no longer stop after about 5 minutes, and files over 4 GiB work (#143).
- Faster files with the phone: the direct HTTPS stream instead of base64 on the session (#143).
- New: **Files › Encrypt file transfers** (on by default).
- Linux: mouse sharing works again on distros with glibc older than 2.32 (#149).
- Linux: input access is TwinDesk's helper's alone, never the `input` group (#144).
- Multi-device: the General page is no longer blank (#142).

## [2.5.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v2.5.3) (2026-11-05)

ReZume, an all-new look, and a new engine underneath.

### New

- **ReZume**: carry the web page, the video (at the same second), the document (Preview, Edit live
  or the app's Window) or the app's windows to the other device. Off until you turn it on.
- **A new look** on every app, light, dark or system, with your own accent color. Devices in the
  sidebar, a new Overview, two-way features as one card per direction.
- **tdv2**: mouse and keyboard on an encrypted UDP lane, in Rust (`tdfast`) inside the native
  helpers, with no allocation per move and a fallback to TCP ([details](docs/protocol.md)).
- **fx2**: files in their own process, parallel ranges, hashed while they stream.
- **Move windows** across the edge with Right Ctrl (Right Command on a Mac).
- **Microphone sharing** between computers, and the phone as a microphone.
- **H.265** screen sharing, a hardware encoder switch on Windows, and the Mac's screen sound on 14.2+.
- Media, volume and brightness keys, Caps Lock that follows you (#131), shake to find the pointer.
- Phone: Full (ADB) or Limited control, install APKs from the computer, notifications per app,
  remove photos.
- **Русский, Türkçe and 简体中文** on the computers.

### Security

- Pairing lockout on every platform (#136). The Windows identity passphrase is sealed with DPAPI
  (#137). Electron 44.

### Fixes

- A busy Wi-Fi no longer drops the session: 8 seconds of silence, not 4 (#74).
- Connect by address no longer leaves the window waiting (#73).
- The cursor no longer jumps to the middle when it comes back to Windows (#121).
- Ethernet shows as Ethernet (#140). Two PCs no longer echo audio settings (#83).

### Thanks

Testing by [@sitharapunchihewa](https://github.com/sitharapunchihewa). Code from
[@ari7hkm](https://github.com/ari7hkm) (#138, #139), [@hughesyadaddy](https://github.com/hughesyadaddy) (#129),
[@Ahmedcodedk](https://github.com/Ahmedcodedk) (#113, #120), [@cashflowbeatz](https://github.com/cashflowbeatz) (#117),
[@Southertly](https://github.com/Southertly) (#106–#110), [@GlazeCookie](https://github.com/GlazeCookie) (#95),
[@iiiiiuri](https://github.com/iiiiiuri) (#85), [@atse25029-collab](https://github.com/atse25029-collab) (#82),
[@VighneshKunjir](https://github.com/VighneshKunjir) (#78–#80), [@AmriteshKhare](https://github.com/AmriteshKhare) (#76)
and [@jayden99236](https://github.com/jayden99236) (#71).

## [2.4.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v2.4.0) (2026-10-28)

### New

- **Any keyboard language**: Russian, Arabic, Hindi, Sinhala, Thai and more type correctly, and
  Chinese, Japanese and Korean input methods switch over with you (#10).
- **Phone stylus as a pen** with pressure, tilt and the eraser.
- **Crossing map**: both computers' monitors on the Cursor tab, and the pointer crosses only where
  they meet.
- 1000 Hz mice stay smooth, a new file transfer protocol, and Open Log Folder in the tray.
- The in-app updater with release notes (#61).

### Fixes

- Phone touch and gesture navigation no longer lock after the pointer visited the phone (#67).
- Quick flicks no longer cross by accident (#66). File drags no longer stick at the edge.
- Shortcuts and accent keys across keyboard layouts (#10). Remote input wakes a sleeping screen.

### Thanks

The updater by [@benzntech](https://github.com/benzntech) (#61).

## [2.3.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v2.3.0) (2026-10-26)

- **Camera sharing**: the phone's or the other computer's camera, and a virtual camera
  ("TwinDesk Camera") for Zoom, Teams and Meet on Windows, Mac and Linux (#35).
- **The phone as a remote and a gamepad**, a real controller on Windows and Linux, and a Bluetooth
  gamepad for any computer.
- **Pictures on the clipboard** up to 10 MB, screenshots straight away, and Ctrl+Alt+V pastes files
  into apps.
- WhatsApp, Instagram and Telegram replies press the app's own Send button.
- **Cursor lock** with Scroll Lock (F14 on a Mac).
- What's playing on the phone, on Overview.
- Intel Macs (#52), a NixOS flake and module (#21), a received files folder (#47).
- 40% less memory, modules load lazily, every feature off on a fresh install.

## [2.2.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v2.2.0) (2026-10-23)

- **Multi-device (Mesh, beta)**: many computers and phones at once, one clipboard, one notification
  pool and one screen layout where each edge leads to a different device (#26, #27, #28).
- Every feature introduces itself until you turn it on.
- Android: Play Protect no longer blocks the downloaded app (#20).

### Thanks

Multi-device is built on the mesh by Erdoğan Yeşil ([@erdodo](https://github.com/erdodo), #29).
Ideas from [@benzntech](https://github.com/benzntech) (#26, #27, #28).

## [2.1.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v2.1.0) (2026-10-21)

- **No shared Wi-Fi needed**: Bluetooth LE, Wi-Fi Direct, the phone's hotspot and the USB cable (#7).
- **The phone on the computer**: calls, messages, photos, the phone's storage, shared folders both
  ways, the phone as a drive on Windows and Linux.
- Live file progress, Disconnect, Switch and Take over.

### Fixes

- Windows: mouse sharing keeps working from the tray (#16), the cursor stays after a UAC prompt
  (#15), scrolling no longer leaks into background apps (#17), Extend on ARM says why it can't (#14).

### Thanks

[@benzntech](https://github.com/benzntech) (#15, #16, #17), [@NacreousDawn596](https://github.com/NacreousDawn596) (#7),
[@IzzulZain11](https://github.com/IzzulZain11) (#14), [@hensamuel](https://github.com/hensamuel) (#6),
[@dt-memyrlabs](https://github.com/dt-memyrlabs) (#12), [@ColdMan023](https://github.com/ColdMan023) (#10, #11),
and code from [@Jay-Prajapati01](https://github.com/Jay-Prajapati01) (#13) and [@erdodo](https://github.com/erdodo) (#8, #9).

## [2.0.1](https://github.com/InukaAsith/TwinDesk/releases/tag/v2.0.1) (2026-10-19)

- Linux no longer crashes on start with `EADDRINUSE` (#5), and a port that's really taken is named.
- Windows: the installer's PowerShell setup no longer matches an antivirus heuristic (#12).

## [2.0.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v2.0.0) (2026-10-18)

- **Android**: the tablet as a second screen, phone apps in windows, mirroring, file sharing,
  clipboard, notifications and sound, and Mount on the Mac.
- Every feature missing on Linux, and Windows on ARM.

## [0.2.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v0.2.0) (2026-10-16)

- An About page with the version, an update check and system info.

## [0.1.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v0.1.0) (2026-10-14)

The first public beta: a Mac, Windows PC or Linux machine on the same network as one desk. Second
screen (Extend or Mirror), one mouse and keyboard with gestures, the clipboard both ways, files and
folders, the other computer's apps in windows, notifications, a terminal (`ssh twindesk`) and sound.

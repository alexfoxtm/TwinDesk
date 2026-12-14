# Galaxy Fold audit (build 172) — round 1/3, read-only

Head audited: `8bc38b07` (`Merge t3-integrated-candidate-12e (M12e) into candidate 12f`, fork build
172, `ios/ForkBuild.xcconfig` `CURRENT_PROJECT_VERSION = 172`).
Device: Galaxy Z Fold `SM-F976U`, Android 17 (SDK 37), installed fork `versionCode=100172`,
`versionName=3.3.4`. Inner panel 2256x2504 @480 dpi (**752x835 dp**, display 0); cover panel
1080x2520 @480 dpi (**360x840 dp**, display 1). Hinge states reported by `dumpsys device_state`:
CLOSED, TENT, HALF_OPENED, OPENED, CONCURRENT_INNER/OUTER.

Method: static read of this tree plus read-only `adb` queries (`getprop`, `wm size`, `wm density`,
`dumpsys display`, `dumpsys device_state`, `dumpsys window displays`, `dumpsys activity`,
`dumpsys package`, `pm list packages`, `logcat -d`). No input or taps, no install, no app launch,
no build, no code change.

## Area verdicts

| Area | Verdict |
|---|---|
| Fold/unfold posture changes | SUPPORTED for the main shell, viewer, Remote, peer surfaces and dialogs; **BROKEN** for mirror / peer-screen / pointer display targeting (F2); MISSING on a few secondary screens (F6) |
| Rotation handling | SUPPORTED on the main surfaces (config changes kept in the activity, viewer lock rules, Deck); **BROKEN** in the voice note (F1) |
| Multi-window / multi-resume | **MISSING** explicit handling — platform default resizing only, no callbacks, no PiP (F5) |
| Layout at folded + unfolded sizes | SUPPORTED at 360 dp and 752 dp for the shell, pages, bottom bar and viewer presets; **BROKEN** for the layout picker at 360 dp (F4); Deck shelf is a risk (F5) |
| Touch targets | **BROKEN** at the sites in F3 (raw clickables below 48 dp) |

## Findings, ranked

### F1 [High] A recording voice note is deleted by a rotation or a fold

- `android/app/src/main/java/com/twindesk/android/VoiceNote.kt:86` — a recreated activity
  (`savedInstanceState != null`) immediately `finish()`es.
- `VoiceNote.kt:269-272` — `onStop` deliberately does not send while `isChangingConfigurations`.
- `VoiceNote.kt:274-276` — `onDestroy` then calls `finishNote(send = false)` (`VoiceNote.kt:203-220`),
  which discards and deletes the MediaStore entry (`VoiceNote.kt:263-266`).
- `android/app/src/main/AndroidManifest.xml:307-312` — `.VoiceNoteActivity` declares no
  `configChanges`, so a rotation or fold recreates it.

A user who starts a voice note and rotates the phone or folds/unfolds it loses the recording
silently. The comment at `VoiceNote.kt:1-5` says leaving the dialog sends what was recorded, so the
discard on a configuration change contradicts the documented intent.

### F2 [High] Mirror, peer screen and the Mac's shared pointer always address the inner panel

- `android/app/src/main/java/com/twindesk/android/Mirror.kt:234-236` and
  `PeerScreen.kt:803-805` size the encoder from
  `dm.getDisplay(Display.DEFAULT_DISPLAY).getRealMetrics(...)`.
- `Mirror.kt:179-190` and `PeerScreen.kt:788-796` ignore `onDisplayChanged` for every id except
  `Display.DEFAULT_DISPLAY`, so a fold that moves the app to the cover re-encodes nothing.
- `PointerDisplay.kt:37-45` returns the default display unless DeX is on, and
  `PointerDisplay.kt:49-51` reads its metrics; `Pointer.kt:96-113` places the arrow there;
  `PhoneInfo.kt:130` tells the Mac those bounds.

`dumpsys display` shows the Fold's two built-in panels as separate logical displays (0 = inner
2256x2504, 1 = cover 1080x2520). When the task runs on the cover (display 1), these paths still use
display 0: the mirrored/peer picture is the wrong panel and the Mac pointer is placed on the panel
the user is not looking at. Live confirmation needs the hinge closed, which this no-input audit
cannot do; the code path is unambiguous.

### F3 [Medium] Touch targets below the 48 dp minimum

No `minimumInteractiveComponentSize` is applied anywhere (`grep` count 0), so raw
`Modifier.clickable` boxes keep their drawn size. Material buttons are not affected. Sites:

- `Deck.kt:1101` mute toggle 26 dp · `Deck.kt:1485` window buttons 30x36 dp · `Deck.kt:1515`
  shelf close 28 dp · `Deck.kt:1528` remove saved set 26 dp · `Deck.kt:1686,1689` symbol swatches
  34 dp · `Deck.kt:1696` colour swatches 28 dp · `Deck.kt:1737,1742` steppers 30 dp
- `Tiles.kt:356` remove badge 24 dp · `Tiles.kt:390` round button 38 dp
- `Arrange.kt:155` reorder steps 32 dp
- `Ui.kt:329` accent swatch 26 dp · `AppCards.kt:81` segmented choice 36 dp high
- `MainActivity.kt:2539` back button 40 dp · `ViewerActivity.kt:501` bar toggle 72x18 dp

The Deck is the most affected surface, and it is exactly the screen used while the phone is held
in a fold posture.

### F4 [Medium] The layout picker does not fit the cover width

`Ui.kt:519-528`: the side row is 90 + 8 + 150 + 8 + 90 = **346 dp**, inside a Column padded 16 dp
each side. At the cover's 360 dp the content width is 328 dp, so the right slot is squeezed to
about 72 dp instead of 90 dp and the "this device in the middle" diagram becomes asymmetric.
Reached from `MainActivity.kt:1799` (the Cursor page). The inner display (752 dp) is fine.

### F5 [Medium] Multi-window and multi-resume are unhandled by name

`grep` over `android/` finds **zero** occurrences of `resizeableActivity`,
`onMultiWindowModeChanged`, `onPictureInPictureModeChanged`, `isInMultiWindowMode`,
`isInPictureInPictureMode` or `onTopResumedActivityChanged`. Activities are resizeable by
platform default (`targetSdk = 36`, `android/app/build.gradle.kts:23`, no attribute), and the
Compose pages are width-driven (`MainActivity.kt:405-414`), so a split-screen window resizes
correctly. The gaps:

- `DeckActivity` / `DeskDeckActivity` request `sensorLandscape`
  (`AndroidManifest.xml:160,187`), which the system ignores in multi-window, while the Deck's fixed
  220 dp shelf and 30 dp rail (`Deck.kt:1480-1512`) have no portrait guard.
- No picture-in-picture: `supportsPictureInPicture` is absent, so leaving a viewer has no PiP path.
- Multi-resume: `MainActivity.shown` (`MainActivity.kt:186,226`; also set by
  `DeskMode.kt:216,224`) is the app's "visible" proxy, and other resumed surfaces (viewer, Deck,
  Remote, peer) never set it, so a visible app can still be treated as background by
  `Core.inBackground()` and the prompt gates.

### F6 [Medium] A few visible secondary screens are not fold-aware

Every Compose dialog and menu in the main app goes through `FoldAlertDialog` /
`FoldDropdownMenu` (`FoldPresentations.kt:57,99`), which is solid. Not covered:

- `MacWidgetConfigureActivity` (`MacWidget.kt:246-259`) — a Compose configuration screen with no
  `FoldWindow`.
- The voice-note dialog (`VoiceNote.kt:117-124`) and the share target's "Send to" list
  (`ShareActivity.kt:92-103`) are platform `AlertDialog`s.

In tabletop posture these sit centered on the hinge, where half of each control can land on the
crease.

### F7 [Low] Fold layout tests are local-only

`FoldLayoutTest.kt` and `LauncherFoldLayoutTest.kt` cover the pane logic well, but they are
Robolectric and the hosted Android CI job runs only `DiagnosticFilesTest` (`docs/tests.md:7`), so a
fold regression is not gated in CI.

## What already holds (checked, not broken)

- Hinge → pane geometry and the flat/tabletop/book split: `FoldLayout.kt:44,50,70-84,103`;
  consumed by Main (`MainActivity.kt:405-414`), viewer (`ViewerActivity.kt:332-341`), Remote
  (`Remote.kt:253-264`), Deck (`Deck.kt:437-439,735-746`), Desk mode (`DeskMode.kt:201-206`), peer
  screens (`PeerScreen.kt:933`), peer browse (`PeerUi.kt:341`), share picker
  (`LocalSendShareActivity.kt:51`), scan review (`CaptureActivity.kt:82`).
- Book fold puts the sidebar in the controls pane, tabletop keeps the bottom bar in the lower pane
  and moves it up when the pane is shorter than 72 dp (`MainActivity.kt:411-414`,
  `FoldLayout.kt:132-133,153-158`).
- Rotation locks survive a fold (`ViewerOrientation.kt:33-40`, `ViewerOrientationTest.kt`
  `aSavedLockKeepsItsPictureAcrossAFold`).
- Scan capture saves and restores pages across recreation (`CaptureActivity.kt:65-90`).
- Width-driven layouts: sidebar only at >= 600 dp wide and >= 480 dp tall, bottom bar slots scroll
  below that (`MainActivity.kt:408-414`, `BottomBar.kt:82-110`), and the viewer presets are tested
  at both 752 dp and 360 dp (`docs/tests.md:278`).

## Recommended fix lanes (not done here)

1. **Lane A (High, F1):** keep the voice-note recorder across configuration changes (activity
   `configChanges`, or a foreground service / retained recorder), and never discard in
   `onDestroy` while `isChangingConfigurations`.
2. **Lane B (High, F2):** resolve the display from the app's own window/context (WindowMetrics or
   `View.display`) in Mirror, PeerScreen, PointerDisplay and PhoneInfo; listen to every display id.
   A service needs a foreground-display source for the pointer.
3. **Lane C (Medium, F3):** apply `minimumInteractiveComponentSize` or grow the drawn boxes to
   48 dp, starting with Deck and the tile/arrange editors.
4. **Lane D (Medium, F4):** make the layout picker wrap or scale below ~380 dp.
5. **Lane E (Medium, F5):** a multi-window pass: `onMultiWindowModeChanged`, a PiP decision, a Deck
   portrait guard, and one visibility source instead of `MainActivity.shown`.
6. **Lane F (Medium, F6):** wrap the widget config screen and the two platform dialogs in the fold
   presentation helpers.
7. **Lane G (Low, F7):** add the fold tests to the hosted Android job.

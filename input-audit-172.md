# Input-path audit: build 172 on Duo, iPad and Galaxy

Read-only audit of `8bc38b07` in `~/orca/tmp/t3-audit-input` (branch `t3-audit-input`).
No code changed, no build, no install, no device input, no screenshots.

- **Duo**: iPhone Duo, iOS app (`ios/TwinDesk`).
- **iPad**: MJ iPad, iPadOS app (same `ios/TwinDesk`).
- **Galaxy**: Samsung Galaxy handset, Android app (`android/app`).
- **Computer**: a Mac (`mac/`, `mac-helper/`); the devices send `in.*` input to it.

The brief's "172 input paths" is read as the input paths of the 172 build (172 is this tree's
release number). This tree carries no separate 172-item inventory, so the audit enumerated the
input surfaces from code: **71 paths**, each checked on the three devices (**213 device cells**).
The count is honest, not padded to 172.

Legend: **SUPPORTED** the path exists and the code carries it end to end · **PARTIAL** works only
under some conditions · **BROKEN** the code path loses or mis-sends input · **MISSING** no code
path · **N/A** the device cannot originate it.

## Findings, ranked

### F1 · HIGH · Non-US text from the soft keyboard is silently dropped in the screen viewer
- `android/app/src/main/assets/web/viewer.js:1349-1352` sends a character only when `keyFor(ch)`
  returns a key; `keyFor` (`:1318-1328`) knows only US-ASCII letters, digits, space, Enter and the
  US punctuation tables. There is no fallback.
- iOS has the same hole: `ios/TwinDesk/Core/Screen.swift:677-688` (`typeText`) skips every
  character `Keys.forChar` cannot map, and `Keys.forChar` (`:796-804`) accepts ASCII only.
- The Remote page already does it right: `remote.js:407` (`asText`), `:420-427` sends
  `remote.text`, and the Mac types it verbatim (`mac-helper/.../Inject.swift:284-295`,
  `shared/phone-remote.js:77`).
- Real impact: on the Galaxy, Gboard in Russian, Hebrew, Chinese, accented Latin or emoji types
  nothing at all. On Duo/iPad the `.asciiCapable` proxy (`Screen.swift:872`) narrows the keyboard,
  but dictation, autocorrect and a switched keyboard can still deliver non-ASCII text that is
  dropped. Every dropped character is silent.
- Fix lane: route unmapped characters through the existing unicode-text injection under the
  viewer's grant (reuse `remote.text` semantics or add `in.text`), or extend the keymap. Not fixed.

### F2 · MEDIUM · Long-press wins over drag in Direct mode: no drag after a pause, no right-drag
- `viewer.js:757-763` starts a 550 ms timer that posts a right click when the finger has not moved;
  `viewer.js:795-801` starts a left drag on move only while `!one.right`. A press held past 550 ms
  and then dragged is a right click plus pointer moves without any button.
- A tap's `in.md` is sent only at the lift (`:821-824`), so a Mac control that reacts on mouse-down
  sees nothing until release; after 550 ms it gets a right click instead.
- In Pad mode a slide after the hold only moves the pointer (`:936-940` needs `one.held`, set only
  while zoomed); a right-drag is impossible there too.
- Fix lane: keep the right button down until lift after a hold (right-drag), or start a left drag
  on the first move after a hold (tap-drag).

### F3 · MEDIUM · Two-finger and three-finger taps do nothing in the screen viewer
- Two fingers only feed the scroll gesture (`viewer.js:764-772`, `:780-789`) and the lift just
  clears it (`:816`); a stationary two-finger tap sends no click. Three fingers are only a pan
  (`:659-660`, `:682-687`).
- The Remote page turns them into right and middle clicks (`remote.js:267`, `:303-318`).
- Fix lane: port the Remote page's lift classification into the viewer.

### F4 · MEDIUM · Hardware-key auto-repeat is swallowed on the Remote page
- `remote.js:512` drops `e.repeat`, and `press()` ignores a second down for a code already held
  (`remote.js:81-86`), so holding Backspace or an arrow sends one key-down.
- The screen viewer forwards repeats (`viewer.js:1300-1313`) and the Mac marks them autorepeat
  (`Inject.swift:251-255`).
- Fix lane: forward repeats with a repeat flag, or let the helper set autorepeat.

### F5 · MEDIUM · iOS hardware-keyboard HID map is incomplete while KeyProxy has focus
- `Screen.swift:812-855` (`Keys.forHID`) maps a subset of HID usages. Missing: `0x32` (Non-US #
  and ~), `0x64` (Non-US \ and |), `0x87`/`0x89` (IntlRo/IntlYen), `0x53-0x63` (keypad),
  `0xE8-0xED` (language keys). An unmapped press returns nil and falls to `super.pressesBegan`
  (`:884-888`), so it never reaches the Mac.
- The page path (`viewer.js:1300-1313`, DOM `code`) does carry those keys when the web view has
  focus, so the gap is specific to the native KeyProxy path (software keyboard open, or opened by
  hand on iPad/Duo).
- Fix lane: complete the map, or fall back to `p.key.characters` / a text path.

### F6 · LOW · Caps Lock state is not in the iOS modifier bits
- `Keys.mods` (`Screen.swift:806-809`) reads `.shift`, `.control`, `.alternate`, `.command` only;
  `.alphaShift` is ignored, and `HeldKeys.modifiers` (`TextFocus.swift:216-217`) has no CapsLock
  entry. If the iPad's Caps Lock was already on when the viewer connected, letter presses carry no
  Shift bit and the Mac types lowercase until CapsLock is pressed in-session (the key itself is
  mapped, `Screen.swift:833`, and toggles the Mac's state, `Inject.swift:241-249`).
- The pinned parity test (`shared/test/viewer-key-mods-parity.js:37-76`) checks only these four
  flags, so it cannot see this.
- Fix lane: fold `.alphaShift` into the Shift bit, or sync the Mac's caps at session start.

### F7 · LOW · HeldKeys can disagree with the real modifier state across a keyboard hide/show
- `HeldKeys` (`TextFocus.swift:204-251`) is fed only by `KeyProxy.pressesBegan`
  (`Screen.swift:884-894`). A modifier pressed while the web view had focus is unknown to it, and
  one released after the keyboard hides stays in it; the next soft key then carries a `mods` value
  that does not match the hardware (`Screen.typeText`, `Screen.swift:677-688`).
- The Mac trusts `mods` to settle modifiers it holds (`Inject.swift:259-275`), so a stale claim can
  keep a modifier that is no longer down or release bookkeeping for one that is.
- Fix lane: seed and clear `HeldKeys` when KeyProxy becomes and stops being first responder.

### F8 · LOW · Android opens the soft keyboard even with a hardware keyboard attached
- After a Mac text-field hint, `Web.kt:1212-1214` always requests the IME. iOS suppresses its
  automatic keyboard when `GCKeyboard.coalesced != nil` (`Screen.swift:428-431`).
- On the Galaxy with a physical keyboard the IME still covers the picture.
- Fix lane: check `Configuration.keyboardHidden`/`hardKeyboardHidden` before requesting.

### F9 · LOW · A pad tap lasting 300-550 ms sends nothing
- `viewer.js:954-966`: a click needs `< 300` ms and a right click needs the 550 ms timer. The same
  gap is in `remote.js:303-318`.
- Fix lane: click on any lift before the hold fires.

### F10 · LOW · Trackpad pinch is forwarded as a wheel scroll
- A pinch on an iPad/Android trackpad arrives as `wheel` with `ctrlKey`, and `viewer.js:1287-1292`
  sends it as `in.wh`; there is no gesture message.
- Fix lane: detect ctrl+wheel and send a zoom gesture, or ignore it.

### F11 · LOW · Apple Pencil double-tap / Pencil Pro squeeze do nothing
- The pen path reads pressure, tilt, twist, buttons and the eraser only
  (`viewer.js:1002-1013`, `:1165-1187`); no double-tap or squeeze action reaches the Mac.

### F12 · UNVERIFIED (needs a device check) · Offscreen hidden input focused on Android
- `#kbd` is focused programmatically and parked at `left: -1000px` (`viewer.css:34`,
  `viewer.js:569-571`). With `adjustNothing` (`AndroidManifest.xml:143`) a focused offscreen
  input can pan the WebView's visual viewport. The code cannot prove or disprove it; no device
  input was allowed for this audit.

## What was checked and is clean

- iOS key-modifier *bits* for the four mapped flags match Android and the Mac viewer (pinned by
  `shared/test/viewer-key-mods-parity.js`); the Ctrl/Cmd swap is correctly skipped for Apple
  devices (`mac/main.js:2026`, `:2077`; `shared/protocol.js:601-610`).
- Double/triple click state is synthesized by the Mac (`Inject.swift:162-185`), and held buttons
  and keys are released on grant/link loss (`mac/input.js:240-245`, `Inject.swift:310-329`).
- Software-keyboard avoidance is handled: iOS viewer deliberately ignores the keyboard with the
  bar kept at the top and a hide button on a folded Duo (`Pages.swift:147-156`, `:208`); the iOS
  Remote page relies on SwiftUI's shrink (`Pages.swift:573-591`); Android pages use
  `safeDrawingPadding()` which includes the IME (`MainActivity.kt:551`, `Remote.kt:256`); the
  Android viewer uses `adjustNothing` but moves its bar out of the covered pane
  (`FoldLayout.kt:150-157`) and pads the login editor by the IME overlap
  (`ViewerLoginSurface.kt:101-124`).

## Full matrix

Verdicts are per device. Evidence is `file:line` in this tree.

| # | Input path | Duo | iPad | Galaxy | Evidence | Finding |
|---|---|---|---|---|---|---|
| A01 | Direct tap → left click | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:752-756, 820-824; Inject.swift:162-185 | |
| A02 | Direct hold → right click | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:757-763 | |
| A03 | Direct drag → left drag, released on cancel | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:795-804, 820, 1262-1274 | |
| A04 | Direct two-finger scroll → wheel | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:764-772, 780-789; viewer-viewport.js:106-121 | |
| A05 | Pad slide → pointer move | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:927-953 | |
| A06 | Pad tap → left click | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:954-966 | F9 |
| A07 | Pad two-finger scroll → wheel | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:905-914, 780-789 | |
| A08 | Pad zoomed hold-slide → drag | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:890-904, 936-940 | |
| A09 | Hold then drag (both modes) | BROKEN | BROKEN | BROKEN | viewer.js:757-763, 795-801 | F2 |
| A10 | Two-finger tap → right click | MISSING | MISSING | MISSING | viewer.js:764-772, 816; remote.js:303-318 | F3 |
| A11 | Three-finger tap → middle click | MISSING | MISSING | MISSING | remote.js:267, 308; viewer.js:659-660 | F3 |
| A12 | Pinch → local view zoom | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:629-697; viewer-zoom-detail.js | |
| A13 | Three-finger pan → local pan | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:659-660, 682-687 | |
| A14 | Touch cancel → releases drag, no click | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:1262-1274; viewer-viewport.js:203 | |
| A15 | ≥4 fingers ignored | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:631 | |
| A16 | Second finger during drag releases it | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:764-768; viewer-viewport.js:196-199 | |
| A17 | Remaining finger after two-finger scroll | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:780, 816; pinned viewer-viewport.js:203 | |
| A18 | Real-touch direct (`in.tc`) | N/A | N/A | N/A | viewer.js:711-740; only a touch-screen computer | |
| B01 | Pen tip stroke with pressure | N/A | SUPPORTED | SUPPORTED | viewer.js:1165-1187, 1002-1013; Pen.swift | |
| B02 | Pen tilt / twist | N/A | SUPPORTED | PARTIAL | viewer.js:993-1000 | |
| B03 | Pen eraser end | N/A | PARTIAL | PARTIAL | viewer.js:1003, 1011 | |
| B04 | Pen barrel / side button | N/A | SUPPORTED | SUPPORTED | viewer.js:984, 1011, 1168 | |
| B05 | Pen hover | N/A | SUPPORTED | SUPPORTED | viewer.js:1173-1181 | |
| B06 | Palm rejection | N/A | SUPPORTED | SUPPORTED | viewer.js:744, 1021-1036 | |
| B07 | Fast writing batching (`pts`) | N/A | SUPPORTED | SUPPORTED | viewer.js:1048-1063 | |
| B08 | Pencil double-tap / squeeze | N/A | MISSING | MISSING | viewer.js:1002-1013, 1165-1187 | F11 |
| B09 | Scribble suppression | N/A | SUPPORTED | N/A | viewer.js:1014-1020 | |
| C01 | Mouse / trackpad move | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:1243-1250 | |
| C02 | Mouse click L/R/M | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:1226-1238, 1251-1261 | |
| C03 | Mouse drag | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:1226-1261 | |
| C04 | Wheel scroll | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:1287-1292 | |
| C05 | Trackpad pinch | BROKEN | BROKEN | BROKEN | viewer.js:1287-1292 | F10 |
| C06 | iPad click carries the focus tap mark | N/A | SUPPORTED | N/A | viewer.js:1203-1207, 1234-1235, 1258-1260 | |
| D01 | Soft keyboard ASCII text | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:1318-1352; Screen.swift:677-688 | |
| D02 | Soft keyboard non-US text | PARTIAL | PARTIAL | BROKEN | viewer.js:1349-1352; Screen.swift:679, 796-804; remote.js:407-428 | F1 |
| D03 | Soft Backspace / Enter | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:1296; Screen.swift:881-882 | |
| D04 | Shift for uppercase / symbols | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:1331-1338; Screen.swift:682-685 | |
| D05 | Held hardware modifiers kept for soft keys | PARTIAL | PARTIAL | SUPPORTED | viewer.js:1200-1204, 1329-1338; TextFocus.swift:204-251 | F7 |
| D06 | iOS secure (password) field trait | SUPPORTED | SUPPORTED | N/A | Screen.swift:490-493; TextFocus.swift:119-171 | |
| D07 | Tap in Mac field opens the keyboard | SUPPORTED | SUPPORTED | SUPPORTED | TextFocus.swift:39-117; Web.kt:1212-1214 | |
| D08 | Tap outside closes | SUPPORTED | SUPPORTED | PARTIAL | TextFocus.swift:159-171; mac/input.js:26-41 | |
| D09 | Offscreen hidden input focused | UNVERIFIED | UNVERIFIED | UNVERIFIED | viewer.css:34; viewer.js:569-571 | F12 |
| D10 | Soft keyboard with hardware keyboard attached | SUPPORTED | SUPPORTED | BROKEN | Web.kt:1212-1214; Screen.swift:428-431 | F8 |
| E01 | Hardware keyboard via page `keydown` | SUPPORTED | SUPPORTED | SUPPORTED | viewer.js:1300-1313 | |
| E02 | Hardware keyboard via iOS KeyProxy | SUPPORTED | SUPPORTED | N/A | Screen.swift:884-894 | |
| E03 | Modifier bits (Shift/Ctrl/Alt/Meta) | SUPPORTED | SUPPORTED | SUPPORTED | Screen.swift:806-809; viewer.js:1299; parity test | |
| E04 | Caps Lock state | PARTIAL | PARTIAL | SUPPORTED | Screen.swift:806-809, 833 | F6 |
| E05 | HID coverage (Intl, keypad, language) | PARTIAL | PARTIAL | SUPPORTED | Screen.swift:812-855 | F5 |
| E06 | Non-US hardware layout | PARTIAL | PARTIAL | PARTIAL | Screen.swift:884-894; viewer.js:1300-1313 (physical codes) | |
| E07 | Auto-repeat | SUPPORTED | SUPPORTED | PARTIAL | viewer.js:1300-1313; remote.js:81-86, 512 | F4 |
| E08 | Stuck-modifier settle | SUPPORTED | SUPPORTED | SUPPORTED | mac/input.js:196-202; Inject.swift:259-275 | |
| E09 | Hardware keyboard suppresses iOS auto keyboard | SUPPORTED | SUPPORTED | N/A | Screen.swift:428-431 | |
| F01 | Remote pad slide / tap / hold | SUPPORTED | SUPPORTED | SUPPORTED | remote.js:251-318 | |
| F02 | Remote two-finger right / three-finger middle | SUPPORTED | SUPPORTED | SUPPORTED | remote.js:267, 303-318 | |
| F03 | Remote modifier strip | SUPPORTED | SUPPORTED | SUPPORTED | remote.js:344-367 | |
| F04 | Remote soft keyboard incl. non-US text | SUPPORTED | SUPPORTED | SUPPORTED | remote.js:369-439; phone-remote.js:77 | |
| F05 | Remote voice typing box | SUPPORTED | SUPPORTED | SUPPORTED | remote.js:440-505; Remote.kt:230-256; Pages.swift:573-591 | |
| F06 | Remote hardware keyboard | SUPPORTED | SUPPORTED | SUPPORTED | remote.js:507-521 | F4 |
| F07 | Remote gamepad / air / present | SUPPORTED | SUPPORTED | SUPPORTED | remote.js:523-1118 | |
| G01 | iOS viewer keyboard avoidance | SUPPORTED | SUPPORTED | N/A | Pages.swift:147-156, 208 | |
| G02 | iPad viewer keyboard avoidance | N/A | SUPPORTED | N/A | Pages.swift:208, 234-273 | |
| G03 | iOS Remote voice keyboard avoidance | SUPPORTED | SUPPORTED | N/A | Pages.swift:573-591 | |
| G04 | Android handset pages IME insets | N/A | N/A | SUPPORTED | MainActivity.kt:551 (safeDrawing includes IME) | |
| G05 | Android viewer bar above IME | N/A | N/A | SUPPORTED | AndroidManifest.xml:143; FoldLayout.kt:150-157 | |
| G06 | Android viewer login editor above IME | N/A | N/A | SUPPORTED | ViewerLoginSurface.kt:101-124 | |
| G07 | Android Remote voice above IME | N/A | N/A | SUPPORTED | AndroidManifest.xml:170; Remote.kt:230-256 | |
| H01 | Ctrl/Cmd swap per device OS | SUPPORTED | SUPPORTED | SUPPORTED | mac/input.js:20; main.js:2026, 2077; protocol.js:601-610 | |
| H02 | Modifier settle on Mac | SUPPORTED | SUPPORTED | SUPPORTED | Inject.swift:259-275; mac/test/input-mods.js | |
| H03 | Double/triple click count | SUPPORTED | SUPPORTED | SUPPORTED | Inject.swift:162-185 | |
| H04 | Release all on grant/link change | SUPPORTED | SUPPORTED | SUPPORTED | mac/input.js:240-245; Inject.swift:310-329 | |
| H05 | Unicode text injection | SUPPORTED | SUPPORTED | SUPPORTED | Inject.swift:284-295; phone-remote.js:77 | F1 |

## Open questions for a device check (not claimed either way)

1. Whether focusing the offscreen `#kbd` pans the Android WebView (F12).
2. Whether iPadOS delivers Command-modified presses to `KeyProxy.pressesBegan`, or consumes
   Cmd+C/V/X/A/W as system or responder key commands before the view sees them. The app
   registers no `UIKeyCommand`, so the code gives no reason to consume them, but UIKit's own
   commands are outside the tree.
3. Whether UIKit repeats `pressesBegan` for a held hardware key (the Mac can flag autorepeat
   only if it does).

No fix was made. Recommended fix lanes, in order: F1 (text path), F5/F6 (iOS HID map and caps),
F2 (hold/drag), F3 (multi-finger taps), F4 (remote repeats), then the LOW items.

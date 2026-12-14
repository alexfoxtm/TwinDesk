# Audit 172: accessibility (round 1/3)

- Worktree `~/orca/tmp/t3-audit-a11y`, branch `t3-audit-a11y`, commit `8bc38b07`.
- Scope: the native UI of iOS (`ios/`), Android phone (`android/`) and Android TV (`android-tv/`): VoiceOver labels, hints and traits; TalkBack `contentDescription`; Dynamic Type / font scaling; contrast-critical text.
- Method: static read of the Swift and Kotlin sources only. No build, no device, no screen reader was run. Counts are code sites, not rendered instances.
- A *site* is one control definition or call site that produces one or more screen-reader nodes with no accessible name. Where a shared component multiplies (a `SwitchRow`), the site is counted once and the multiplier is given.

## Verdict

The apps are partially accessible, not systematically so. Two shared components carry real semantics (`Dock.kt` tiles, `BottomBar.kt` tabs, `MacViewerToolbar.kt`, `SwitchRow` with `rowToggle = true`, and `SwitchRowSemanticsTest`), and the Dock/tab bars are the best-covered surfaces. Everywhere else, names are added ad hoc or not at all.

| Measure | iOS | Android phone | Android TV |
|---|---|---|---|
| Source files | 84 Swift | 150 Kotlin | 14 Kotlin |
| Files with any accessibility semantics | 14 | 13 | 0 |
| Unlabeled interactive sites | 12 | 12 (+1 gesture-only trackpad) | 1 |
| Explicit hints | 0 (`accessibilityHint`) | 2 (`onClickLabel`) | 0 |
| Value/adjustable support | 0 (`accessibilityValue`), 1 `accessibilityAction` | 0 `stateDescription` | 0 |

Headline: **25 unlabeled control sites** (12 iOS, 12 Android phone, 1 TV), plus 76 settings switches that are unnamed by default, a gesture-only TV trackpad, 33 fixed-size text views on iOS, 96 single-line Android labels in fixed-height rows, and accent/gray text that fails WCAG AA contrast.

## Ranked findings

### P1-1. Settings switches are unnamed by default (Android)

`Ui.kt:446` draws the switch of a `SwitchRow` as its own node unless the caller passes `rowToggle`. The row's label and hint are sibling text nodes, so when TalkBack navigates by controls the switch is announced as "Switch, off" with no setting name.

- `SwitchRow` definition: `android/app/src/main/java/com/twindesk/android/Ui.kt:446`.
- 79 `SwitchRow` call sites, only 3 pass `rowToggle = true` (e.g. `MainActivity.kt:1173` Bluetooth, `MainActivity.kt:1174` Do not disturb, `MediaPage.kt:126`).
- The existing test covers only the `rowToggle = true` path (`android/app/src/test/java/com/twindesk/android/SwitchRowSemanticsTest.kt:30`).
- Same gap at `Ui.kt:363-370` (`PageHead` master switch, 2 call sites: `ActivityPage.kt:46`, `MainActivity.kt:1545`).

Fix lane A. The cheapest repair is to make the row the single toggle node by default (`Modifier.toggleable(role = Role.Switch)` with the drawn switch `clearAndSetSemantics {}`), then extend `SwitchRowSemanticsTest` to the default path.

### P1-2. Media transport controls are unlabeled (all three platforms)

| Platform | Screen | file:line | Control |
|---|---|---|---|
| iOS | Overview media card | `ios/TwinDesk/UI/HomeView.swift:388` | Previous |
| iOS | Overview media card | `ios/TwinDesk/UI/HomeView.swift:389` | Play/pause |
| iOS | Overview media card | `ios/TwinDesk/UI/HomeView.swift:390` | Next |
| iOS | Media page | `ios/TwinDesk/UI/Pages.swift:809` | Previous |
| iOS | Media page | `ios/TwinDesk/UI/Pages.swift:810` | Play/pause (44 pt glyph) |
| iOS | Media page | `ios/TwinDesk/UI/Pages.swift:811` | Next |
| Android | Deck media tile | `android/app/src/main/java/com/twindesk/android/Deck.kt:988` | Prev / play / next, 3 per tile |

iOS falls back to the SF Symbol name ("Backward", "Play"), which does not say what is controlled; Android passes `contentDescription = null` to `DeckGlyph`, so the buttons have no name at all. Contrast with `MediaPage.kt:117-119`, where the same controls are labeled through `RoundButton`'s `label`.

Fix lane A.

### P1-3. Deck customization is silently unusable (iOS and Android)

| Platform | file:line | Control |
|---|---|---|
| iOS | `ios/TwinDesk/UI/Tiles.swift:243` | Move tile left (chevron only) |
| iOS | `ios/TwinDesk/UI/Tiles.swift:244` | Move tile right (chevron only) |
| iOS | `ios/TwinDesk/UI/DeckView.swift:726` | Add a page (`plus`) |
| iOS | `ios/TwinDesk/UI/DeckView.swift:755` | Add a tile (`plus`) |
| Android | `android/app/src/main/java/com/twindesk/android/Tiles.kt:263` | One fewer row |
| Android | `android/app/src/main/java/com/twindesk/android/Tiles.kt:265` | One more row |
| Android | `android/app/src/main/java/com/twindesk/android/Tiles.kt:274` | Move tile left |
| Android | `android/app/src/main/java/com/twindesk/android/Tiles.kt:275` | Move tile right |
| Android | `android/app/src/main/java/com/twindesk/android/Deck.kt:1101` | Mute/unmute an app |
| Android | `android/app/src/main/java/com/twindesk/android/Deck.kt:1689` | Icon and colour swatches |

The Android `RoundButton` (`Tiles.kt:386-391`) draws `Icon(icon, null)` and is reused at the four sites above. The swatches at `Deck.kt:1689` are `Box`es with only a colour or glyph.

Fix lane A.

### P1-4. Accent and faint text fail WCAG AA contrast (iOS and Android)

Measured from the token values (`Ui.kt:87-93`, `Glass.swift:72-101`):

| Pair | Ratio | Where it is text |
|---|---|---|
| Accent `#0A84FF` on white | **3.65:1** (on `#F2F2F7`: 3.27) | Every accent-colored link/action label, 11–14 sp: `MainActivity.kt:916`, `Deck.kt:1375`, `Deck.kt:1677`, `HistoryView.kt:69`, `MediaPage.kt:156`, `PeerUi.kt:128`, `AppCards.kt:108-162`, `DeckView.swift:2008` |
| Accent orange `#FF9F0A` on white | **2.06:1** | Same sites when that accent is chosen |
| Accent green `#30D158` on white | **2.02:1** | Same sites when that accent is chosen |
| Faint `#A1A1A6` on white | **2.57:1** (on `#F2F2F5`: 2.30) | 12–15 sp helper and placeholder text: `Setup.kt:192`, `PeerUi.kt:418`, `PeerUi.kt:467`, `PeerUi.kt:648`, `HistoryView.kt:84`, `HistoryView.kt:103`, `ActivityPage.kt:83`, `Guide.kt:148` |
| Faint dark `#6C6C70` on card `#2A2A2C` | **2.74:1** | Same sites in dark mode |
| White at 72% over accent tiles | **1.6–3.4:1** | Deck tile sub-labels, 11–11.5 sp: `Deck.kt:949`, `Deck.kt:955`; `DeckView.swift:866`, `DeckView.swift:876` |

`muted` passes (`#6E6E73` on white 5.07:1; `#98989D` on `#1E1E1F` 5.80:1). The "New" pill is white on `#0A84FF` at 10 sp (3.65:1, fails).

Fix lane C: a separate `accentText` token darkened to ≥4.5:1 on light surfaces, `faint` raised or restricted to non-text, and opaque secondary text on tiles.

### P2-1. Dynamic Type does not reach much of the iOS UI

- 33 user-facing `Text` views set a fixed point size (`.font(.system(size:))`), e.g. `RootView.swift:782` (11 pt tab labels, `lineLimit(1)`, `minimumScaleFactor(0.8)`), `RootView.swift:809` (10 pt "New"), `DeckView.swift:865-876`, `912-928`, `948-954`, `1008`, `1037-1039`; 43 `lineLimit(1)` and 5 `minimumScaleFactor` (text shrinks instead of wrapping).
- The Deck page **overrides** the user's text size: `.environment(\.sizeCategory, …)` from the Deck's own look setting at `DeckView.swift:842` (look scale 0.8–1.5, `Deck.swift:32`). At an accessibility size the Deck stays at `.large`.
- Only two views read `dynamicTypeSize` (`Glass.swift:415-427` stops the two-column layout at accessibility sizes; `DoctorView.swift:31,141` stacks rows). No `@ScaledMetric` exists in the tree.
- Deck sliders are drag-only tiles (`DeckView.swift:853`) with no adjustable action; the app has exactly one `accessibilityAction` (`Dock.swift:54`).

Fix lane B.

### P2-2. Android text scales but its containers do not

- Text uses `sp`, so it grows with the system font scale, but 96 labels are `maxLines = 1` and rows have fixed heights: `Ui.kt:265` (40 dp nav rows with 15 sp text), `MainActivity.kt:725-736` (36–44 dp buttons), `BottomBar.kt:190` (32 dp pill), `Ui.kt:519-528` (layout slots).
- The only font-scale check is `MainActivity.kt:894` (`fontScale <= 1.3f` chooses side-by-side layout); nothing prevents clipping above that.
- The Deck multiplies the user scale by its own look scale, 0.8–1.5 (`Deck.kt:179`, `Deck.kt:936`): at look text 0.8 the user's chosen size shrinks by 20 %.

Fix lane B. No `LocalDensity` override caps the scale, which is correct; the containers need `heightIn` and wrapping labels.

### P2-3. Android TV has no accessibility semantics

- 0 `contentDescription`, 0 `semantics`, 0 `importantForAccessibility` in all 14 TV source files.
- Text-labeled `Button`s are readable, but the volume row is symbol-only: `MainActivity.kt:374` ("−") and `MainActivity.kt:376` ("+"), announced as punctuation.
- Connection state is a colour-only dot (`MainActivity.kt:63`) beside text; acceptable only because `linkLine` repeats it.
- Fixed 280 dp rail and 220 dp label column (`MainActivity.kt:76`, `448`) clip at large TV font scales.

Fix lane D (small): names for − and +, a text state beside the dot, and one focus-order pass.

### P2-4. Touch targets below platform minimums

- iOS 22×22 remove badge (`Tiles.swift:203`), 30×30 close (`DeckView.swift:225`), 30×30 (`Glass.swift:142`) - below 44 pt and, for 22 pt, below the 24 px WCAG minimum.
- Android 24–28 dp clickable boxes: `Tiles.kt:356` (24 dp), `Deck.kt:1101` (26 dp), `Deck.kt:1528` (26 dp), `Ui.kt:329` (26 dp swatch) - below the 48 dp guidance.

Fix lane E.

### P3. Gesture-only surfaces and motion

- The TV trackpad on the phone (`PeerUi.kt:606-650`, `TvPad`) is a `pointerInput` canvas with no semantics or actions: TalkBack cannot move the pointer. The nav keys "◀ ▲ ▼ ▶" (`PeerUi.kt:648-650`) are symbol-labeled.
- Reduce Motion: honored in 5 iOS places (`Glass.swift:233,252`, `HomeView.swift:414`, `MirrorGuide.swift:76`, `Dock.swift:16`), not in the Deck tour/animations (`DeckView.swift:450-560`); Android checks the animator scale only in `ViewerLoginSurface.kt:161`.

### Status icons read as decoration (non-interactive, still meaningful)

- `SettingsView.swift:229` ("Allowed" permission is a `checkmark.circle.fill` icon only, green) and `SettingsView.swift:233` (`questionmark.circle` for unknown). Both need a label; the state is otherwise colour- and shape-only.
- Android nav/feature dots (`Ui.kt:262,273`, `MainActivity.kt:664`) are colour-only on/off indicators next to text.

## Per-screen missing-label inventory

iOS:

| Screen | file:line |
|---|---|
| Overview › media card | `HomeView.swift:388`, `389`, `390` |
| Media | `Pages.swift:809`, `810`, `811` |
| Deck | `DeckView.swift:726`, `755` (slider tiles `853` lack adjustable actions) |
| Deck editor (tile order) | `Tiles.swift:243`, `244` |
| Messages | `PeerViews.swift:558` (send) |
| Send / Drop | `DropView.swift:79` (clear note) |
| General › permissions | `SettingsView.swift:229`, `233` (status) |

Android phone:

| Screen | file:line |
|---|---|
| Every settings page | `Ui.kt:446` (switch of `SwitchRow`; 76 call sites), `Ui.kt:369` (`PageHead`; 2) |
| Appearance | `Ui.kt:329` (9 accent swatches) |
| Cursor | `Ui.kt:514` (4 layout slots) |
| Sliders (Cursor, Remote, Media) | `Ui.kt:494` (4 call sites) |
| Deck | `Deck.kt:988`, `1101`, `1689` |
| Tiles editor | `Tiles.kt:263`, `265`, `274`, `275` |
| Remote › TV trackpad | `PeerUi.kt:606-650` (gesture only) |

Android TV:

| Screen | file:line |
|---|---|
| Sound › Volume | `MainActivity.kt:374`, `376` |
| Connection status | `MainActivity.kt:63` (colour-only dot) |

## Fix lanes

| Lane | What | Where | Effort |
|---|---|---|---|
| A | Accessible names for the 25 sites; make `SwitchRow` a single toggle node by default; label `PageHead`, sliders, swatches, Deck/Tiles icon buttons; extend `SwitchRowSemanticsTest` to the default path | `Ui.kt`, `Deck.kt`, `Tiles.kt`, `PeerUi.kt`, iOS `HomeView/Pages/DeckView/Tiles/PeerViews/DropView/SettingsView`, TV `MainActivity.kt` | ~1 day + tests |
| B | Dynamic Type: semantic fonts in the iOS chrome, stop overriding `sizeCategory` (`DeckView.swift:842`), `heightIn` and wrapping Android labels, verify at fontScale 2.0 and iOS accessibility sizes | iOS UI, `Ui.kt`, `MainActivity.kt`, `BottomBar.kt` | ~2 days |
| C | Contrast tokens: `accentText` ≥4.5:1 on light, `faint` raised or non-text only, opaque tile sub-labels | `Ui.kt:87-93`, `Glass.swift:72-101`, tile faces | ~1 day |
| D | TV: content descriptions for volume, text state, focus pass | `android-tv/.../MainActivity.kt` | ~half day |
| E | 44/48 dp targets; Reduce Motion in the Deck tour | listed sites | ~half day |

Suggested order: A → C → B → D → E. A and C change what blind and low-vision users can use today; B needs a device pass.

## Not checked

- No screen reader, no Accessibility Inspector, no TalkBack, no VoiceOver, no device. Contrast was computed from token values, not sampled from rendered pixels.
- Web surfaces (`web/`, the shared HTML pages) were not audited beyond a glance; `web/app.js` has some ARIA (`web/app.js:361`), the popups have `aria-label`s (`shared/notifpop.html:16,33`).
- The Share and Broadcast extensions, notifications, and the Mac app (Electron UI) were out of scope for this round.
- Focus order, keyboard access on iPadOS, and RTL reading order were not audited.

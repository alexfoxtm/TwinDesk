# TwinDesk design rules

Read this whole file before you change anything a person sees. It says which design system each screen follows, the only spacing, radius and type values to use, and how to check the result. How to work through a change is in [the skill](.agents/skills/twindesk-design/SKILL.md).

A rule with a link comes from that page. A rule marked **ours** is our own choice, because no source we could read gives a number. Do not present an **ours** rule as Apple's or Google's.

## 1. One system per screen

| Surface | Code | System | Why |
|---|---|---|---|
| Mac windows | `mac/`, `shared/*.css`, `shared/ui-*.js` | Apple Human Interface Guidelines, macOS | Owner's decision in #225. It is a Mac window with a source-list sidebar, a toolbar and a Settings window. |
| Android phone and foldable | `android/` | Material 3, with One UI's reachable layout | Owner's decision in #226. It is built with Compose Material 3 and dynamic colour. |
| TwinDesk Web | `web/`, `android/app/src/main/assets/web/` | Material 3 | The code already draws the Android app: a bottom bar when narrow, a sidebar when wide, pill buttons, 52×32 switches. One layout serves phones and computers, so touch sizes win. |
| Android TV | `android-tv/` | Material for TV (Google's TV design guide) | It is an Android app used with a remote. It uses plain Views (Android 7 and later), so take the guide's layout and focus rules and do not add Compose for looks. |
| iPhone and iPad | `ios/` | Apple HIG, iOS | SwiftUI and system components. Use system text styles and metrics, not the numbers below. |

- `shared/` styles load only in the Mac windows. TwinDesk Web loads `web/app.css` and the two files in `android/app/src/main/assets/web/`. A change to a shared stylesheet is a Mac change.
- Never mix systems on one screen: no Material pill button in a Mac window, no Mac push button on Android.
- Brand, names, icons and the accent are the same everywhere. Metrics are not.
- Fluent, Carbon, Atlassian and Ant Design are references for the method (one scale, space before lines). They are not a source of components.

**Still the owner's decision (#293):** the Glass look, the accent swatches, the app font choice and the illustrated intro cards. Keep all four working. Do not remove, demote or extend them.

## 2. The scale

This block is the source of truth. `shared/test/design-tokens.js` reads it and fails when a stylesheet gains a value that is not here. Values are px on the Mac and the web, dp on Android (sp for type).

```tokens
mac.space 2 4 6 8 12 16 20 24 32 40 48 64
mac.radius 2 4 6 8 12 16 999
mac.font 10 11 12 13 15 17 22 26
material.space 2 4 8 12 16 20 24 32 40 48 64
material.radius 4 8 12 16 20 28 32 48 999
material.font 11 12 14 15 16 22 24 26 28 32 36 45 57
```

Where the numbers come from:

- **Space, both systems.** An 8 px base with 2, 4, 6, 12, 20, 24, 32, 40, 48 and 64 is [Atlassian's scale](https://atlassian.design/foundations/spacing/). [Carbon](https://carbondesignsystem.com/building-blocks/foundations/spacing/overview) has the same steps without 6 and 20, and [Ant Design](https://ant.design/docs/spec/layout/) also starts from 8. Apple publishes no spacing scale, so using this one on the Mac is **ours**.
- **Space, Material.** [Android uses an 8 dp grid, and 4 dp for icons, type and parts inside a component](https://developer.android.com/design/ui/mobile/guides/layout-and-content/grids-and-units). So 6 is not on the Material scale.
- **No 10 and no 14 (ours).** They were the two most used off-scale values before the clean-up of December 2026. [Fluent](https://fluent2.microsoft.design/layout) keeps 2, 6 and 10 only to pad its icons onto a 4 px grid. Choose 8 or 12, and 12 or 16.
- **Type, Mac.** [Apple's macOS text styles](https://developer.apple.com/design/human-interface-guidelines/typography). The default size is 13 and the minimum is 10.
- **Type, Material.** The [Material type scale](https://github.com/material-components/material-components-android/blob/master/docs/theming/Typography.md), plus 15 and 26, which are the app's own body and page title sizes (**ours**, see below).
- **Radius, Material.** The [Material shape scale](https://github.com/material-components/material-components-android/blob/master/docs/theming/Shape.md).
- **Radius, Mac (ours).** Apple gives no numbers. It asks that a custom part's corners are [concentric with its container's](https://developer.apple.com/design/human-interface-guidelines/toolbars).

## 3. Tokens

Use the name, not the number. On the Mac the names are in `shared/ui-tokens.css`, which every Mac window with a stylesheet loads first; on the web they are at the top of `web/app.css`. If no name fits, write the plain value from the scale and do not invent another name.

### Space: `--space-<px>` (Mac and web)

Android has the same steps in Kotlin (`Ui.kt`): `Space.s8`, `Radius.r20` and `TypeSize.s14`. `ThemeTokensTest` compares them with the block above. Android TV has them for plain Views in `Design.kt` (`px(Space.s8)`, `TypeSize.s16`, exists); `DesignTest` compares those.

| Token | Use it for |
|---|---|
| `--space-2` | A label and its hint. A badge's vertical padding. |
| `--space-4` | An icon and its short label. Vertical padding of a small control. |
| `--space-6` | Mac only: inside a dense control or row. |
| `--space-8` | Two controls side by side. A section title and its card. Tiles in a grid. |
| `--space-12` | The inset of a Mac card or row. Two cards in one section. |
| `--space-16` | The inset of a Material card or row. The page margin on a phone. |
| `--space-20` | An icon or picture and the text block beside it, in a hero. |
| `--space-24` | Two sections. The page margin on a wide window. |
| `--space-32`, `--space-40`, `--space-48`, `--space-64` | An empty state, a hero, the end of a page. |

`--page-gutter` exists on the Mac (`mac/control-layout.css`, 16 to 24 by window width). It is the only page margin there.

On the web they are declared in `web/app.css`. The remote (`android/app/src/main/assets/web/remote.css`) is a page of its own, also shown by the Android and iPhone apps, so it declares the same names again. `Remote.kt` and `ios/TwinDesk/UI/Pages.swift` add up its touchpad and voice typing heights: change the three together. A card without a title belongs to the section above it, so it follows at 12 and not at 24.

### Type

| Mac token | Size/line | Use it for |
|---|---|---|
| `--text-large-title` | 26/32 | Setup and first run only |
| `--text-title-1` | 22/26 | A page's own heading |
| `--text-title-2` | 17/22 | The device name in a hero, a sheet's title |
| `--text-title-3` | 15/20 | A title inside a page that is above card titles |
| `--text-headline` | 13/16 | A card or section title, the toolbar title, in semibold (Apple's table has bold) |
| `--text-body` | 13/16 | Rows, buttons, fields |
| `--text-callout` | 12/15 | A hint under a row |
| `--text-subheadline` | 11/14 | Sidebar group headings, badges, table headers |
| `--text-footnote` | 10/13 | A detail nobody needs in order to act |

Running text that wraps keeps the window's 1.4 line height (**ours**).

| Material role | Size/line | Web token | Android |
|---|---|---|---|
| Page title | 26/32 | `--head-size` | `headlineMedium` in `TwinTypography` |
| Card or dialog title | 22/28 | `--text-title` | `titleLarge` |
| Row label, body | 15/20 | `--base`, `--title-size` | `bodyLarge` in `TwinTypography` |
| Section title | 14 medium | `--text-section` | `titleSmall` |
| Button | 14 medium | `--text-button` | `labelLarge` |
| Hint | 12/16 | `--text-hint` | `bodyMedium` in `TwinTypography`, 12.5 sp |
| Tab bar label, badge | 12, 11 | `--text-label` (12) | `labelMedium`, `labelSmall` |

The web tokens are declared in `web/app.css` and hold the size only. A field a person types in on a phone is 16, because Safari on iPhone zooms the page into a smaller one.

The app's 26, 15 and 12.5 differ from Material's 28, 16 and 14. They are pinned by `ThemeTokensTest` and stay until the owner chooses otherwise. On Android read `MaterialTheme.typography`. Only where no role has the size, write `fontSize = TypeSize.s14`; never a number.

Weights are regular, medium, semibold and bold only ([Apple asks to avoid the light ones](https://developer.apple.com/design/human-interface-guidelines/typography)).

### Radius: `--r-<part>`

| Part | Mac | Web | Android |
|---|---|---|---|
| Thin bar, progress track | 2 (`--r-bar`) | `--r-bar` 4 | 4 dp |
| Badge, key cap, tag | 4 (`--r-mark`) | `--r-mark` 8 | `shapes.small` (8) |
| Button, field, menu item | 6 (`--r-control`) | `--r-btn` 999, `--r-field` 12 | Material defaults |
| Sidebar row, tile, thumbnail | 8 (`--r-row`) | `--r-row` 12, a large tile or a message `--r-tile` 20 | `shapes.medium` (12) |
| Card, note, banner | 12 (`--r-card`) | `--r-card` 16 | `shapes.large` (16), as `SettingsGroup` in `M3Ui.kt` |
| Sheet, popover, hero | 16 (`--r-sheet`) | hero and tab bar `--r-hero` 28, page sheet `--r-sheet` 32 | `shapes.extraLarge` (28) |
| Pill, switch, dot | 999 (`--r-pill`) or 50% | `--r-btn` 999 or 50% | `CircleShape` |

A part inside a padded container uses the next smaller step, so the corners look concentric (**ours**).

### Control sizes

| Surface | Rule |
|---|---|
| Mac | [28×28 by default and never under 20×20](https://developer.apple.com/design/human-interface-guidelines/accessibility). Sidebar row 28, card row at least 36, toolbar 52, switch 38×22 (the last three **ours**). |
| Android | [At least 48×48 dp to touch](https://developer.android.com/develop/ui/compose/accessibility/api-defaults). The drawing may be smaller; use `minimumInteractiveComponentSize`. |
| Web | 48 px to touch, as on Android: `--big-h` 48, `--row-min` 52, `--btn-h` 40 with 8 px of free space around it (**ours**). Segmented and small buttons (32), the swatches and the remote's keys are drawn smaller and get a larger touch area from a pseudo-element. For a pointer, [never under 24×24](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html). |
| TV | A focused control must be the most visible thing on the screen. Focus is white, the chosen option is blue (`res/drawable/button.xml`). |

[Apple suggests about 12 pt around a control with a visible edge and about 24 pt around one without](https://developer.apple.com/design/human-interface-guidelines/accessibility). Controls in one row group may sit 8 apart (**ours**).

### Colour

Use the variables in `mac/control.css` (`--text`, `--muted`, `--faint`, `--card`, `--control`, `--line`, `--accent`, `--good`, `--warn`, `--bad`), their namesakes in `web/app.css`, and `MaterialTheme.colorScheme` or `pal` on Android. Never write a new colour value in a component. The Mac accent is the system's (`AccentColor`); `shared/test/accent-literals.js` guards it.

[Text needs a contrast of 4.5:1, or 3:1 from 18 pt or in bold](https://developer.apple.com/design/human-interface-guidelines/accessibility). `--faint` does not reach that on a card, so use it for decoration and never for words a person must read. Never tell a state by colour alone.

## 4. Layout

**Align.** [Aligned items look related, and indented items look subordinate](https://developer.apple.com/design/human-interface-guidelines/layout). So:

- A page has one leading edge (the page margin) and a card has one (the card's inset: 12 on the Mac, 16 on Material). Every row, note, list and empty state in a card starts on that edge, dividers included.
- A section title starts on the same edge as the row text under it. An action at the end of the title row ends where the row's controls end (**ours**; Android's `SettingsGroup` already does this).
- Centre icons and controls on the row's first line of text, or on the row when it has one line. Align text left, never on its icon.
- Numbers that change or are compared use tabular figures and align to the end.
- Use logical properties (`padding-inline-start`), so Hebrew mirrors by itself.

**Group with space, then containers, then lines.** Space inside a group is always smaller than the space around it: label and hint 2, controls 8, cards in a section 12, sections 24. A pattern keeps the same gap everywhere it appears.

**Show rank.** [The most important item goes near the top and the leading side](https://developer.apple.com/design/human-interface-guidelines/layout). One title per page. [One prominent button per view, chosen by style and not by size](https://developer.apple.com/design/human-interface-guidelines/buttons), and never for a destructive action. Use one step of size or weight to separate two levels, not size, weight and colour together.

**Leave space empty.** Do not stretch a control or add a picture to fill a wide window. Cap the column instead: 980 on the Mac, 840 dp on Android, and running text at about 520 (**ours**, as the code does).

## 5. Window sizes

### Mac

- Minimum 760×520 (`mac/window-bounds.js`), first size 960×650. The Settings window is 760×600 and does not resize. Every page must work at the minimum size with nothing cut, in English and in German.
- Use one narrow breakpoint: 900 px. Below it, side-by-side cards stack and a row's controls may wrap under its text. A `max-width` under 760 never applies in a main window.
- The sidebar is 220 wide, can be dragged, and hides with ⌃⌘S. [Apple suggests hiding it when the window gets small](https://developer.apple.com/design/human-interface-guidelines/sidebars); we do not do that today, and adding it is a behaviour change.
- [Keep at most three groups in the toolbar](https://developer.apple.com/design/human-interface-guidelines/toolbars). Put nothing important at the bottom of the sidebar or window.
- *Bigger text* zooms the page by 1.15 and leaves the media queries alone, so check it at the minimum size.

### Android and web

[The width classes](https://developer.android.com/develop/ui/compose/layouts/adaptive/use-window-size-classes):

| Class | Width | Android today | Web |
|---|---|---|---|
| Compact | under 600 | Bottom bar | Bottom bar, margin 16 |
| Medium | 600 to 839 | Sidebar and detail (height 480 and up) | Bottom bar until 760 today, then the sidebar |
| Expanded | 840 to 1199 | Sidebar and detail, page capped at 840 | Sidebar, margin 24 |
| Large | 1200 and up | As expanded | As expanded, column centred |

- Decide by the window, never by the device or its orientation. Folds are in [the mobile layout notes](docs/architecture.md#mobile-layout).
- The web's switch at 760 is a layout decision of its own. New web media queries use 600, 840 and 1200.
- In a compact width a segmented control goes under its label, not beside it, and may scroll or become a list. It never covers text.
- The web page must work at 320 wide.

### TV

Design at 960×540 dp. [Keep everything that matters 48 dp from the sides and 27 dp from the top and bottom](https://developer.android.com/design/ui/tv/guides/styles/layouts). Backgrounds go to the edge. Type is 15 sp at the least (**ours**). In the code the margins are `SafeArea.SIDES` (48) and `SafeArea.TOP_BOTTOM` (32), and buttons take `@dimen/button_radius` (12).

## 6. Optical exceptions

These may leave the scale:

- 1 px hairlines and the 1 px nudges that go with them.
- Shapes inside an icon or an SVG.
- Drawings of devices: bezels, stands, notches, wallpapers, the feature art.
- Space kept clear for something the system draws: the traffic lights (78 px), safe areas, a hinge.
- A pairing code or an emoji shown as a picture.
- A ring, thumb or knob whose size follows from its parent: write it as `calc()` from the parent.

Say why on the same line, and the test leaves that line out: `/* optical: clear of the traffic lights */`. "It looked better" is not a reason; [adjust within the scale first](https://atlassian.design/foundations/spacing/).

## 7. From old values to the scale

Start from the value's job. When two answers are given, the first is inside a component and the second is between components.

| Old | Mac | Web and Android |
|---|---|---|
| Space 3, 3.5 | 4 (2 between a label and its hint) | 4 |
| 5 | 4 / 6 | 4 |
| 6 | 6 | 4 / 8 |
| 6.5, 7 | 6 / 8 | 8 |
| 9, 10 | 8 / 12 | 8 / 12 |
| 11, 13 | 12 | 12 |
| 14, 15 | 12 / 16 | 16 (12 in a small button) |
| 17, 18 | 16 | 16 |
| 22, 26, 28 | 24 (20 beside a picture) | 24 |
| 30, 36, 38 | 32 / 40 | 32 / 40 |
| Radius 3 | 2 for a bar, 4 for a mark | 4 |
| 5, 7 | 4 for a mark, 6 for a control, 8 for a row | 8 |
| 9, 10, 11 | 8 for a tile, 12 for a card | 12 |
| 13, 14, 15 | 12 for a card, 16 for a sheet | 12 / 16 |
| 17, 18, 20, 22 | 16 | 16 for a card, 20 for a large tile |
| 24, 26, 28 | 16 | 28 |
| 99, or half the height | 999 | 999 |
| Type 8.5, 9, 9.5 | 10, or 11 if a person must read it (under Apple's minimum today) | 11 |
| 10.5 | 11 | 11 |
| 11.5, 12.5 | 12 | 12 (Android's `bodyMedium` keeps 12.5) |
| 13.5, 14, 14.5 | 13 | 14 |
| 13 | 13 | 12 for a hint, 14 for a button |
| 16, 17, 18 | 15 for a title, 17 for a hero | 16 |
| 19, 20, 21, 24 | 22 | 22 (24 stays) |
| 28, 30, 34, 40, 44 | An optical exception | 28, 32, 36 or 45 |

## 8. Checks

- `node shared/test/design-tokens.js` counts off-scale values in every stylesheet. A count may only go down. After a clean-up run it with `--update`; `--list <file>` shows what is left. It does not read inline styles in HTML and JavaScript, Kotlin or Swift, so check those by eye.
- `node mac/dev/ui-visual-check.js --out <folder outside the repo>` draws the real Mac windows and web pages at the normal and the minimum size, light and dark, and reports overflow and cut controls. `--lang de` draws the Mac windows in German, the longest catalog. Look at the pictures too.
- These tests pin values on purpose. Change one only together with the design it protects: `mac-hig-sidebar-rezume.js` (28 px device row, 20 px glyph), `mac-sidebar-hidden.js` (78 px inset), `mac-focus-ring.js` (2 px ring), `ui-files-focus.js` (3 px ring), `ui-away.js` (7 px dot, 13 px ring, 24 px dash), `ui-media.js` (11 px day separator), and Android's `ThemeTokensTest`.

## 9. Sources

Read in December 2026: Apple HIG [Layout](https://developer.apple.com/design/human-interface-guidelines/layout), Typography, Materials, Sidebars, Toolbars, Buttons, Windows, Accessibility, Lists and tables, Designing for macOS; the Android, Material Components, Fluent 2, Carbon, Atlassian, Ant Design and WCAG pages linked above.

[m3.material.io](https://m3.material.io/foundations/layout/canonical-examples/overview) needs JavaScript and could not be read. The Material numbers come from Google's developer.android.com pages and the Material Components repository instead. The page margins 16 and 24 are therefore **ours**, not quoted from Material.

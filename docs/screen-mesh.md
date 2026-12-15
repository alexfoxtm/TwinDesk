# Screen sharing in the mesh

Status: design, slices (a) to (e). Builds on `docs/mesh.md` (selected device, pooled features,
shared layout in `shared/layout.js`). Protocol v1 stays; everything here is additive.

## Problem

Before Multi-device screen sharing, the Share screen page followed the selected device and showed one
display of this computer to one peer. The Mac used one virtual display for Extend (`mac/displays.js`). With several devices connected at once, each device may want a different picture:
the Mac gets display 2, the phone gets a new virtual display, a tablet gets nothing.

## Goals

1. **Who gets which screen.** For each connected target device the page offers one choice: nothing, a
   real display of this computer (shown as a mirror of that display), a new virtual display (an
   extended desktop), or a mirror of the whole set. Several targets at once, each with its own WebRTC
   link. No global "the" screen-share state.
2. **Display model.** Every device reports its displays: `{ id, name, x, y, w, h, scale, primary }`
   in its own physical pixels, positions relative to the primary display's top-left (so negative x and
   y are normal). The page draws them as boxes arranged as the OS arranges them. A virtual display is placed left, right, above or below an existing box, aligned to an
   edge, and never overlaps another box.
3. **Compatibility.** A device that knows nothing about this keeps the one-to-one behaviour. New
   messages are new types; new fields are optional. The Mac keeps working with older peers.

## Model (shared/screen-mesh.js, pure, tested)

- **Display**: `{ id: string, name: string, x, y, w, h, scale, primary }`. Integers for `x, y, w, h`
  within ±32768 (a 3-monitor PC with one at x = -1920 is valid), `w, h` ≥ 16, at most 8 displays per
  device. `scale` a number in (0, 4]. Untrusted input is normalised, bad entries dropped.
- **Arrangement**: `arrange(displays, box)` maps the union bounding box into a view of `box` pixels
  (uniform scale, origin at the minimum x and y). Returns one rectangle per display for the page.
- **Placement of a new virtual display**: `place(displays, anchorId, side, size)` returns
  `{ x, y, w, h }` for the new display on `side` (left | right | top | bottom) of the anchor, aligned to
  the anchor's near edge (top edge for left/right, left edge for top/bottom) like the OS does by default.
  It returns null when the spot overlaps an existing display (the page then shows the error).
  `nudge` moves a display along its edge by an offset and is validated the same way.
- **Stream table** (per target): `{ [deviceId]: { mode, displayId?, size? } }` where `mode` is one of
  `none`, `mirror` (a real display, `displayId` required), `virtual` (new display, `size` = [w, h], at
  most `VIRTUAL_LIMIT` = 1 per computer for this stream choice), and `all` (the mirror of the whole
  arrangement, no `displayId`). `setChoice(table, deviceId, choice, knownIds)` validates the choice
  against the displays this computer reports and against the set of connected devices.
  `streams(table, knownIds)` returns the active streams in deterministic order, dropping targets that
  are no longer connected. A target with no stream is not contacted at all.
- Which device owns which display on the *receiving* side is not decided here: the receiver shows the
  stream in its own window per source device (the existing viewer), keyed by the sender's device id.

## Wire additions (optional, additive)

- `hello`/`welcome` may carry `displays: [ ... ]` (this device's display model, same shape as above,
  max 8). A peer that sends none is a legacy peer: no display model, and it can only be a mirror
  target for the default display (today's behaviour).
- `screen.want { mode, displayId?, size? }` from the viewer to the sharer, per link: the viewer's
  choice for this link. Legacy sharers ignore unknown types.
- `screen.stream` / `screen.stop` as today, one WebRTC session per link, keyed by the device pair.
- Display changes are sent as `displays {displays}` when they change (plug, unplug, rotate).

## Slices

- (a) This document.
- (b) `shared/screen-mesh.js` + `shared/test/screen-mesh.js`: display normalisation, arrange, place,
  overlap, the stream table. Covers this PC with three monitors (0,0 2560×1440 primary, two at x = -1920).
- Mac: `mac/displays.js` reports the same model and `mac/stream.js` honours `screen.want`.
- Android: receiving side only (it shows a stream per source device); no display model needed.

## The sharing map (Share screen page, Multi-device)

`shared/ui-sharemap.js` shows Mirror and Extend in one card, with a display or size picker and tiles for
the remaining screens. Connected devices have assignment cards. Paired devices that are offline keep
their Wake action. Dragging a screen onto a device, or selecting a screen and then the device, sets
its own entry through `setStreamTarget`. The bar
lists every active share and can stop all of them.

The Mac can resize added displays from Virtual displays. It retires the old capture and input
grant before re-creating the display for that slot. Up to four added displays can be assigned alongside
the existing Extend display.

## Receive screen over TwinDesk Network

On iPhone and iPad, opening the viewer explicitly accepts video on the connected Mac's
session. The Mac must be sharing or allow the viewer to start it. The same rule applies
in Direct and to each Mesh target, including an unselected iOS device. The viewer offers
the Mac's available Mirror or Extend modes and local scaling. With bilateral `esi` and
the Mac's live input grant, the viewer also offers Touch or Touchpad, the keyboard and
Displays & desktops. Direct can list physical displays even when Spaces is unavailable.
Mesh keeps its per-viewer targets and ownership checks. Sound stays off.
An older Mac gets an update hint. A 20-second wait for the relay or first frame ends
with a visible error and withdraws acceptance. See [protocol.md](protocol.md).

## Extend on a phone or tablet (Mac, slot 0)

TwinDesk's own virtual display (slot 0, Extend's) takes the shape of the device that views it, so the
picture fills the device with no bars while the Mac's real screens keep their resolution, arrangement
and windows. One display for TwinDesk: among the phones and tablets viewing slot 0, the one used last (its
latest pane, or the one that came onto slot 0 last) shapes it, and the others show the same picture filled,
with pan (`mac/mesh/stream.js` `shapeSlot0`, `mac/mesh/test/streams.test.js`). A viewer is on slot 0 while its
viewer is open, its share runs (not stopped from its toolbar, not Off for it, not waiting for Wi-Fi on
Bluetooth) and the display it gets is slot 0, however it got there: its own Extend, As set above while the
shared display is slot 0, or the Mac's menu's Mirror TwinDesk (virtual). Coming onto slot 0 any of these ways,
starting its share again there, or getting back onto Wi-Fi, makes it the device used last. Each viewer's last
pane is kept, also while it is shown a real display, so it applies as soon as that viewer is on slot 0 again.
When the device that shaped it leaves, stops its share, moves to Bluetooth or moves to another display, the
slot 0 viewer used most recently shapes it. A viewer on a real display or an app display, or a stopped one,
never shapes it, even when it rotates. Before slot 0 is made, only a viewer going there (its
own Extend, or the shared display under global Extend) gives the shape it is made in; a slot 0 made by another
hold (TwinDesk Web's picker, an app) starts at the configured size. With nobody on slot 0 it keeps its shape while the
device that gave it stays connected, and takes the configured size once that device has gone (or the owner
gives it an app display).

- **Size** (`shared/slot-shape.js`, `shared/test/slot-shape.js`): from the pane the viewer reports in
  `screen.policy {width, height}` (device pixels). The pane's aspect ratio, 2x HiDPI (its pixels at half
  are the points), a long side of at least 800 pt (macOS keeps a virtual display at 2x only then, so a
  narrow cover screen is scaled up whole), even sizes, at most 2160 pt on the long side. A pane past 4:1
  keeps 4:1. The old one-side floor (480 x 360 pt) is gone: it turned a 466 pt cover into a different
  shape.
- **Reshape in place** (`mac-helper/.../VirtualDisplayReshape.swift`, `mac-helper/test/virtual-display-reshape.swift`,
  `mac/test/displays-reshape.js`): slot 0 is made with a square maximum-pixel envelope (at least
  4320 px, 1.5x the first size, at most 8192 px) that holds every phone and tablet shape in both
  orientations. A new shape for a live slot 0 is `createDisplay {reshape: true}`: the helper applies the
  new modes to the same display, which keeps its id and the windows on it. The reply says
  `reshaped: true` only when macOS then shows the asked mode (width, height and pixel scale). macOS may
  show it a while after the switch: the helper reads it back for up to 2 s, as long as it waits for the mode
  to be listed, and answers as soon as it shows. When macOS refuses the new modes, the asked mode never
  appears (2 s), a display configuration call fails (begin, configure or complete; a configure error cancels
  the configuration, whatever mode macOS then shows), macOS shows another mode, or the new size does not
  fit, the helper makes the display again as before and logs why. Every slot 0 reply carries `modeApplied`; the Mac keeps the size as done only when it is
  true, so the next apply asks for it again.
- **Capture recovery** (`mac/stream.js`, `mac/mesh/stream.js`): a reshape restarts the stream at the new
  size using the same healthy capture window. If its page is loading, the newest session waits for it
  before sending the start message. A killed renderer or failed page load retires that window. While the
  share is still requested, the retry loads `capture.html` in a fresh window. The Mac popup likewise
  retries a failed `hud.html` load in a fresh window and replays a killed visible popup once.
- **Capability**: the Mac sends `extendFill: true` in `screen.state`. A viewer that sees it may send its
  new pane while sharing (rotation, fold, Split View). An older Mac does not send it, and the viewer
  keeps holding its size during a fold, as before.
- **Start in Extend** (`ios/TwinDesk/Core/ScreenStart.swift`, `android/.../ExtendShape.kt`): a phone or
  tablet viewer that opens a Mac's screen asks for Extend when the Mac sends `extendFill` and offers
  Extend. A real display picked earlier, which the Mac names in `screen.state` (any display but the main
  one: Mirror alone names the main display), is sent back as build 118 did; otherwise the viewer's own last
  Mirror or Extend tap (`screen.mode`, saved on the device) wins, and in Multi-device an explicit display
  pick for that device wins on the Mac. An older Mac starts exactly as with build 118 (the display it
  names, else Mirror), whatever the viewer saved with a newer Mac. Picking Extend sends the current pane
  again, so a pane measured while shown a real display reaches slot 0. While extending, the iPad, the Duo and the Fold send each new pane (debounced) so slot 0 follows
  rotation, a fold and Split View; on an older Mac the iPad keeps sending its landscape screen size.
- **Slot 0 is the phone's** (`mac/displays.js` `phoneOnSlot0`, `mac/test/slot-guard.js`): while a phone
  or tablet viewer shows slot 0, other users do not take it. Apps › Open on a virtual display opens on the
  shared screen instead (no new `apps-open` hold), and Move windows parks a window past the screens' edge
  instead of on slot 0. A PC's Mac apps (Apps tab or ReZume) are placed on the display that PC's picture
  comes from (its own Multi-device choice, else the shared display) and found there, whichever device is
  selected (the Apps route stays with that PC), but not on slot 0 while a phone shows it: there they stay
  where they open. When that PC's own display changes, the app windows it has open are withdrawn as its
  capture restarts, ahead of the new picture's offer, and windows looked up meanwhile are not sent; the next
  look opens them on the new display, so a window already open never shows a crop of the new picture. Where a window goes is read as it is placed, so a phone that opens slot 0 during ReZume's
  window lookup gets nothing. A ReZume window whose place here was on slot 0 goes back to the main display
  instead while a phone shows slot 0 (its copy closed, ReZume stopped, the PC gone). While a phone shows slot 0 the
  whole window is kept inside a real display's work area (the main display's, else another's: a Mac
  without a monitor of its own has slot 0 as its main display), and one that fits on none stays where it is. Nothing already on
  slot 0 is moved off it. Only
  a phone's own pane reshapes it: a computer's viewer never does, and Web Extend works only while sharing
  is off. In Multi-device an unselected device on slot 0 gets `extendFill` in its own `screen.state` and
  shapes it under the same rule, a viewer's own Extend pick views slot 0 even when another device already
  does (the owner's assignments from this Mac keep the one-virtual-display limit), and viewing slot 0 never
  grants input or changes another device's assignment. A new shape reaches slot 0 while anything holds it,
  not only in the shared Extend mode.
- **Not done: corner placement.** The helper does not arrange displays, so slot 0 sits where macOS puts
  it (macOS remembers the arrangement per slot). The Mac's own mouse and keyboard still win over a
  phone's input (local-input preemption is unchanged).
- **Mirror and a second device** (`ExtendShape.viewScale`, `ScreenStart.viewScale`): when the picture
  is not the pane's shape (Mirror of a real screen, or slot 0 shaped by the device used last), the
  viewer fills the pane with no bars and pans to show the rest. Fill, Fit and Actual size are one tap
  away while sharing a Mac's screen: in the iOS bar, and on Android's one-row toolbar (Fill, Fit, 100%)
  when the pane has room for them, otherwise in View options (More when View options is not there). The
  choice is saved on the device (`screen.viewScale`); an app that sends no `viewScale` keeps viewer.js's Fit.
  Android's Screen page can also keep the presets off that row (`screen.bar.presets`, on by default).
- **The viewer's pointer overlay** (`shared/viewer-pointer.js`, `viewer.js`, `mac/pointer-feed.js`): while a
  phone or tablet viewer says its picture fills the screen (`screen.policy full`), the Mac sends its
  pointer as pointer-only `screen.state` updates, normalized to the display that viewer is shown (20 a
  second, and only when it moved). The viewer draws it at that place in the drawn picture, zoom and pan
  included; a pointer outside the picture (on another display) or none draws nothing, as before. `map`
  is pure and tested: inside the frame, outside it, and a missing position. An app that does not know
  the field ignores it.
- **Android's Mac viewer toolbar** (`MacViewerToolbar.kt`, `ViewerQuickTools.kt`, mounted by
  `ViewerBarOverlay`): one row, never two, as wide as the pane allows less 10 dp each side (no 520 dp cap).
  In order: the host's name (it keeps 126 dp before a quick tool goes on the row, and gives up width
  before any button), Fill / Fit / 100%, previous / next desktop, Displays & desktops, View options,
  Keyboard, More, Close. Each group of quick tools goes on the row whole while it fits, measured with the
  phone's font size and language; what does not fit goes into a menu already on the bar, never another
  button: the presets into View options (More without it), previous / next desktop into More (into the
  Displays & desktops menu when the Dock is not in use). On the Galaxy Z Fold unfolded (752 dp) all of
  them fit in English; on its cover (360 dp) the row holds the name and the five buttons. Buttons stay
  48 dp, and the bar is a surface: a touch on its padding, the name or a divider stops at the bar
  instead of reaching the picture under it, while its buttons still act. A desktop note under the
  bar is as wide as the bar. The Screen page's Viewer controls card has
  one switch per group (`screen.bar.presets`, `screen.bar.desktops`, both on when nothing is saved): a
  group switched off goes to that same menu, exactly as one that did not fit, and the other group can
  take the room it frees. The switches only narrow the row; the viewer's own gates still decide what
  exists.
- **The keyboard after a tap in a Mac text field** (`mac/input.js` `textFocus`, mac-helper `TextFocus.swift`,
  `ios/TwinDesk/Core/TextFocus.swift`): after injecting a tap the Mac waits 150 ms, asks its helper whether
  a text field is focused (by its accessibility role only, never its text) and sends that viewer
  `screen.textFocus {secure}`. Android asks after every primary release and opens its keyboard. On iOS the
  viewer page marks a deliberate tap or primary mouse click on release (`tap`, only when the app's opts ask with `tapMark`; never a
  drag or a cancellation). An iPhone or iPad numbers it (`focus` on that in.mu) only while it may control
  this Mac's screen in front of the person with no hardware keyboard; the Mac echoes the number. The answer
  for the latest tap, on the same link, computer, input grant and showing capture, within 2.5 s, opens the
  device's own keyboard (KeyProxy) at once, once; one not yet on screen when a newer press comes is dropped,
  and a lost picture drops the tap waited on, also when the same picture plays again.
  Hiding the keyboard cancels any earlier tap’s pending reply. A fresh tap in an editor can open it again.
  A tap outside the field closes it, as on Android: the viewer's numbered release also says `focusMiss`, the
  Mac numbers that release for its helper (`probe`) and tells the helper where the tap landed on that
  display, and the helper hit-tests it (roles, subroles, frames and element identity only), only when its
  injector really allocated and posted that release (not one dropped during Mission Control's overview, a
  window grab, a nil mouse event, or for a stale display or grant). In the focused field, or in a field
  taking focus, is a field; so is a container or label of that same window inside the focused field's frame
  (an app that hit-tests only to a container, a placeholder, an editor typing through a hidden input). A
  search field's own clear button stays in that field. A button, link, menu, splitter or other control
  (also one laid over the field), a group in another window, blank space while the app keeps its last field
  focused, or a focused element that is not a field, is a miss, answered
  `screen.textFocus {focus, editable: false, secure}` (`secure` is the focused field's; a field whose
  subrole can't be read counts as secure). A miss for the latest tap, under the same rules, closes a
  keyboard a Mac answer opened, once; one opened with the Keyboard button stays. Whenever Accessibility
  can't tell (no permission, a failed hit test, a missing or unreadable role, parent, focus or field frame,
  AXUnknown that is not a confirmed secure field, a walk that cannot name the editor's window, or one
  deeper than 32 levels) nothing is sent, the keyboard stays, and secure is left as it was. Direct and
  Mesh also send nothing when the live display mapping (id, origin or size, including an origin move that
  keeps the id and pixel size) no longer matches the release, before the helper lookup and again before the
  reply; the peer, grant and capture checks stay. Drags,
  scrolls, an older tap's late miss, and an answer that comes once the next touch began also change nothing (the page tells the
  app at the touch, `viewer.touch`, as a touch tap's press and release are sent only at the lift). Android and
  older iPhones never send `focusMiss`, so a hint to them still always means a field; a newer iPhone and an
  older Mac keep the earlier behaviour (no miss, the keyboard stays).
  A physical mouse click tolerates up to three CSS pixels of movement. A drag that returns to its
  starting point and a cancelled press both release without a focus request. The Mac asks only
  after input it accepted and injected (Direct: the current authenticated peer with Receive input on;
  Multi-device: the stream's input grant and owner), so a view-only viewer never gets the hint, and a grant
  gone before the answer drops it.
- **The viewer's keyboard** (iOS, `NativeKeyboard` in `TextFocus.swift`, `Screen.applyKeyboard`): the Keyboard
  button is there only while this viewer's picture shows and it may control the Mac. The keyboard types only
  into the picture it was opened for: Stop, sharing off, a lost picture, Receive input off, a new grant or
  link closes it, and a key press after that is not sent (a key still held is released, only to the link
  and grant its press went to and not once Receive input went off; the Mac releases those keys itself). On an iPhone or iPad, any press may
  move the Mac's focus, so the keyboard turns secure (no suggestions, nothing learned, no third-party
  keyboard) at once, or when next opened by hand, also for keys typed before the Mac answers, and turns back
  only when the Mac confirms the latest tap's field is not a password field. A tap the Mac never answers
  (plain text, an older Mac) leaves it secure, also after hiding it, Stop or the answer's time passing. A tap
  in the picture keeps the software keyboard up: the page's web view may not take it from KeyProxy at the
  touch (`PageWebView` in `Web.swift`), so it turns secure without hiding and typing goes on. A character
  no US key types (another alphabet, an accent, CJK, an emoji) goes as `in.text` under the same scope and
  grant, and the Mac's helper types it as it is by its unicode string (`Inject.type`); text keeps no
  modifiers. The page's own input (pointer, the page's hardware keys) is unchanged.

## Dock (Android and iOS viewers of a Mac)

A macOS-like Dock replaces the Displays & desktops sheet (`android/.../Dock.kt` and `DockModel.kt`,
`ios/TwinDesk/UI/Dock.swift` and `Core/DockModel.swift`).

- **Items** (`DockModel.items`, a pure function of the Mac's desktop catalog and the app windows): with
  several displays, one tile per display first (main, virtual, or an unstarted virtual slot), then a
  divider; then one tile per desktop of the display this viewer shows, numbered, with a dot under the
  current one. A tap on a display switches the picture to it; a tap on a desktop switches the Mac to it
  (the same requests the sheet made). Every display the Mac lists (in Multi-device its whole picker list:
  the real displays, the offered app-display slots and the slot 0 being viewed) and at most 64 desktops;
  it scrolls sideways, and a trailing … says the Mac has more desktops than listed. Per-app window tiles come last, only for a
  viewer that shows single app windows; no viewer does yet, so the DockModel item list is displays and desktops only,
  while the Apps row above the groups is a separate list of the Mac's applications.
- **Look (Android)**: one centered floating dark translucent surface along the bottom, holding two captioned groups with their icons, Displays and Desktops. They sit side by side when the pane has the room (6 displays and 6 desktops fit at 680, 700 and 752 dp) and stack on the cover. Every tile keeps a 48 dp hit target around a smaller-looking pill: an unselected one is quiet, and the current one is accent-filled with a dot under it, so the mark is a shape as well as a colour. Each group scrolls independently, starts at its current item, keeps that item in view when the pane is resized, and rests on whole tiles: a row that fits wraps to its tiles' natural width, and an overflowing row shows a whole number of tiles with equal margins, a fade and a chevron on the side that goes on. The equal margins are real layout and the fade lives in them, never over a tile (below a 12 dp margin, compared in the same whole pixels the layout rounds to, the chevron is left out). An accessibility page is a viewport, not a whole pitch, so a row that comes to rest mid-tile moves on to the nearest whole tile; a manual scroll is never pulled back to the current item. The fade never adds height to the Dock. A short group is centered, the groups show every item, and a trailing More says the Mac lists more desktops than the Dock holds. `DockModel.groups` splits the items for this, `DockModel.rowWindow` sizes each row, and its captions are localized. An offered virtual display shows a plus and an explanatory label; only the tile whose switch is in flight shows a spinner.
  Above both groups, when this Mac offers apps, is one Apps row of real app icons on a single subtle separator: a whole 48 dp cell per app, with the app's own icon (no generic square behind it) or, for a missing or unusable icon, its first whole grapheme. A small dot marks a running app and a wider bar the front one, so the two read by shape. Each cell's accessible label is the app's name with a localized Open or Switch action and its running or current state. The row scrolls on its own with the groups' whole-cell rest and their fade and chevron on whichever side goes on; an overflowing row reserves a cue gutter, so the chevron stays visible even where whole-cell margins are narrow, and its fade never sits over a cell. A refreshed row updates in place, so nothing moves under a finger. Every cell is a 48 dp target reachable by touch, by Tab and the D-pad with a visible focus ring, and by Enter, Space or the center key; all three paths share one guarded action. Icons arriving never move the Displays or Desktops groups: the surface keeps the pane's width and the row sits above them. A tap is sent through the client before the Dock closes, a refused activation leaves it open, and a tap retained from a row that has gone does nothing. The Dock asks for apps when it opens and withdraws them when it closes, is disposed, the viewer pauses or stops; it never polls in the background. A pane too short for it keeps the two switch groups and omits the row: the groups are measured first at the current font scale, and the row is admitted only if their full height plus the row still fits.
- **Look (iOS)**: one horizontal row of 52-point tiles with a divider, scrolling to the current desktop, and a dot under the current item (`ios/TwinDesk/UI/Dock.swift`).
- **Overlay**: it never takes room from the picture, never letterboxes it and never changes the viewer
  size the Mac gets. On iOS, touches on the picture outside the toolbar and Dock handle reach the
  picture while the Dock is hidden. At an active Duo hinge, viewer hits stay in their pane and the
  crease stays clear. On Android, the Dock blocks taps in its own pane and in the separate Fold
  picture pane until Compose removes the animated content, even when dismissal interrupts opening.
  Closing disables picks immediately. Once the Dock is gone, normal picture input returns.
- **Showing and hiding** (`DockModel.Visibility`): hidden by default. A small handle at the bottom shows
  it on a tap or on an upward swipe that starts on the handle; the bar's Displays & desktops button opens
  it too. It hides 3 s after the last touch on it, right after a pick, or on a tap outside it, and its
  Apps row is withdrawn at once on any of those (also when the outside tap comes from the separate
  picture pane), on a pause, a stop or disposal. A resume before the next frame re-evaluates it, so a
  Dock that is still open, resumed and measured to fit gets one fresh list rather than staying empty.
  Touches on
  it, and that outside tap, never reach the Mac. On Android, previous / next desktop are on the
  toolbar's row only when they fit and `screen.bar.desktops` is on. Otherwise they wait in the same
  menu as when they do not fit: More while the Dock is in use, even when they would fit, or Displays &
  desktops without it. Mirror and Extend move into View options while the Dock is in use, so the Galaxy
  Z Fold cover (360 dp) keeps one row. On iOS they stay in the bar.
- **No pictures**: tiles are numbers and a display glyph. The desktop stills the sheet showed are gone
  on both sides: no `screen.preview.want` or `screen.preview`, no helper `displayShot`
  (`shared/test/no-desktop-pictures.js`).

## Out of scope for the original design

The phone as a monitor, editing the arrangement from the phone, and drag-to-reposition of an existing display's real position
(the OS owns real displays; only virtual ones are placed by TwinDesk).

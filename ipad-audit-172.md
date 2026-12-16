# iPad audit: TwinDesk 3.3.4 (172) on MJ iPad

- Source audited: `8bc38b07` (build 172: the `9db270e0` bump is an ancestor).
- Device: MJ iPad, iPad Pro 13-inch (M5) (iPad17,3), iPadOS 27.3 (24C65), connected.
- Installed: TwinDesk `io.github.alexfoxtm.twindesk.ios` 3.3.4 (172) (`devicectl device info apps`).
- 172 IPA artifact inspected read-only: `DTSDKName iphoneos27.2`, Xcode 27.2 (2720), `UIDeviceFamily` 1,2.
- Method: static source audit plus the built IPA's Info.plist and read-only `devicectl` queries.
  The app was not installed, launched or driven; no screen input was sent. Runtime claims are
  marked "needs device check".

Verdicts are per check: SUPPORTED, BROKEN, or MISSING.

## Multitasking

| ID | Check | Verdict | Evidence |
|---|---|---|---|
| MT-1 | Participates in Slide Over, Split View, Stage Manager resizing | SUPPORTED | No `UIRequiresFullScreen` anywhere: `ios/TwinDesk/Info.plist` (whole file) and the 172 IPA. iPad declares all four orientations (`ios/TwinDesk/Info.plist:116-122`). TN3192's three requirements (launch screen, all orientations, no `UIRequiresFullScreen`) are met. |
| MT-2 | Explicit scene manifest, multiple windows | MISSING (single window) | No `UIApplicationSceneManifest` in `ios/TwinDesk/Info.plist` or the 172 IPA. The app uses SwiftUI App lifecycle (`ios/TwinDesk/App/TwinDeskApp.swift:24-42`), which is scene-based at runtime and is expected to launch on iPadOS 27, but with no manifest there is one scene: no second window from the Dock or Stage Manager. Supporting multiple scenes is optional to Apple, so this is a feature gap, not a launch bug. |
| MT-3 | Launch storyboard / launch screen | SUPPORTED | `UILaunchScreen` dictionary (`ios/TwinDesk/Info.plist:99-103`), present in the 172 IPA. No storyboard is needed; TN3192 accepts a launch screen. |
| MT-4 | Split View focus change does not disturb the session | BROKEN (low) | `.inactive` calls `Core.outOfFocus()` (`ios/TwinDesk/App/TwinDeskApp.swift:53-58`), which after 1.5 s can move the session onto Bluetooth (`ios/TwinDesk/Core/Core.swift:410-423`) while the app is visible in Split View. Active screen/files/camera/mic work is protected by `networkBusy` (`Core.swift:391-396`); an idle window in Split View can still migrate to BLE. Discovery also slows (`Core.swift:115`). Needs device check. |

## Stage Manager

| ID | Check | Verdict | Evidence |
|---|---|---|---|
| SM-1 | Layout adapts to arbitrary window sizes | SUPPORTED | Size-class switch between the iPad split view and the phone tab layout (`ios/TwinDesk/UI/RootView.swift:239-244`); content breakpoints (`ios/TwinDesk/UI/Glass.swift:495`, `470`-area `PageScroll`), `PageWidth` (`Glass.swift:521-530`); search field moves to the toolbar in compact height (`ios/TwinDesk/UI/SearchView.swift:212`, `240-248`). |
| SM-2 | Orientation forcing in a resizable window | BROKEN (medium, needs device check) | `Orientation.request` sets `mask` before asking and discards the geometry request's error (`ios/TwinDesk/UI/Pages.swift:625-633`, error handler `{ _ in }` at 630). The Deck waits up to 1.5 s for a turn (`ios/TwinDesk/UI/DeckView.swift:313-325`), the gamepad forces landscape (`Pages.swift:551`), and viewer auto-rotate off locks to `interfaceOrientation`, not window shape (`Pages.swift:611`, `193`). In an iPadOS 26+ resizable scene the request is not guaranteed to be honoured, leaving a narrowed mask and a stalled deck. |
| SM-3 | Window frame handling | BROKEN (low, risk) | `Orientation.relayout` assigns `UIWindow` and modal view frames directly, three times per request (`ios/TwinDesk/UI/Pages.swift:647-663`), and runs on every foreground via `reapply` (`TwinDeskApp.swift:52`, `Pages.swift:636-638`). This bypasses the scene's window management in Stage Manager. |
| SM-4 | Toolbar leading space shared with iPadOS 26 window controls | BROKEN (low, visual) | The sidebar's brand header is a `navigationBarLeading` toolbar item (`ios/TwinDesk/UI/RootView.swift:459-469`, applied at `489`) where windowed iPad puts the close/minimize controls. Needs a screenshot to confirm crowding. |
| SM-5 | Second window in Stage Manager | MISSING | Same as MT-2. |

## Rotation and size-class transitions

| ID | Check | Verdict | Evidence |
|---|---|---|---|
| RS-1 | Rotation support and dynamic mask | SUPPORTED | iPad plist has all four orientations (`ios/TwinDesk/Info.plist:116-122`); the app delegate returns the current mask (`ios/TwinDesk/App/TwinDeskApp.swift:17-21`), default `.all` on iPad (`ios/TwinDesk/UI/Pages.swift:615`). |
| RS-2 | Regular <-> compact layout switch | SUPPORTED | `ios/TwinDesk/UI/RootView.swift:239-244`; `ios/TwinDesk/UI/HomeView.swift:30`; `ios/TwinDesk/UI/Glass.swift:521-530`. |
| RS-3 | The page survives the switch | BROKEN (low) | The split detail is driven by `ui.page` (`RootView.swift:334-342`) while the compact layout is driven by `ui.tab` and per-tab stacks (`RootView.swift:250-287`). They are separate state (`RootView.swift:156-158`); `select` updates `ui.page` only for `.page` tabs (`289-294`). Crossing the boundary can show a different page or stack than the one just visible. |
| RS-4 | Viewer viewport re-measured on rotation/resize | SUPPORTED | `GeometryReader` viewport (`ios/TwinDesk/UI/Pages.swift:125-136`), debounced re-publish (`Pages.swift:200-206`). |

## Keyboard

| ID | Check | Verdict | Evidence |
|---|---|---|---|
| KB-1 | External hardware keyboard | SUPPORTED | `GCKeyboard.coalesced` suppresses the automatic software keyboard (`ios/TwinDesk/Core/Screen.swift:427-431`); hardware keys reach the Mac through the viewer page's `keydown` (`android/app/src/main/assets/web/viewer.js:1300-1312`) or `KeyProxy.pressesBegan` when it is first responder (`Screen.swift:884-896`); iPad shortcuts exist (`ios/TwinDesk/UI/RootView.swift:344-357`). Documented and tested in `docs/tests.md` (Keyboard on a tap in a Mac text field). |
| KB-2 | Software keyboard characters outside US ASCII | BROKEN (medium) | `Keys.forChar` returns nil for every non-ASCII character (`ios/TwinDesk/Core/Screen.swift:796-804`) and `typeText` silently drops them (`Screen.swift:677-688`). On an iPad software keyboard in Russian, Hebrew, Chinese or any accented layout, those characters never reach the Mac. No test covers `forChar`. |
| KB-3 | Software keyboard avoidance | SUPPORTED, one gap | Pages and the Remote keep the keyboard inside the safe area (`ios/TwinDesk/UI/Pages.swift:573-591`); standard SwiftUI elsewhere. The viewer deliberately ignores the keyboard safe area (`Pages.swift:208`), so the bottom Dock handle (`Pages.swift:172-184`, `ios/TwinDesk/UI/Dock.swift:43-55`) is covered while the keyboard is up; the bar's Displays button closes the keyboard first (`Pages.swift:186-188`, `260-264`). |
| KB-4 | Secure text entry for Mac password fields | SUPPORTED | `ios/TwinDesk/Core/Screen.swift:480-499`; `ios/TwinDesk/Core/TextFocus.swift:119-202`; covered in `docs/tests.md`. |

## Pointer and trackpad

| ID | Check | Verdict | Evidence |
|---|---|---|---|
| PT-1 | Indirect pointer events and hover | SUPPORTED | `UIApplicationSupportsIndirectInputEvents` (`ios/TwinDesk/Info.plist:104-105`); `hoverEffect(.lift)` (`ios/TwinDesk/UI/Glass.swift:517-518`) on rows and tiles (`RootView.swift:550`, `581`; `Tiles.swift:198`; `FilesView.swift:49`; `ClipboardView.swift:59`). |
| PT-2 | Trackpad drives the Remote touchpad | BROKEN (low/medium) | The pad only tracks pointers after `pointerdown` (`android/app/src/main/assets/web/remote.js:251-280`), so trackpad hover never moves the Mac pointer; two-finger scroll exists only as two touch pointers (`remote.js:263-280`); the scroll strip is enabled only in Android's WebView (`remote.js:235-241`). `remote.js` has no wheel listener, while the viewer has one (`viewer.js:1287`). |
| PT-3 | Pointer affordances and custom cursors | MISSING (polish) | No `pointerStyle`, `onHover` or `UIPointerInteraction` anywhere in `ios/TwinDesk` (grep); only the generic hover lift. |
| PT-4 | Click, drag and tap in the web pages | SUPPORTED | Pointer events with `pointerType` mouse: `viewer.js:1226-1256`; `remote.js:251-280`, `317-318`. |

## Ranked issues (user-facing first)

| Rank | ID | Severity | Issue |
|---|---|---|---|
| 1 | KB-2 | Medium | Soft-keyboard characters outside US ASCII are silently dropped: non-Latin typing into the Mac does nothing. |
| 2 | SM-2 | Medium | Orientation forcing is committed before a request whose failure is ignored; in Stage Manager or Split View the Deck can stall 1.5 s and the mask can stay narrowed. Needs device check. |
| 3 | PT-2 | Low (edges to Medium with a trackpad) | A trackpad cannot drive the Remote touchpad: no hover movement and no wheel scrolling. |
| 4 | RS-3 | Low | Regular <-> compact transitions can land on a different page or stack than the one just shown. |
| 5 | MT-4 | Low | Losing focus in Split View counts as off screen; an idle session can migrate to Bluetooth while visible. |
| 6 | SM-3 | Low | Manual `UIWindow`/modal frame assignment under Stage Manager. |
| 7 | SM-4 | Low | Brand header in the leading toolbar slot competes with iPadOS 26 window controls. |
| 8 | KB-3 gap | Low | The viewer's Dock handle sits under the software keyboard. |
| 9 | MT-2 | Info | No explicit scene manifest: single window only, no second Stage Manager window. |
| 10 | PT-3 | Info | No custom pointer styles or hover states beyond the generic lift. |

No High-severity iPad issue was found in the source or the built IPA metadata.

## Recommended fix lanes (do not fix in this round)

- **Lane A, iPad windowing (`Pages.swift` Orientation, `DeckView.swift`, `RootView.swift`):** SM-2, SM-3, SM-4, MT-2. Roll the mask back when the geometry request fails (read the error handler); skip the forced turn when the scene is resizable; revisit the leading toolbar item; decide whether multi-window is wanted. Test: a unit test that a refused request leaves the mask unchanged.
- **Lane B, keyboard (`Screen.swift`):** KB-2, KB-3 gap. Map non-ASCII input (a text event or a layout-aware mapping), and keep the Dock handle out from under the keyboard. Test: `forChar`/`typeText` fixtures for Cyrillic, Hebrew, CJK and accented Latin; extend `ios/test/soft-modifiers.swift`.
- **Lane C, pointer (`remote.js`):** PT-2, PT-3. Add a wheel path and button-less `pointermove` to the pad; enable the scroll strip on iOS. Test: a `shared/test/` node fixture for the pad's wheel and hover paths.
- **Lane D, size-class state (`RootView.swift`):** RS-3. One source of truth for the shown page across the split and tab layouts.
- **Lane E, focus handling (`Core.swift`):** MT-4. Treat an inactive-but-visible scene as on screen unless the app is truly in the background.

## Not verified

- No runtime UI test: the device was not driven. SM-2, SM-4 and MT-4 need a human check in Stage Manager, Split View and Slide Over.
- iPadOS 16-25 Slide Over uses the custom `OwnTabBar` (`RootView.swift:742-791`, fixed 52 pt icons at `778-781`); its narrowest-width fit was not evaluated because MJ iPad runs iPadOS 27.3, which uses the system TabView (`RootView.swift:262-273`).

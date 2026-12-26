# Architecture

alexfoxtm's TwinDesk fork connects that owner's own computers, phones, and tablets so pointer, keyboard, screens, files, clipboard, and notifications can move between them. Pairing is confirmed on both sides. Each feature stays off until that pair turns it on. It runs on macOS, iPhone, iPad, Android phones and foldables, Android TV, and Web.

Assumptions a review can check:

- There is no TwinDesk account and no multi-tenant workspace. The trust boundary is the paired device, plus the OS permission and the feature switch on each side.
- Direct mode is one peer session. Multi-device is a separate process tree, loaded only when `multi.json` says `on`.
- The Mac app's custom URL scheme is `alexfoxtm-twindesk://`. Upstream `macshare://` is neither registered nor dispatched. See [permissions.md](permissions.md).
- "No cloud" in older security pages is not the whole fork. This tree embeds Tailscale, can use a user-run relay, and carries some embedded-route media through a per-session TURN relay. See Known risks.

## Stack

| Surface | Where | Runtime |
|---|---|---|
| Mac Direct / Mesh | `mac/main.js`, `mac/mesh/main.js` | Electron, Node helper protocol |
| Native capture and input | `mac-helper/`, `native/tdfast` | Swift and Objective-C, Rust |
| Android phone | `android/` (`applicationId` `io.github.alexfoxtm.twindesk.android`) | Kotlin |
| Android TV | `android-tv/` | Kotlin |
| iPhone and iPad | `ios/` | Swift. Build number from `ios/ForkBuild.xcconfig` |
| Web | `web/`, served by the computer on the LAN | Browser, after pairing |
| Shared protocol and UI | `shared/protocol.js`, `shared/` | Plain JS, same messages on every desktop |
| TwinDesk Network | `network/` | Go embedded Tailscale (`tsnet`). TCP 47800 is TwinDesk's own port |

The Mac version comes from [mac/package.json](../mac/package.json). Android's `versionName` is in [android/app/build.gradle.kts](../android/app/build.gradle.kts) and [android-tv/app/build.gradle.kts](../android-tv/app/build.gradle.kts). The build number is `CURRENT_PROJECT_VERSION` in [ios/ForkBuild.xcconfig](../ios/ForkBuild.xcconfig); Android's `versionCode` (phone and TV) is `100000 + forkBuild`, read from that same file. [tools/build/release-matrix.sh](../tools/build/release-matrix.sh) checks a release record against those sources: one user-visible version on every shipped target, distinct native build ids that only move up, and each artifact's digest and signing identity.

### Mobile layout

- iOS uses SwiftUI navigation, with UIKit and WKWebView for media and remote controls. The size class picks the layout: tabs at compact width and the split view at regular width, and the system places the tab and navigation bars. On an unfolded iPhone Duo, Overview, Connection, and Receive Screen present two groups side by side when the safe area is wide enough: `ArrangementView` splits the column pages at the fold, and single-column pages (More, Search, a pushed page) are inset off the active reserved region's frame, which is the fold's extent (its margins are only the gutter inside it). Compact widths and accessibility text sizes stack the groups in the same view hierarchy. At an active hinge, the computer viewer separates the picture from the controls. Remote keeps one web view in the tabletop's lower pane, and moves it into the clear upper pane when the lower pane cannot fit the voice or touchpad controls and the upper pane has more room. A peer screen stays in a clear pane. A photo preview keeps its dark backdrop behind that pane. Build with the iOS 27.1 SDK or later for the reserved-region APIs. The deployment target remains iOS 16.
- The Android phone app uses Material 3 Compose and Jetpack WindowManager. The cover has bottom navigation. A compact width (under 600 dp) keeps the bottom bar; a medium (600–839 dp) or expanded (840 dp and up) width with a non-compact height (480 dp and up) has a sidebar and detail, and an expanded window caps the page column at 840 dp; a compact height keeps the bottom bar. A half-open book uses the two sides of the hinge, and tabletop puts navigation below the page. When the keyboard leaves too little space below the hinge, the bottom bar moves into the page's clear pane. Remote uses the upper pane when the lower pane cannot fit the voice or touchpad controls and the upper pane has more room. It accounts for any keyboard inset left after the window resizes. A peer picture is measured to its pane in that same pass. The current destination and saved page state sit above these layouts. The bottom bar shows at most five destinations, More included, and the top bar names the session, not the page: a page's own heading is its one title. Back returns to the start page and then leaves the app; it does not walk the tab history. The screen viewer, Remote, peer screens and browser, scan review, Desk Mode, and Android share target use the same window fold data. In-app dialogs and menus constrain their actions to a clear pane.
- The expanded Android media notification offers Volume down and Volume up when the paired computer reports a controllable output level. The actions use the same computer volume command as the Media page slider.

## How a session is established

Discovery on the LAN is UDP **47801**. The session is TLS (WSS) on TCP **47800**, pinned to the paired device's certificate, including USB (adb) and Bluetooth LE. Control messages are JSON. The guest sends `hello`; the host answers `welcome`. A field the other side does not know is ignored. Wire detail: [protocol.md](protocol.md). What each field turns on: [capabilities.md](capabilities.md).

On Android, while the session is on the USB cable and LAN discovery is running, Connection says the computer is not on Wi-Fi when that computer's id is absent from the discovery list. Unplugging the cable loses it until the phone joins the same Wi-Fi. A scan that is not running, including USB cable only, does not say so. A network Android has blocked for TwinDesk does not say so either: the phone may already be on that Wi-Fi, and the blocked-network note is the message for that state.

On Android 17 (API 37) and later, pinned computer connections, LocalSend, WebDAV, and every socket the phone accepts from another phone prefer `X25519MLKEM768`, then `X25519` and `secp256r1`. That includes the host side of a first phone-to-phone pairing. The phone's own first pairing, as the client, stays on the platform defaults. A guest that offers only X25519 or P-256 still connects. If the platform rejects the preference, the socket keeps its previous TLS settings.

Pairing is numeric comparison. Both sides show a 6-digit code from the host certificate fingerprint and a nonce from each side (`P.sasCode` in `shared/protocol.js`). The host stores `sha256(token)` and checks later hellos with `P.tokenMatches` (`timingSafeEqual` on the digests). A miss fails the socket with `BAD_TOKEN` (`mac/pairing.js` and `mac/mesh/pairing.js`). Five failed or cancelled attempts from one address in 10 minutes lock that address (`shared/pairfail.js`). `127.0.0.1` is the local Bluetooth/wired pipe and is not locked.

Input can leave the TLS session for an encrypted UDP lane (tdv2, AES-256-GCM, keys derived from a key that `welcome` carries on the TLS session) when both sides advertise `il`. Otherwise input stays on the session (tdv1).

## Modes

| Mode | When | Process |
|---|---|---|
| Direct | Multi-device off (the default) | `main.js` on that desktop. Mesh modules are not loaded. |
| Multi-device | `multi.json` `on`, read once at start | Restart into `mesh/main.js`. Mesh imports Direct pairings and writes its own lists to `hosts-mesh.json` and `paired-mesh.json`. Both modes share `settings.json`. |

Rules and file split: [multi-device.md](multi-device.md). The mesh design notes: [mesh.md](mesh.md), [screen-mesh.md](screen-mesh.md), [mesh-graph.md](mesh-graph.md).

## Trust boundaries

| Boundary | What crosses | What decides |
|---|---|---|
| Unpaired peer → host | A pairing attempt on 47800, or a LocalSend transfer only while that feature is on | The person at the host must allow pairing. LocalSend is separate and off until switched on ([localsend.md](localsend.md)). |
| Paired peer → session | Screen, input, files, clipboard, notifications, phone content | TLS pin, token hash, per-feature switches (`shared/consent.js`), and the OS permission on the sharing device. |
| Mac open-url → app | Finder, Dock, and Share-extension links | `open-url` returns immediately unless the URL starts with `alexfoxtm-twindesk://` (`mac/main.js`, `mac/mesh/main.js`). Mesh handles `share-folder` and `send-files` in a second `open-url` listener that relies on the `shared/foldermenu.js` protocol check. |
| This computer → Local API | Scripts on loopback | Off until General › Local API. Binds `127.0.0.1` only. Bearer key, no browser headers ([local-api.md](local-api.md), `shared/localapi.js`). |
| Mesh computer → another computer's Debug | Status, logs, a fixed diagnostic, or a command | The target lists the asker in `mesh.debug.allow`. A relayed ask counts only when both the asker and the hop are allowed ([debug.md](debug.md)). |
| Phone or tablet → embedded Mac | The same TLS session, over the tailnet | Same Tailscale account, Mac approval, one-use local bridge, witnessed ingress. A non-Mac node is not a dial target (`network/engine/integration_test.go`). |
| Either device → user-run relay | Ciphertext bytes | The relay joins two sockets. The session inside is still pinned TLS plus the pairing token ([relay.md](relay.md)). |
| App → GitHub / Apple | Update check; optional iOS install sign-in | Update check is a public release request. Apple ID material goes to Apple for *Install on iPhone*, not to TwinDesk. [PRIVACY.md](../PRIVACY.md). |

Feature switches are per direction and per device. The selected device follows `settings`; every other device follows its saved pair (`shared/consent.js`). Forget (`Connection › Forget`) drops the token hash and closes that device with `BAD_TOKEN`.

## TwinDesk Network

`network/README.md` is the operator's source. The embedded engine uses its own node identities and profile directory. Sign in to the same Tailscale account on each install. The Mac's pairing QR names its stable node and pins the TwinDesk TLS certificate. The Mac approves new pairings. Each dial uses a short-lived local bridge with a one-use proof before TLS. Stop closes the bridges. Sign out removes the local TwinDesk network profile and leaves other Tailscale state alone.

Already-paired Android phones, iPhones and iPads can reach the exact paired Mac over cellular without a second pairing. Wireless debugging over that route still needs Android's own debugging approval. Screen, audio, native mirroring, and shared folders on the embedded route keep the existing screen and folder permissions. USB and Wi-Fi Direct still need the physical link.

## Conditional docs this tree does not add

No `flows.md`: the journeys that move permissions already live in [protocol.md](protocol.md), [multi-device.md](multi-device.md), [permissions.md](permissions.md), [relay.md](relay.md), and [local-api.md](local-api.md). No `variables.md`; secrets called out above are the pairing token hash, the Local API bearer key, the embedded Tailscale profile, and an optional relay key. No `emails.md` (no transactional mail). No `cron.md` (session timers only: quiet pings, the pairing lockout window, the debug command hour, task-alert expiry). No `seo.md` (TwinDesk Web is a paired browser on the LAN, not a public site). No `automation.md` (no embedded LLM agent). `tools/twindesk-mcp` is a local Debug client of the Local API; its allow-list is [debug.md](debug.md).

## Known risks

Each line is what the code does now.

- **Pairing tokens are files.** `paired.json` / `paired-mesh.json` hold `tokenHash` under the app's data directory, with ordinary user file permissions (`mac/pairing.js` writes through `store`). Anyone who can read that account's files can copy them. [SECURITY.md](../SECURITY.md) states the same limit.
- **File bytes can travel unencrypted on the LAN.** Between two computers, Files › Encrypt file transfers must be off on both to negotiate `fxPlain`. An Android phone always allows it on the LAN, so there the computer's switch alone decides. The plain token from that session's `welcome` still gates the request. Any other token, the session's fx token included, is refused before the body (`shared/test/fx2.js`). Default is encrypted.
- **Auto-join skips a second pairing code.** With Join every device automatically on, a device you already paired can introduce another paired device (`docs/multi-device.md`, `mac/mesh/test/autojoin.test.js`).
- **LocalSend is a second front door.** While Files with LocalSend-compatible apps is on, a LocalSend peer is not a TwinDesk pairing ([localsend.md](localsend.md)).
- **Debug can run a command.** *Allow any command* is a second switch, one hour, then off. Without it, only the fixed diagnostics run ([debug.md](debug.md)).
- **Older docs disagree with this tree.** These are the owner's to correct:
  - [SECURITY.md](../SECURITY.md) still says supported fixes are 3.1.x, and that nothing goes through a server. This tree embeds Tailscale and documents a user-run relay.
  - [guide/privacy-and-security.md](guide/privacy-and-security.md) and [guide/faq.md](guide/faq.md) say there is no relay. [relay.md](relay.md) and `network/README.md` describe a user-run relay and a per-session TURN relay on the embedded route.
  - [mesh.md](mesh.md) and [screen-mesh.md](screen-mesh.md) still open as design notes. [multi-device.md](multi-device.md) describes the mesh that ships.
  - [peer-logs.md](peer-logs.md) gives the Mac log folder as `~/Library/Logs/TwinDesk`. This fork writes `~/Library/Logs/AlexfoxtmTwinDesk` (`mac/main.js`).

## Related documents

| Doc | What it holds |
|---|---|
| [permissions.md](permissions.md) | Who may do what, URL schemes, where each check runs |
| [DESIGN.md](../DESIGN.md) | Design system per screen, spacing, type and radius tokens, layout and window-size rules |
| [twindesk-design skill](../.agents/skills/twindesk-design/SKILL.md) | Steps for a UI change: tokens, then a rendered check |
| [tests.md](tests.md) | Coverage map: existing tests, proposed tests, gaps, the gate |
| [mac-identity-startup.md](mac-identity-startup.md) | Mac identity startup without a Keychain entitlement: one in-flight load, denial rules, verified publish, limits |
| [protocol.md](protocol.md) | tdv1, tdv2, fx, fx2, the TLS session |
| [capabilities.md](capabilities.md) | hello/welcome fields and what a missing field means |
| [multi-device.md](multi-device.md) | Direct versus Mesh, storage split, the switch |
| [mesh.md](mesh.md) | Mesh design: roster, pools, direct links |
| [mesh-graph.md](mesh-graph.md) | One graph per mesh service |
| [screen-mesh.md](screen-mesh.md) | Which peer gets which display |
| [drive.md](drive.md) | TwinDesk Drive and per-device shared folders |
| [localsend.md](localsend.md) | LocalSend-compatible send and receive |
| [relay.md](relay.md) | A relay you run yourself |
| [rezume.md](rezume.md) | Continue a tab, document, or phone app on the other device |
| [profile-windows.md](profile-windows.md) | Profile app identity, launch validation and integration requirements |
| [local-api.md](local-api.md) | Loopback API and `twindesk-notify` |
| [debug.md](debug.md) | Mesh Debug allow-list and the MCP client |
| [peer-logs.md](peer-logs.md) | Copies of other devices' logs |
| [android-peer.md](android-peer.md) | Phone-to-phone beside the computer session |
| [i18n.md](i18n.md) | Catalogs and the rule for new strings |
| [guide/README.md](guide/README.md) | User guide index |
| [guide/getting-started.md](guide/getting-started.md) | Install, first launch, pairing |
| [guide/troubleshooting.md](guide/troubleshooting.md) | Devices that do not find each other, input, screens, files |
| [guide/known-limitations.md](guide/known-limitations.md) | What the OS or the app still cannot do |
| [guide/faq.md](guide/faq.md) | Short answers |
| [guide/privacy-and-security.md](guide/privacy-and-security.md) | What leaves the devices, in the guide's words |
| [screenshots/README.md](screenshots/README.md) | Provenance of the README captures |
| [SECURITY.md](../SECURITY.md) | Vulnerability reports and the upstream session model |
| [PRIVACY.md](../PRIVACY.md) | Privacy policy |
| [UPSTREAMS.md](../UPSTREAMS.md) | Upstream commits this fork adopted or skipped |
| [TRANSLATIONS.md](../TRANSLATIONS.md) | The languages and how to add one |
| [network/README.md](../network/README.md) | Embedded Tailscale (TwinDesk Network) |
| [README.md](../README.md) | Fork overview and build entry points |

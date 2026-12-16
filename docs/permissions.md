# Permissions

Who may do what on this fork, and the code that enforces it. Journeys that move these checks are in [protocol.md](protocol.md), [multi-device.md](multi-device.md), [local-api.md](local-api.md), and [relay.md](relay.md). There is no separate `flows.md`.

Actors are the person at the device, an unpaired peer that can reach a listener, a paired peer, a mesh peer introduced by auto-join, a LocalSend peer, a loopback script, and a Tailscale node on TwinDesk Network. There are no tenant roles and no row-level security. Checks are in process: a token compare, a scheme prefix, an OS permission, or a feature switch.

## URL schemes

Standing rule: register and accept `alexfoxtm-twindesk://` on the Mac. Leave upstream `macshare://` unregistered and unhandled. Do not add `macshare` to a protocol client, an Info.plist URL type, a share extension, or an Android intent filter.

What the tree does today:

| Surface | Scheme it registers or emits | What it accepts | Denied |
|---|---|---|---|
| Mac Direct `open-url` | `app.setAsDefaultProtocolClient('alexfoxtm-twindesk')` in `mac/main.js`, only when `app.isPackaged` | URL prefix `alexfoxtm-twindesk://`, then `handleLink`. The prefix check runs whether or not the app is packaged | Any other prefix, including `macshare://`: the handler returns without `preventDefault` and does not queue the URL (`mac/main.js` `open-url`) |
| Mac Mesh `open-url` | Same call in `mac/mesh/main.js`, only when `app.isPackaged` | Same prefix | Same deny (`mac/test/fork-links.js` runs both handlers) |
| Finder quick actions and the share extension | Emit `alexfoxtm-twindesk://share-folder`, `send-files`, and `send` | `shared/foldermenu.js` parses only `protocol === 'alexfoxtm-twindesk:'`. Relative paths and non-folders become empty or null | `macshare://` returns null (`shared/test/foldermenu.js`) |
| Dock stub | Opens `alexfoxtm-twindesk://pc-app/<id>` (`mac-helper/Sources/macshare-dockstub/main.swift`) | `pc-app/` on the Mac handler | A `macshare://pc-app/` link is not claimed |
| Mac bundle id | `io.github.alexfoxtm.twindesk` via `mac/build-app.sh` | Fork identity | `mac/test/fork-identity.js` fails the build script, both `main.js` files, the share extension, and the Android application id if they still claim `org.macshare.mac` or register `macshare` |
| Pairing QR | The Mac emits `twindesk://pair?id&n&a&p&k` (`mac/main.js`, `mac/mesh/main.js`). The embedded-route QR (`mac/embedded-tailnet.js`) carries `ts` and `fp` instead of `a` | Android `QrActivity` intent filter `android:scheme="twindesk"` host `pair`. iOS registers `twindesk`. System links and the scanner in Connection both send `twindesk://pair` to `Core.openURL`. Pair by address remains available on the LAN | This is the cross-device pairing link. It is not `macshare://`. A change that rewrites it must keep phones and desktops on the same scheme |

The iOS fork keeps build 158’s app ID `io.github.alexfoxtm.twindesk.ios`, Keychain services and extension IDs (`.broadcast` and `.share`). Broadcast and Share use loopback TCP 47832 and 47833 respectively. There is no App Group. The ports do not authenticate a local process. Build 159 upgrades 158 in place. The original `com.twindesk.ios` has separate data and pairings. While both apps are installed, use the in-app scanner to avoid ambiguous system links.

Mac developer refresh checks the stored or bundled IPA and Xcode profiles against all three fork IDs. Only a fork receipt counts as a prior install. Without one, a managed device must report the installed fork and have valid cached profiles before automatic refresh can run. Apple ID mode uses a matching fork helper and validates the cached or downloaded TwinDesk IPA. The original app stays out of Refresh all. Manually selected third-party IPAs still use the separate file picker.

`window.macshare` in the Electron preload is an in-process bridge name. It is not a URL scheme. Renaming it is a separate change from the scheme rule.

Mac link paths that `handleLink` actually runs, after the prefix check:

| Path | Effect | Refuse |
|---|---|---|
| `share-folder?h=<hex absolute path>` | Opens the share sheet for that folder | Relative path, missing folder, or a file: no sheet (`shared/foldermenu.js`) |
| `send-files?h=<hex>` | Direct: send to the connected peer. Mesh: ask who receives | Direct with no peer: claim the URL, send nothing, say not connected (`mac/test/fork-links.js`) |
| `send?p=` | Share-extension send | A `send` URL is not a folder URL; `fromUrl` returns null |
| `pc-app/<id>` | Open that PC app, or `phone:<package>` | Empty services: queue one URL. A `macshare://` URL never enters the queue |
| `pc-app/phone:<package>#<serial>` | A kept link to an earlier profile app window | Direct shows the unavailable message. Both modes leave windows and the PC apps preference alone (`mac/test/fork-links.js`) |

In Mesh, `share-folder` and `send-files` go through a second `open-url` listener in `mac/mesh/main.js`. It has no prefix check of its own and relies on the protocol check in `shared/foldermenu.js`.

## Pairing and the session

| Resource | Operation | Allowed | Denied |
|---|---|---|---|
| TCP 47800 | Start pairing | A peer the person at the host allows. Both sides show the same 6-digit code (`P.sasCode`) | Address with 5 failures or cancels in 10 minutes (`shared/pairfail.js`, `MAX = 5`). `127.0.0.1` is not counted |
| `hello` | Resume a session | `P.tokenMatches(token, stored sha256)` is true. Mesh also accepts up to two previous hashes during rotation (`mac/mesh/pairing.js`) | `BAD_TOKEN`, socket closed. Forget drops the hash and closes the live device with that code |
| Screen, input, files, clipboard, notifications | Use the feature | Paired, that direction's switch on, OS permission granted on the sharing side. For a screen the OS permission is checked at capture start, not when the switch is turned on (`mac/stream.js`) | Switch off, permission missing, or the peer was forgotten. A screen offers a control only when both sides advertise the capability ([capabilities.md](capabilities.md)) |
| Mac proximity lock | Lock this Mac when the last paired phone drops | Off by default (General › Security, `settings.app.proximityLock`); only an explicit boolean from the switch opts in. When on, an unexpected close of the exact authenticated, unreleased phone session, with no other paired phone connected and the Mac awake, unlocked, in the active user session, with its helper running, no other session occupying or replacing that device, the device still paired, and the system active or idle, shows a countdown for 15 seconds from when its Cancel button is visible, then runs the same native lock as the Deck. Each tick rechecks those guards, so a slow prompt cannot run the countdown down. Cancel or Escape, a paired phone reconnecting, Forget, a manual disconnect, turning the setting off, suspend, resume, screen lock or unlock, a user session change, leaving the Wi-Fi group while a session is still on it (`proximityLock.reset()` in `join.stop` only when `svc.net.onGroup`), Bluetooth off, quit or mode switch cancels it, and that drop is used up: only a fresh authenticated phone connection arms another. In Direct a phone loss clears the session before that leave, so the countdown continues. A welcome on the Direct link also cancels it (`mac/main.js`); in Multi-device a computer's welcome does not. While a Wi-Fi join is in progress (`state === 'joining'`) it cannot arm, and a running countdown cancels at its next tick, in both apps | A computer peer, an unauthenticated or released session, a graceful close or a deliberate BYE, a refused or forgotten session, a Bluetooth-to-IP fallback, or a second connected phone gives no prompt. A Mac that is asleep, locked, in another user session, or without its helper shows no prompt, and the lock runs only while the console is this user's and unlocked. A prompt that closes, hides, minimizes, goes unresponsive, crashes, fails its preload, or is not shown within 5 seconds cancels instead of locking. This is the Mac app only: a phone triggers it but is never locked, and iOS, Android, Windows and Linux install nothing |
| One Mac app from a Galaxy viewer's Apps row | List or switch | The exact current authenticated Android viewer on its primary ingress and outbound socket, its pairing proof and lifetime current, its accepted `screen.policy` with `dockApps: 1` received on that same primary socket and outbound tenure, the Deck module on with that phone's Deck surface bound, sharing and remote on, input enabled with the current display mapping, the pointer home, the Mac unlocked, no Mission Control/input hold, the helper running with its OS permissions, embedded media ready on its TURN route, and a live matching capture and viewed display generation whose pixels are the target's. One held request is bound to those exact objects and numbers: a later turn rechecks the same connection, socket, pairing lifetime, capture, grant, mapping, Deck surface and policy, never the delivery-only `inbound()`. A row is only a real bundle id that phone's Deck picker lists; a running row switches only that still-running app, never relaunches a quit one | A stale session or view generation, a replaced socket or pairing, a withdrawn or reoffered policy (a reoffer does not revive an earlier snapshot), a policy from an alternate socket or from before a transport move until a fresh one arrives, a lock event even one that unlocked again before the next idle sample, a restart still in flight, a capture whose size is not the target's, a replaced input grant or mapping, input off then on, Remote start turned off even if turned back on before the next screen state, another Mesh phone (not the selected owner), a delegated/non-selected viewer, retired embedded media, a snapshot used twice or past its 10 s lease, a row no longer eligible, an injected message, or a malformed request: no listing and no switch. The Mac never takes a client bundle id, path or shell command |
| Low laptop battery | Read this Mac's battery so a connected phone can alert | The Mac has an internal battery, the phone saved its own opt-in for this paired Mac, its Notifications module is on and the OS allows notifications, and its watch arrived on the matching pong over the current primary socket. Each sample is fresh, unambiguous, started after that socket's watch, and no older than 75 s | No opt-in, a withdrawn watch, a desktop, a stale or contradictory sample, a route change, an unselected Mesh route the Mac's heartbeat never reaches, or a missing module or OS permission: no alert. The Mac reads at most once a minute for this and never blocks the heartbeat; a quiet link or a suspended phone may delay delivery |
| Phone notification click | Open the posting app from its notification | The notification came from the current paired, authenticated, unreleased Android peer, under the same pairing lifetime it arrived on, and that phone's own Android user posted it (`user: own`). A reconnect of the same paired phone counts as the same sender, and Forget retires a waiting click at once (the in-flight start re-proves the phone and pairing after each await). When ADB is ready, the computer reads the phone's current user before waking it, and reads it again before the launch; when ADB is not back yet it wakes the phone so it can return. With "keep panel off" it opens at once after that check without the wake, and a bound click waits for the phone to be physically unlocked. Either way the notification key's concrete user must match the phone's current user. The launch itself names that user (`am start --user N`): a window is reused only when it is bound to the same phone, pairing and user, and a launch that cannot name the user opens nothing. Turning on Keep panel off retries a black notification window only on its original phone, pairing, TwinDesk connection and verified ADB serial, after a fresh current-user read on that serial. A missing or changed binding or an unconfirmed user closes the window. The retry leaves pending clicks alone and initiates no notification wake or Bluetooth hotspot handoff | Another device's notification, a phone from before `user`, a work or cloned user, a click from before Forget and a fresh pairing, a relayed notification, a changed current user, or an unauthenticated or released peer: nothing opens and the phone is not woken. An unknown user, an unreadable answer, or a launch that cannot be bound says, in one sentence, that the Android user could not be confirmed and to open it on the phone. The key can only narrow or refuse, never authorize (`shared/notif-origin.js`) |
| Clipboard text | Send | `P.clipAllowed` (UTF-8 size cap). Password-manager private items are dropped before send ([guide/privacy-and-security.md](guide/privacy-and-security.md)) | Over the cap, or copied in an app on Clipboard › Skip these apps (`settings.clipboard.skipApps`, Mac): not sent and not kept in Recent |
| File bytes | Transfer | Default: encrypted fx2 / fx. Plain `fxPlain` only when both computers turned encryption off, or, with an Android phone on the LAN, when the computer did (the phone always allows it there) | On the plain server, anything but that session's plain token, including the session's fx token: HTTP 403 before the body (`shared/test/fx2.js`) |
| Selected Android photos | Direct Photo Move | Disabled on Mac and Android because Android Trash consent applies to item URIs and cannot bind the verified original bytes | Even with Photos access and an earlier Mac's opt-in, Android starts no Move transfer, posts no review notification and asks for no Trash consent. Ordinary Save and explicit Trash keep their own permission checks |
| Message read state | Archive a conversation, mark the newest text read or unread, mark all read from Messages on the computer | Messages on here and on the phone, the phone's read-messages permission, the phone holding Android's default texting-app role (`hub.state messages.readState`) on the live Android connection, and a request that names the phone and session its Actions menu opened on, still the ones connected now, with one action and the field it needs (`thread` for archive, a positive Android Long of at most 19 digits; `id` for read or unread, a message-store row id: an `s` or `m` prefix and a positive Long of at most 19 digits; neither for all read) | No role, Messages off, a role or request from an earlier or replaced phone, session or socket, permission `ask` or `none`, a missing read permission, a released, closing or unauthenticated connection, an unknown action, or a missing, malformed or out-of-range field: the computer sends nothing. A receipt refreshes only the phone it was sent for; it is dropped when that phone or session is no longer shown. The phone checks its role again and writes nothing without it (`shared/phonehub.js`, `shared/ui-messages.js`) |
| One Galaxy folder | Copy into one Mac folder | A Direct Mac session with `folderSync: 1` on both, the exact pairing and the announced source selection approved on the Mac, a destination folder, and the phone's read grant to the tree it picked. Every file also needs the current socket-bound grant and its source selection ([drive.md](drive.md)) | No grant for a missing field, an unapproved pair, no destination, a changed folder or selection, a click for an earlier pairing or selection, a route change, Stop, Forget, or a message from the replaced socket. No sync file is written then. Paths that escape the root, links, colliding names and unreadable entries are skipped. If staging leaves the destination, writes stop and partial bytes are cleared |
| Mesh auto-join | Add a device | Join every device automatically is on, and the introducer is already paired | Off: each pair is paired by hand (`docs/multi-device.md`) |
| Android phone screen from a computer | View or control | Wireless debugging or the phone's Accessibility service, as that phone allows | The phone-to-phone screen in [android-peer.md](android-peer.md) is view-only |
| Android App info from a computer | Open system Settings for a listed Android app | The computer sends one package only for the current Android session and a package in the inventory it displays. Android then checks the trusted route and that the package has a current launcher activity; it opens Settings when it permits a direct launch or posts a notification the phone owner can tap | An invalid package, a package the computer has not listed, or a stale route has no effect. The phone does not check the computer's inventory, so an app installed after the last inventory can still open App info if the computer asks |

Scope comes from the paired record on the host (`tokenHash` in `paired.json` or `paired-mesh.json`), not from a bearer token the client mints alone. The client presents the token; the host compares hashes.

On iPhone and iPad a Mac session recommits at the welcome before it becomes the session: for an ordinary LAN, USB or Bluetooth session `welcomeLocalMac` compares the saved record's exact id, certificate and token (`Store.sameMacPair`), and for a tailnet dial `welcomeTailnet` and `TailnetDial.allows` do the same with its node. A computer forgotten or paired again during that wait closes instead (`Link.onWelcome`). The other welcome branches do not make that comparison: a fresh tailnet QR pairing writes the record it just approved with `store.putHost`, and a non-Mac host or a phone peer (`peerHosts`) takes the same branch, so neither is claimed as rechecked. Forget drops the phone's per-computer state for that id: the biometric-unlock key and the Secure Enclave keys it names (`Unlock.forget`), the task-alert and laptop-battery choices, the saved pair-sync choices, and the last-computer selection. A refused token runs the same local cleanup (`Core.linkRefused`) before the store entry goes. An unlock prompt, key write or `unlock.saved` answer carries its pairing generation and the exact saved certificate and token, so it cannot commit into a later pairing that reuses the id (`PairRun`).

Direct keeps the [profile inventory](profile-windows.md) separate from personal apps. Its staged
profile open requires the current authenticated pairing, consent revision, catalog and ADB route.
Android policy can refuse the explicit-user launch. The desktop launch and Android capability
remain disabled pending native verification. Mesh, App info and permanent Dock pins refuse profile requests.

On Mac, **Notifications › One-time code shortcut** is off until the person records a key combination with Control, Option, or Command. Clear turns it off. Pressing it uses the newest authorized code offer through the same checked local fill or expiring local copy as **Use code**. An absent, expired, or cleared offer has no effect. The setting stores only the key combination on that Mac.

## OS permissions the app asks for

The app asks when the feature is turned on. The operating system still decides.

| Platform | Permission | What it gates |
|---|---|---|
| macOS | Screen Recording | Capturing this Mac's screen |
| macOS | Accessibility | Pointer and keyboard into this Mac, window moves. Electron main asks; the helper does not (`mac/test/permission-reset-entrypoints.js`) |
| macOS | Input Monitoring | Reading this keyboard when Accessibility is not enough. The capturing helper asks |
| macOS | Local Network | Discovery infers a block or recovery from directed LAN broadcasts. It still sends to IPv4 link-local interfaces (`169.254.0.0/16`), /32 adapters and the wildcard broadcast, but those results cannot set or clear a block (`mac/discovery.js`). |
| iOS | Local network, camera, microphone, photo library, Face ID, location, Bluetooth | The strings in `ios/TwinDesk/Info.plist`. Face ID confirms a mesh power action or a pairing answer. Rough location (no GPS) keeps the connection while TwinDesk is off screen. Bluetooth keeps a link for background notifications and away from Wi-Fi |
| Android | Nearby Wi-Fi / Bluetooth / location (legacy) | Discovery. The manifest sets `neverForLocation` on the modern nearby permissions |
| Android | Notifications, contacts, call log, phone | Calls and notifications, only for those features |
| Android | Media projection, record audio | Mirroring and sound |
| Android | All files, photos | Phone storage and photo backup. Backup also needs photo location because the copy keeps metadata |
| Android | Folder access (Storage Access Framework) | Folder sync reads one tree the person picked. Only a read grant to that tree is kept; no other folder is read (`FolderSync.kt`) |
| Android wireless debugging | The phone's own ADB approval | Screen and app control that the Accessibility path cannot do. TwinDesk Network does not enroll a new ADB key (`network/README.md`) |

## Local API

On the Mac, the Local API is off until General › Local API is on. The server in `shared/localapi.js`:

| Check | Result |
|---|---|
| Listening | `127.0.0.1` only. Stop deletes `local-api.json` and closes the port |
| `Origin`, `Sec-Fetch-Site`, `Sec-Fetch-Mode`, or `Referer` | 403 |
| `Host` other than `127.0.0.1:<port>` or `localhost:<port>` | 403 |
| Missing or wrong `Authorization: Bearer` (48 hex) | 401, compared with `timingSafeEqual` |
| Key file | Mode `0600` where the platform allows it. New key every start |
| `GET /v1/debug/devices` and `POST /v1/debug/ask` | 404 outside Multi-device. Inside it, Debug's own allow-list still applies |

`shared/test/localapi.js` pins the 401, 403, and browser-header cases.

## Debug and peer logs

Nobody may debug a computer until Debug › This computer lists them (`mesh.debug.allow` in `multi.json`). A device that is not listed gets `not allowed` for everything except `hello`. A request relayed through another device counts only when both the asker and the hop are listed. *Allow any command* expires after an hour. Android diagnostic reads have a further network limit: the current paired macOS owner, on-link Wi-Fi or Ethernet ([debug.md](debug.md)). Peer log copies are [peer-logs.md](peer-logs.md).

## Embedded network

| Operation | Allowed | Denied |
|---|---|---|
| Discover a peer | Same Tailscale account, Mac node only | A phone or tablet is not a dial target. A different account's Mac is not dialable (`network/engine/integration_test.go`) |
| Claim ingress | The engine witnessed that loopback connection, and the claim's generation is current | Unwitnessed loopback, a stale generation, or the same claim twice |
| First embedded route for a LAN pair | Direct or Mesh admits the current token for the saved phone ID and matching phone OS on witnessed ingress. The phone checks the saved Mac certificate before hello and Mac identity at welcome | A LAN claim, an old Mesh token or a different existing node cannot establish a new binding. Changing the phone node on the Mac requires explicit repair |
| Refresh the saved Mac node | A current local phone session authenticated with the current token, a matching Mac welcome and certificate pin, and the same saved pair and prior binding at write time | Discovery, names, retained Mesh tokens, remote routes, retired sockets and replies from before Stop cannot update the binding |
| Carry TwinDesk | The approved pairing token on that witnessed route, then ordinary TLS | Wrong bridge token. `unserve` and logout close the streams |
| View a Mac screen from iOS | Current paired iOS token and witnessed node, pinned Mac, negotiated `es`, open viewer and Mac sharing permission. Each TURN child belongs to that peer and control socket | No silent viewer, input, sound, camera, mirroring, ADB or folder grant. Stop, viewer withdrawal and session loss retire the picture |
| Control that Mac screen | Both peers negotiate `esi`. The current paired socket must own the accepted viewer, live capture and input epoch. Receive input and remote sharing must allow it, KVM must be home and macOS must permit screen capture and Accessibility. Mesh keeps its per-display and input-owner rules | A closed viewer, new offer, changed pair, lock or revoked grant retires input. No separate Remote, app-window or lock-screen authority |
| Logout | Removes that device's local account directory | Does not drop the Mac's account when the phone logs out |

## Where this is tested

The rows a test already asserts, and the rows nothing asserts, are in [tests.md](tests.md).

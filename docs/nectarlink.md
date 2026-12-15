# NectarLink comparison

A read-only comparison of [thtbee/nectarlink](https://github.com/thtbee/nectarlink) against this
fork, kept so a later session can act on it without redoing the survey. It records behavior and
original design directions only. No NectarLink code or asset is copied into this tree.

- NectarLink side: public `main` at `d52ee4fe9a606072ff611e216f82b130e456cae3`
  (2026-12-15). The survey used the local snapshot `3b492209d37e79e8ecf13b7ae7888e26a353ca37`
  (`refs/twindesk-audits/1213/nectarlink/main`, 2026-12-13), and every path cited below was
  rechecked at the public tip.
- TwinDesk side: fork `main`, commit `9015a9a4027d2987c4442f974f4652be9f2bb6fb` (2026-12-15).
- Method: NectarLink's user guide table of contents and source, then each family checked against the
  fork's own code and docs. A family counts as covered only with a fork file cited below.
- Earlier findings on Home keyboard, Photos dates and pause are not repeated here.

## Licensing and what may be reused

NectarLink is not under one license. Its `LICENSE` says the desktop, Android and CLI apps are
GPL-3.0-or-later (with an app-store exception), the core libraries are MPL-2.0, the docs are
CC-BY-4.0, and the name and logo are trademarked. This fork is GPL-3.0.

Studying behavior and reading public source is fine. The findings below describe behavior, and every
design is written from TwinDesk's own patterns and files. If someone later wants to reuse an actual
NectarLink implementation, the file's SPDX header and the license table decide whether that is
possible; that is a separate decision, not made here. The NectarLink name and mark are not used in
any fork surface.

## Already covered

These are the families where NectarLink and this fork both have the feature. The fork file is the
evidence that it is not a gap.

| Family | NectarLink | This fork |
|---|---|---|
| Notifications, replies, actions, pictures, live progress | guide `notifications.md` | `mac/notifs.js`, `shared/notifrules.js`, `shared/protocol.js` (`notif`) |
| Per-app notification rules, quiet hours, OTP handling | guide `notifications.md` | `shared/notifrules.js` (`phoneApps`, `quiet`, `otpCopy`), `mac/otp-shortcut.js` |
| SMS, MMS and chat-app conversations, pictures, new conversation | guide `messages.md` | `shared/ui-messages.js` (`sources`, `attacher`, new-conversation path) |
| Calls: banner, answer, decline, mute, hold, tones, history, dialer, contact search | guide `calls.md` | `shared/ui-calls.js`, `shared/protocol.js` (`call.state`) |
| Clipboard text and images, history, pins, skip apps, concealed items | guide `clipboard.md` | `mac/clipboard.js`, `mac/clipboard-history.js`, `shared/clipimage.js` |
| Files both ways, folders, drag, outbox, resume, phone storage in Finder, shared folders, LocalSend | guide `files-and-transfers.md` | `shared/filedrop-mesh.js`, `shared/outbox.js`, `shared/file-resume.js`, `mac/phonedrive.js`, `shared/drive.js`, `shared/localsend/` |
| Photos grid, albums, preview, drag out, save, photo backup, new-photo alerts | guide `photos.md` | `shared/ui-media.js`, `shared/photo-backup.js` |
| Screen mirror, app windows, recording, screen off, keep awake, reverse share, DeX-aware pointer | guide `mirroring.md` | `mac/phoneview.js`, `mac/mesh/streams.js`, `android/app/src/main/java/com/twindesk/android/PointerDisplay.kt` |
| Phone as webcam, Continuity Camera and document scan, phone speaker, phone mic, voice notes with markers | guide `cameras-and-audio.md` | `mac/phoneview.js` (`kind: 'camera'`, `'mic'`), `ios/TwinDesk/Core/Capture.swift`, `android/.../VoiceNote.kt` |
| Remote touchpad, air mouse, presentation remote and laser, voice typing, gamepad, Deck | guide `input-and-control.md` | `shared/phone-remote.js`, `shared/laser.js`, `android/app/src/main/assets/web/remote.js`, `shared/deck-*.js` |
| Desk clock, lock, sleep, wake-on-LAN, ring both ways, charging limits | guide `input-and-control.md` | `mac/wake.js`, `shared/ui-device-parts.js`, `android/.../DeskModeTest.kt`, `android/.../DevCtl.kt` |
| Timeline, Shelf, Island-style popups, Handoff/ReZume, task alerts | guide `desktop-surfaces.md` | `shared/timeline.js`, `mac/file-shelf.js`, `mac/notifs.js`, `shared/rezume.js`, `shared/task-alerts.js` |
| Local HTTP API, MCP client, pairing by QR, code and USB, Bluetooth companion wake | guide `desktop-surfaces.md`, `ai-agents.md`, `getting-started.md` | `shared/localapi.js`, `tools/twindesk-mcp`, `mac/pairing.js`, `mac/companion-advertise.js` |
| Connection Doctor | guide `troubleshooting.md` | `shared/ui-connection-doctor.js`, `shared/connection-doctor-session.js` |

Linux-only material (PAM phone unlock, Niri and Noctalia setup) is out of scope for the fork's
platforms. Windows-only material (the file clipboard, PowerToys) is considered only where the Mac
has an equivalent below.

## Findings

Ordered by how often the owner would use it. Each is a gap in behavior, not a request to port code.

### 1. A global command palette (high)

**NectarLink.** `Ctrl+Alt+Space` opens one fuzzy launcher over every action, paired device, recent
file and setting, from any window; typing a URL or text sends it to the phone. Sources:
`desktop/app/src/command_palette.rs`, `desktop/app/src/palette.rs`,
`core/nectarlink-core/src/palette.rs`, `desktop/app/qml/components/CommandPalette.qml`, and guide
`desktop-surfaces.md` section 4.

**This fork.** There is no palette. Actions are spread over global shortcuts (`mac/main.js`
`lockKey`, `jumpKeys`, `rzKey`; `mac/fclip.js`; `mac/notifs.js` OTP), the tray menu, and each page.
Settings search (`shared/search-index.js`) searches settings only, not actions or devices.

**Design.** Keep it a renderer surface in the control window, opened by one configurable global
shortcut (`globalShortcut` in `mac/main.js`, one key, unregistered on quit as the lock key is).
Add `shared/command-registry.js`: each module registers `{id, title, keywords, run, when}` while it
loads; `when` is a capability check so a command for a page that is off is not offered. The first
set is the actions that already have an IPC handler: share screen, send files, send clipboard,
ring phone, type on phone (finding 2), open phone storage, open Settings, run Connection Doctor.
Fuzzy matching can reuse `shared/pinyin.js` for Chinese names as NectarLink does. The palette calls
the same handler a button calls, so consent, pairing and permission checks stay where they are; it
adds no authority. UI: a combobox over a listbox, Up/Down, Enter, Escape, and the current row
announced. Tests: registry filtering by capability and module off, a command with no permission
doing nothing, fuzzy order, and the keyboard path in a UI fixture.

### 2. Type on the phone from the computer without mirroring (high)

**NectarLink.** A Home card and a palette action open a small typing surface: the PC keyboard
writes into the phone's focused field, with Enter, Backspace and a visible "Typing from <PC>" banner
with **Stop typing** on the phone. Sources: `desktop/app/src/home_layout.rs` (`typeOnPhone`),
`desktop/app/src/command_palette.rs` (`action:type_on_phone:`),
`desktop/app/qml/pages/HomePage.qml`, and guide `input-and-control.md` section 2.

**This fork.** The wire already carries text into a phone: `shared/protocol.js` `in.text`,
`mac/input.js` on a Mac host, `android/app/src/main/java/com/twindesk/android/Input.kt` (accessibility
text), and `mac/mesh/streams.js`. The only senders are screen viewers
(`android/app/src/main/assets/web/viewer.js:1386`, `ios/TwinDesk/Core/Screen.swift:700`). So the
owner can type into the phone only while mirroring its screen, or inside Messages.

**Design.** A small "Type on phone" window on the computer (a `BrowserWindow` like the phone view's
toolbar-only mode) with a multiline field, Send-on-Enter, Backspace, and a Send button. It sends the
existing `in.text` message to the paired phone through the current session, batched at 64 UTF-16
units in order as the viewer does, and `in.kd`/`in.ku` for Enter and Backspace. Requirements: the
same input permission and phone debugging authorization the mirror already needs; nothing is sent
without it. The phone shows a foreground banner with Stop, and stops on session loss, screen lock,
or a pairing change. Secure fields are the phone's own decision and get no special bypass. No
video stream is opened. Tests: text order with keys, no message without consent, older phone that
ignores `in.text`, and the banner/stop path in the Android fixture.

### 3. Trigger-action rules (medium)

**NectarLink.** "When X, Do Y" rules: phone connects or disconnects, call rings or ends, battery low,
charging starts; lock or sleep the PC, pause or resume media, mute or unmute, notify, or run a
command. Presets include Lock PC on disconnect and Pause media on ring. Source:
`desktop/app/src/automations.rs`; guide `desktop-surfaces.md` section 7.

**This fork.** Nothing runs on a session event except the code that handles the event. The building
blocks exist: `mac/activity.js` watches, `mac/wake.js` holds power actions, `mac/notifs.js` shows
popups, `shared/deck-*.js` runs Deck tiles, and `shared/localapi.js` exposes send, clipboard, task
alerts and layout.

**Design.** `settings.rules`: `[{id, name, on, when, do, arg}]` with a closed vocabulary.
`when`: `phone.connected`, `phone.disconnected`, `call.ringing`, `call.ended`, `battery.low`,
`charging.started`, `file.received`. `do`: `lock`, `sleep`, `media.pause`, `media.resume`,
`audio.mute`, `audio.unmute`, `notify`, `deck.tile`, `api.call`. One rule engine in `shared/rules.js`
is pure (an event in, a list of actions out), and `mac/rules-host.js` executes through existing
functions. Guards: a rule cannot retrigger itself (an action's own event is tagged), `run command`
is not in the vocabulary; a shell action is a separate switch with the Debug page's one-hour armed
window. Rules show what ran in Activity. Tests: pure engine per trigger and action, disabled rule,
loop guard, and a rule with no permission doing nothing.

### 4. A headless node and a scriptable CLI (medium)

**NectarLink.** `nectarlink daemon` runs without a desktop and stays online on a server or NAS;
`status`, `devices`, `send`, `clip`, `ring`, `toggle`, `unpair`, `pair` and `stop` talk to it. Pairing
is only when a person runs `nectarlink pair` and compares the code. Sources:
`core/nectarlink-cli/src/daemon/{mod,config,control,rpc}.rs`, guide `headless.md`.

**This fork.** The Mac app owns the session. `docs/local-api.md` exposes `status`, `send`,
`clipboard`, task alerts and layout while the app runs; `tools/twindesk-mcp` is a Debug client. There
is no daemon and no general CLI.

**Design.** A `twindesk-node` entry point that loads the existing session server and pairing code with
no window (the same modules `mac/main.js` starts, behind a flag), plus a thin CLI over the Local API:
`twindesk status|send|clip|ring|toggle|unpair|pair|stop`. Pairing prints the six digits and waits for
a yes in the terminal and a tap on the phone; it never accepts a pairing by itself. Received files go
to one configured folder. Screen, input and app-window features are not offered headless. Tests:
start and stop, no pairing without a person, CLI round-trip against a loopback node, and the same
token check as the app.

### 5. Rich clipboard flavors (medium)

**NectarLink.** Its Mac clipboard reads and writes text with HTML and RTF alongside it, and reads
and writes file URLs; the guide says HTML text, images and files cross devices. Sources:
`desktop/app/src/mac/clipboard.rs` (`Clip::Text { text, html, rtf }`, `read_files`, `write_files`),
`core/nectarlink-core/src/clipboard.rs`, guide `clipboard.md`.

**This fork.** `mac/clipboard.js` reads and writes plain text and images (`shared/clipimage.js`);
`shared/clipsync.js` knows the kinds `text`, `image` and `files` for the newest-copy notice, but no
file contents are bridged. `shared/clipact.js` already offers link, mail and call chips. Concealed
items and skip-app rules are stronger here and stay.

**Design.** Keep plain text as the wire value and add optional flavors: `html` as an alternate
rendering of the same text, and `fileUrls` as a manifest. A receiver pastes HTML where it can and
falls back to text. A file manifest becomes an ordinary file offer (the Files path) when the person
pastes, so no new transfer engine is needed. Advertise `clip.html` and `clip.files` in `clip.policy`;
an older peer gets text only. Cap HTML like text (`maxKB`), never include a concealed item, and keep
one-time codes out of history as now. Tests: HTML with a text fallback to an older peer, file URLs
to an offer and never a silent send, concealed item still skipped, and history unchanged.

## Smaller candidates

Recorded, not designed in full, because the value is lower or the surface is one person's:

- Home layout per phone: NectarLink keeps a layout per phone (`desktop/app/src/home_layout.rs`). The
  fork's device tiles are customizable (`shared/ui-device-parts.js`) but the key is not per phone.
- Clipboard history by age: the fork has a size and a pause (`mac/clipboard-history.js`), not a
  7-day expiry.
- A disconnect alert on the computer when the phone stays away (NectarLink guide `notifications.md`).
- The phone's wallpaper as the device card picture (NectarLink guide `home.md`); cosmetic.

## Limits

- No build or device ran. NectarLink's Mac app was read, not executed.
- The public NectarLink main moves quickly; the cited paths were checked at `d52ee4fe`, and a
  later comparison should recheck them rather than assume the line numbers.
- A family marked covered above means the fork has the feature, not that every option matches.
  The five findings are the differences that looked practical on this owner's devices.

# ReZume

Go on with what you were doing on the other device: the browser tab, the document, or the phone app
in use there. It works between two Macs and between a Mac and a
phone.

In Multi-device it works with one device of the mesh at a time, picked on the ReZume page under
**ReZume with** (`shared/rezume-solo.js`, `settings.rezume.with`). The pick is mutual between computers:
A picks C, so C is told (`rz.partner {on: true, at}`) and is with A, and whoever either was with before
is told it's over (`rz.partner {on: false}`). Picks made while apart are said again as the two meet
(`again: true`); the newer one wins. Forget clears the pick, so a later pairing under the same id
inherits nothing. A phone takes no part: picking it is the computer's own choice, and
with nothing picked, a phone that is the only device connected is the one. Documents go through Files,
which is the selected device's, so the partner is selected while a document goes (as crossing to it
with the pointer does). App windows and documents edited in place stay one-to-one.

Off until it's turned on (the ReZume tab on a computer, the ReZume page on the phone). Until the
pair has it on, nothing is read and no permission is asked: while the other side has it off, the
front app is not read here either. It's one switch for the pair: turned on or off on either
side, the other follows while they're connected (`pair.sync`, key `rezume`).

## What goes

| From | What | How it's read | Opens on the other side |
|---|---|---|---|
| Mac | Browser tab | Safari and Chromium browsers through Apple Events (macOS asks once per browser); Firefox from its session file | Default browser, or the phone app that owns the link |
| Mac | Document | The front window's `AXDocument` (System Events: asked once); an app without one (VLC, IINA) that names a picture, video or PDF in its title: Spotlight's most lately used file of that name | Its file comes across (`file.offer` drop `rezume`) and opens |
| Phone | Browser tab | The address bar by its view id (TwinDesk's Accessibility, full app) | Default browser |
| Phone | App | The app in front (Accessibility), or through wireless debugging when Accessibility is off | A phone window (Mirror apps; needs wireless debugging) |
| Computer | App window | The app in front when it shows no web page or document (off by default: ReZume › App windows, on both computers) | Its windows, streamed one by one as the Apps tab's are |

A browser tab showing a local file (`file:///…`, a PDF in Edge, Chrome, Firefox or Safari) is offered as that document, never as a link (`shared/docfind.js`, which also reads VLC's list and finds a folder's next file). Only `http` and `https` addresses are ever opened. A browser always sends its tab's link, never its
window; a video (YouTube, Vimeo, Twitch, Dailymotion, a video file) opens at the second it was at
in the Mac browser when it permits JavaScript from Apple Events. A document's path never leaves the device: only its name and size do, and the file
goes only to a side that asked for it.

A Chromium browser's private window is never offered: its window's `mode` says incognito before its
tab is read, so no address, title or document of it is taken. A browser whose window has no `mode`
(or refuses it) is read as before. Safari has no scripting property for a private window (its
dictionary on disk offers none), and Firefox is read through System Events, which doesn't say
either: a private window in those can't be told apart, and its tab is offered like any other. On
Android, Chrome's own markers are what the phone can see (the address bar's incognito badge, or its
private new-tab page's icon and title); a loaded private page hides the badge, so it can't be told
apart there either.

## Documents: Preview, Edit or Window

- **Preview** (the default): a copy, kept in the cache folder (`TwinDesk ReZume` in the system's
  temporary folder) and removed when TwinDesk quits, or at once when it arrives after ReZume was
  switched off or the wait ran out.
- **Edit** (ReZume › Edit documents in place, on both computers): the file itself is shared for
  the session (`shared/rzlive.js`): WebDAV over TLS with the session's certificate, which the other
  computer pins from the session, and a secret token in the path. Only that file and the files the
  app makes next to it while it saves (Word's lock file and temporary copy) can be listed, read or
  written. The other computer mounts it as it mounts the phone drive in Finder on the Mac and opens it there; saving saves the original. Unmounted when the
  session ends or TwinDesk quits.
- **Window**: the app's own window, when App windows is on and the app is allowed.

When more than one way is possible and the window is one of them, a chooser asks in the middle of
the screen (`shared/rzpick.js`: Preview, Edit, Window; keys 1–3, Escape cancels). With only Preview
and Edit, Edit is used without asking.

## Allowlists

ReZume › Windows from these apps / Documents from these apps: every app found so far (the first
time its window could go, or one of its documents was offered), with a switch, how often it was
sent and when, and Remove. Allow newly found apps (on by default) decides whether a new app starts
allowed; off, it's listed but blocked until it's switched on. Kept in the settings (`windowApps`,
`fileApps`).

## App windows

The windows of the app are streamed the way the Apps tab streams them (`papp.*` and `rtc2` kind
`window`: `mac/appsend.js`), independent of the
Apps tab's own switch. Closing the copy on the other computer only stops that copy. On a Mac, the
streamed windows wait on TwinDesk's virtual display (created for them while screen sharing is off),
where the other computer's clicks still reach them; with the virtual display turned off they go
past the right edge of the screens, where only the keyboard reaches them. They come back to the
main display when streaming stops. The Apps tab opens each Mac window on its own stream.

## Where it shows

On a computer, each one can be switched on or off (ReZume › Where it shows):

- **Dock**: a button with the app's icon ("Continue … from Pixel"). Click it to go on.
  The icon is managed by `mac/dockstub.js`.
- **Menu bar**: Continue …, and Send … to (opens what was last in front here on the other side now).
- **Notification**: off by default (every tab switch on the other device would bring one up).
- **Apps tab and Phone page**: the same card as on the ReZume tab.

On the phone: a quiet notification (replaced by the next), the ReZume page, and **Open on computer**
in the share sheet (there only while ReZume is on). Something sent with Send to opens at once when
TwinDesk may show over other apps; otherwise its notification rings once.

In Multi-device, a 2–4 key shortcut on the ReZume tab runs Send to for the device ReZume is with. It is
registered only while that device is connected and ReZume is on. Clear stays available while a shortcut
is saved, including when the row is dimmed. A jump shortcut or the cursor lock key is refused, and the
row names it. A press sends nothing when there is no fresh item, when Send from this computer is off, or when
ReZume is off on the other side (not even a tab opened on a phone through wireless debugging).

## Protocol

`rz.policy` (with `windows`, `live`), `rz.offer` (kind `window`; a document's `live` and `window`),
`rz.clear`, `rz.take` (`how`: `copy`, `live`, `window`), `rz.done` (`live`: where the shared file
is) (shared/protocol.js). A side offers only
to one whose `rz.policy` says on, so an older app never gets any. Code: `shared/rezume.js` (core),
`shared/rezume-shelf.js` (taskbar and notification), `shared/ui-rezume.js` (tab),
`shared/browsertabs.js`, each platform's `activity.js`, Android's `Rezume.kt`. Live documents: `shared/rzlive.js`; the chooser: `shared/rzpick.js`. Tests:
`node shared/test/rezume.js`, `node shared/test/rezume-guards.js`, `node shared/test/rzlive.js`, `node shared/test/docfind.js`.

# iOS Share extension: cancel, late callback and temp-file cleanup

Branch `t3/3882f3c3`, base `4dac908a`.

## What the extension staged, and where it was cleaned

- Staged: `collect` (`ShareViewController.swift`) wrote every shared payload under
  `<temporaryDirectory>/<UUID>/<item>/`: copies from `loadFileRepresentation`, a file URL, `Data`,
  or JPEG bytes from an image.
- Cleaned before this lane: only `pump()`, one file after its bytes were sent. The session folder
  and its item folders stayed after a normal send, and every staged file stayed after the Cancel
  button, the computer picker's Cancel, a failed send, or `notRunning()`.
- Late callback: `collect`'s completion ran `self.q.async { self.deliver(items) }` with no check, so
  providers that answered after Cancel still opened a connection, sent the files and could call
  `completeRequest` after `cancelRequest`.

Defect: confirmed (staged files leaked; a late callback still delivered).

## The seam: `ios/Share/ShareSession.swift`

One session owns one folder (`<root>/<UUID>/`, root injectable, default `temporaryDirectory`) and
is its only writer and remover: `begin`, `subdirectory`, `stage` (copy or data), `remove`,
`cancel`, `finish`. `cancel`/`finish` close it first, then remove only its own folder, and return
false when it is already closed, so a late callback acts once and never completes a cancelled
request. `stage`/`subdirectory` refuse a closed session, and every path must be inside the
session's own folder, so a stale callback cannot write to or remove a newer session's files. The
lock covers the check, not the copy, so a cancel on the main thread never waits behind a large
payload.

`ShareViewController` uses it for the three copy/write sites, the per-item folder, the sent-file
removal, `deliver` (returns once closed) and `close` (finish or cancel exactly once).

## Added: `ios/test/share-session.swift`

Runs `ShareSession` alone against a disposable directory of fake payloads, with two sessions on
one root: a normal completion removes only its own files; a cancel mid-way removes only its own; a
late callback after the cancel stages nothing, creates no folder, cannot remove the newer
session's file, cannot finish, cancel or reopen; an open session refuses a path outside its
folder. No device, share sheet, app, network or signing.

## Exits

- `xcrun swiftc -o "$d/share-session" ios/Share/ShareSession.swift ios/test/share-session.swift && "$d/share-session"` -> **exit 0**, `share session: normal completion, cancel and a late callback stay in their own session`
- One behavior removed at a time (scratch copies under `~/orca/tmp`, not committed), same fixture:
  - `finish()` without the folder removal -> **exit 133**, `Precondition failed: a finished session leaves no staged files`
  - `cancel()` without the folder removal -> **exit 133**, `Precondition failed: a cancelled session leaves no staged files`
  - `stage`/`subdirectory` without the closed check -> **exit 133**, line 70 (the late callback recreated the folder)
  - `remove` without the folder check -> **exit 133**, line 72 (it removed the newer session's file)
  - `isOpen` always true -> **exit 133**, line 61
- `xcrun swiftc -typecheck -swift-version 5 -sdk <iphonesimulator SDK> -target arm64-apple-ios17.0-simulator ios/Share/ShareViewController.swift ios/Share/ShareSession.swift ios/TwinDesk/Core/I18n.swift` -> **exit 0**

## Docs row (`docs/tests.md` is read-only in this lane)

| Use case | Rule | Expected, including the deny | Evidence | Type | Status |
|---|---|---|---|---|---|
| Share session staging and cleanup | A session touches only its own staged files | A normal completion and a cancel remove that session's folder and leave a newer session's files. A late callback after cancel writes nothing, creates nothing, finishes nothing and removes nothing of the newer session. An open session refuses a path outside its folder | `ios/test/share-session.swift` | unit (swiftc, local) | existing |

No device, screen input, signing, install, version bump, `UPSTREAMS.md` or `docs/tests.md` edit.

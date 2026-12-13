# iOS Share extension: one owner for completion, cancel and timeout

Branch `t3/69312441`, base `ee6fc5c3`.

## Who owned the ending before

- `ShareViewController.finished` (a main-thread UI flag) decided in `close()`: finished -> `session.finish()` + `completeRequest`, else `session.cancel()` + `cancelRequest`.
- `show(done:)` set `finished` from any callback, including one that answered after Cancel. A late success could make the Cancel tap complete the request instead of cancelling it.
- A timeout only showed the card and left the session open: a late callback could still complete, and the timed-out `readLine` kept receiving, so it could consume the next line before the next reader saw it.

## The fix

- `ios/Share/ShareSession.swift`: `End` (`.completed`, `.cancelled`, `.timedOut`), `end(_:)` (the first answer closes the session, removes its folder and returns; every later answer gets nil) and `dismiss()` (the request's outcome, once). `begin()` refuses to reopen an ended session.
- `ios/Share/ShareViewController.swift`: `finished` is gone. `end`/`finish`/`dismiss` are the only path to `completeRequest`/`cancelRequest`; `close()` cancels while open and dismisses once ended; every Done card goes through `finish`; a timeout ends the session at once (the card stays, Done completes); `readLine` stops after its answer; the send pump and stall watcher stop once closed.

## What the fixture covers

`ios/test/share-session.swift` drives `ShareSession` itself (the policy the controller calls, no parallel copy): cancel then a late success, timeout then a late callback, normal completion, two callbacks in a row, one dismissal, folder removal, no reopen, paths outside the folder. It does not cover the UIKit wiring (button, alert, the End -> request mapping); that part is typechecked against the simulator SDK, not executed.

## Exits

- `xcrun swiftc -o "$d/share-session" ios/Share/ShareSession.swift ios/test/share-session.swift && "$d/share-session"` -> **exit 0**, `share session: normal completion, cancel, timeout and a late callback end once`
- `xcrun swiftc -typecheck -swift-version 5 -sdk <iphonesimulator SDK> -target arm64-apple-ios17.0-simulator ios/Share/ShareViewController.swift ios/Share/ShareSession.swift ios/TwinDesk/Core/I18n.swift` -> **exit 0**
- One behavior removed at a time (scratch copies under `~/orca/tmp/twindesk-share-mut.MLBg4L`, not committed), same fixture:
  - `end` returns the answer after it already ended -> **exit 133**, `a late callback cannot end it again`
  - `dismiss` not one-shot -> **exit 133**, `the request is dismissed once`
  - `end` without folder removal -> **exit 133**, `a finished session leaves no staged files`
  - `begin` may reopen -> **exit 133**, `a late callback cannot reopen the session`

## Docs row (`docs/tests.md` is read-only in this lane)

| Use case | Rule | Expected, including the deny | Evidence | Type | Status |
|---|---|---|---|---|---|
| Share extension ending | Completion, cancel and timeout have one owner | The first answer ends the session and removes its files. A late success after cancel, a late callback after timeout, or a second callback changes nothing, cannot reopen it, and the request is dismissed once | `ios/test/share-session.swift` | unit (swiftc, local) | existing |

No device, screen input, signing, install, CI, push, version bump, `UPSTREAMS.md` or `docs/tests.md` edit.

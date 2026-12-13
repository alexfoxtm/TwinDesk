# iOS Share extension: Cancel is atomic with starting a connection

Branch `t3/8a036df3`, base `6dbbb54e`.

## The gap

`deliver` checked `session.isOpen` and then created, assigned and started the
`NWConnection` as separate steps. A Cancel (or timeout) could land between them: the
connection was started after the ending, its `.ready` callback sent `hello`, and a
line callback could still deliver. `close()` also cancelled `conn` before ending, so a
connection assigned just afterwards was never cancelled.

## The fix

- `ios/Share/ShareSession.swift`: `whileOpen(_:)` checks `active` and runs the body
  under the same lock. A Cancel or timeout cannot land between the check and the work;
  it runs after it. The body must be quick and must not call back into the session.
- `ios/Share/ShareViewController.swift`:
  - connection creation, `conn = c`, the state handler and `c.start(queue:)` are one
    `whileOpen` step;
  - `.ready` re-checks `isOpen` before sending, and `.failed`/`.waiting` says nothing
    once ended (a Cancel fails the connection);
  - `line` and each file chunk send go through `whileOpen`;
  - `readLine` consumes no more lines once ended;
  - `end` cancels `conn` after `session.end` returns, and `close` no longer cancels
    before deciding, so whatever start won the race is cancelled.
- `ios/test/share-session.swift`: a concurrent fixture runs the ending while a
  `whileOpen` start is in progress, for both cancel and timeout. It asserts the
  ending cannot complete inside the start, then that `.ready` and line callbacks do
  nothing, the newer session's file is neither overwritten nor removed, and the
  request is dismissed with the first ending.

## Exits

- `xcrun swiftc -o "$d/share-session" ios/Share/ShareSession.swift ios/test/share-session.swift && "$d/share-session"` -> **exit 0**, `share session: normal completion, cancel, timeout and a late callback end once`
- `xcrun swiftc -typecheck -sdk <iphonesimulator SDK> -target arm64-apple-ios16.0-simulator ios/Share/ShareSession.swift ios/Share/ShareViewController.swift ios/TwinDesk/Core/I18n.swift` -> **exit 0** (no errors or warnings; the UIKit wiring is typechecked only)
- Same fixture against the pre-fix `ShareSession.swift` (from `HEAD`) -> **exit 1**, no member `whileOpen`
- Same fixture against a scratch copy whose `whileOpen` only guards without holding the lock (`~/orca/tmp/twindesk-share-session-naive.*`, not committed) -> **exit 133**, `a cancelled must not land between the check and the start`

## Docs row (`docs/tests.md` is read-only in this lane)

| Use case | Rule | Expected, including the deny | Evidence | Type | Status |
|---|---|---|---|---|---|
| Share extension start after the ending | A Cancel or timeout cannot start, send or clean after the check | A `whileOpen` connection start finishes before the ending applies. A `.ready` or line callback after cancel or timeout does nothing, and the ended session neither writes into nor removes a newer session's files | `ios/test/share-session.swift` | unit (swiftc, local) | existing |

## Not run here

No Gradle task applies: this is an iOS-only Swift change. At the next allowed run,
re-run the Swift fixture and the Share typecheck (or a full `ios/build.sh`).

No device, screen input, signing, install, CI, push, version bump, `UPSTREAMS.md` or
`docs/tests.md` edit.

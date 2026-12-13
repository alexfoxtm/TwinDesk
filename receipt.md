# iOS Share extension: a late callback changes no card

Branch `t3/b92d29dc`, base `77b8ac40`.

## The gap

`ShareSession` already owned the ending and the one dismissal, but the card did not go through
it. `ShareViewController.finish` ended the share and then called `show(done: true)`
unconditionally: after Cancel, a late success or timeout repainted the card as done (Sent,
Couldn't send, TwinDesk stopped answering). Progress updates and the computer alert checked
`isOpen` at their call site only, so a Cancel between the check and applying them could still
change the card, and an alert row could start the request again after the end.

## The fix

- `ios/Share/ShareSession.swift`: `Card` (`.progress`, `.final(End)`) and `update(_:_:)`. Progress
  runs only while the share is open; the final card runs once, only for the ending that won and
  before the request is dismissed. The check and the update are one step under the lock.
- `ios/Share/ShareViewController.swift`: `show` applies its card through `update` on the main
  queue, the progress bar does too, and `finish` shows `.final(how)`. The computer alert is
  presented through `.progress`, and a row tapped after the end starts nothing.
- `ios/test/share-session.swift`: cancel then a late progress, success and timeout; timeout then
  a late success; a second final card; a card after the dismissal; the winning card still shows;
  one dismissal. The existing start race still covers a late `.ready`/line starting nothing.

## Exits

- Fixture, `xcrun swiftc -o <d>/share-session ios/Share/ShareSession.swift ios/test/share-session.swift && <d>/share-session` -> compile **exit 0**, run **exit 0**, `share session: normal completion, cancel, timeout and a late callback end once`.
- Simulator typecheck, `xcrun swiftc -typecheck -swift-version 5 -sdk <iphonesimulator SDK> -target arm64-apple-ios16.0-simulator ios/Share/ShareViewController.swift ios/Share/ShareSession.swift ios/TwinDesk/Core/I18n.swift` -> **exit 0**.
- Same fixture against `HEAD`'s `ShareSession.swift` -> compile **exit 1**, `value of type 'ShareSession' has no member 'update'`.
- One behaviour removed at a time (scratch copies under `~/orca/tmp/twindesk-share-card.Jy4qcD`, not committed), same fixture:
  - progress ignores the ending -> **exit 133**, `a late progress after Cancel changes no card`
  - final ignores which ending -> **exit 133**, `a late success after Cancel changes no card`
  - final ignores the dismissal -> **exit 133**, `a card after the dismissal changes nothing`
  - final not once -> **exit 133**, `the final card shows once`
  - dismiss not once -> **exit 133**, `the request is dismissed once`
  - timeout-only copy of the fixture, final ignores which ending -> **exit 133**, `a late success after a timeout changes no card`

## Docs row (`docs/tests.md` is read-only in this lane)

| Use case | Rule | Expected, including the deny | Evidence | Type | Status |
|---|---|---|---|---|---|
| Share extension card | Only the open request, or the ending that won, changes the card | Progress updates only while open. After Cancel, a late progress, success or timeout changes nothing and starts no request. After a timeout, a late success changes nothing. The final card shows once for its ending, never after dismissal, and the request is dismissed once | `ios/test/share-session.swift` | unit (swiftc, local) | existing |

## Not run here

No full app build or install: this lane allows no new release build, signing, install, device or
CI run. The Share target is typechecked against the simulator SDK instead.

No device, screen input, signing, install, CI, push, version bump, `UPSTREAMS.md` or
`docs/tests.md` edit.

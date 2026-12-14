# iOS Share: the deferred picker after a second Cancel (T3 follow-up)

Branch `t3/b646b468`, base `47c63740`. Production code unchanged: the gap is already closed.

## The check

Every deferred UI continuation in `ios/Share/ShareViewController.swift` was traced against
"a second Cancel in a new generation while the first generation's continuation is pending":

- **Computer picker** (`chooseComputer`): the `DispatchQueue.main.async` presentation runs
  `session.update(.progress) { present(alert) }` — after that generation's Cancel the update
  returns false and `present` is never called. An alert row's start re-checks `isOpen` on `q`
  and its send goes through `whileOpen`; the alert's Cancel goes through `close()` → `end()`,
  which returns nil once ended.
- **Card and progress**: `show` and the send progress bar apply through `update(_:_:)` on the
  main queue, so a late progress or final card changes nothing after the ending/dismissal.
- **Dismissal**: `dismiss()` and the delayed `asyncAfter` dismiss call `session.dismiss()`,
  which hands out the ending once; each targets only its own controller's `extensionContext`.
- **Generations**: every deferred closure captures its own controller's `let session`, views
  and context — a newer request has a different instance, and an ended session cannot reopen
  (`begin` refuses once `ended != nil`). An old continuation therefore holds no reference to
  the new generation's UI and, after its own Cancel and dismissal, every guard refuses it.

## Closing commit

`d5985d73` ("iOS Share: a late callback changes no card and starts nothing", T1): the alert
presentation, card, progress bar and alert-row start all route through `ShareSession.update`
/ `whileOpen`. The one ending and one dismissal it builds on are `d826d9cb` and `9020bf87`.

## The added case

`ios/test/share-session.swift` case 8: the older generation's deferred picker (and an old
alert row's start) run only after that generation was cancelled and dismissed and a newer
generation began. The old continuation presents and starts nothing, cannot end or dismiss
again, and leaves the new generation open to end with its own ending.

## Exits (scratch under `~/orca/tmp/twindesk-share-gen`, log `all.log`)

- Fixture `xcrun swiftc ios/Share/ShareSession.swift ios/test/share-session.swift` → compile
  **exit 0**, run **exit 0** (`share session: normal completion, cancel, timeout and a late
  callback end once`).
- Scratch isolation of case 8 against the real session → compile **exit 0**, run **exit 0**
  (`gen check ok`).
- Same isolation against a scratch session with the `.progress` guard removed → compile
  **exit 0**, run **exit 133**, `the old generation's deferred picker after a second Cancel
  presents nothing` — the case bites exactly where it should.

## Docs row (`docs/tests.md` is read-only in this lane)

| Use case | Rule | Expected, including the deny | Evidence | Type | Status |
|---|---|---|---|---|---|
| Share extension card & picker | Only the open request, or the ending that won, presents or changes UI | After a generation's Cancel and dismissal, its deferred picker presentation and alert-row start do nothing, even once a newer generation has begun; the newer generation still presents, ends and dismisses with its own ending | `ios/test/share-session.swift` case 8 | unit (swiftc, local) | existing |

## Not run here

No app build, signing, install, device, CI, push or version bump, per this lane's rules. The
change touches only the fixture, so no simulator typecheck was needed.

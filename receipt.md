# Broadcast extension: the encoder is released exactly once

Branch `t3/9b3676de`, base `77b8ac40`. No version bump, no device, no screen capture.

## What changed

`ios/Broadcast/SampleHandler.swift`

- `broadcastFinished()` and `end()` now share one `finish(_:_:)` path. A `finished` flag makes it
  run once per broadcast: a stop, a connection error, or ReplayKit's own finish releases the
  encoder and closes the connection; a later `broadcastFinished`, or a callback from an old
  session, finds it done and does nothing.
- `releaseSession()` is the only place a `VTCompressionSession` is invalidated (start, size
  change, finish), so a session is never invalidated twice and a late finish cannot touch the
  next instance's encoder. `broadcastStarted` resets `finished` and starts from no session.
- `encoderReleases` counts those releases; the fixture reads it. The app does not.

`ios/test/broadcast-session.swift` (run by `ios/test/run-broadcast-session.py`, unchanged)

- Synthetic 64x48 BGRA frames through the real `processSampleBuffer` entrypoint (no capture), an
  AppPeer packet count, and rows F–H:
  - F: the app's stop releases the encoder once; a late `broadcastFinished` releases nothing
    again and sends no stopped frame.
  - G: a connection error releases it once; the late finish adds nothing.
  - H: after a finish, the same instance restarts, encodes again, and its own stop releases once.

## Docs row

| Broadcast extension encoder lifetime | One release after stop or error; a late broadcastFinished does no work again; a new instance starts clean | F: the app's stop finishes once and releases the encoder once, then a late broadcastFinished adds no release and no stopped frame. G: a connection error releases once, the late finish adds nothing. H: after a finish the same instance encodes again and its stop releases once | [SampleHandler.swift](ios/Broadcast/SampleHandler.swift) · [broadcast-session.swift](ios/test/broadcast-session.swift) · [run-broadcast-session.py](ios/test/run-broadcast-session.py) | unit (swiftc, macOS offline fixture) | existing |

## Exits

- `python3 ios/test/run-broadcast-session.py` -> exit 0,
  `broadcast-session: completion and cancel are per session; stale callbacks change nothing; the encoder is released once.`
- Same fixture against the pre-fix handler (HEAD's `SampleHandler.swift` plus only the counter) ->
  exit 1, `broadcast-session: 7 failed`: F (stop release 0, late finish released again), G (error
  release, late finish), H (cancel release, stop release, late finish).
- `xcrun --sdk iphonesimulator swiftc -typecheck -swift-version 5 -target arm64-apple-ios17.0-simulator ios/Broadcast/SampleHandler.swift <tr stub>` -> exit 0 (SDK 27.2).

No files outside this worktree were touched; the pre-fix copy lived in `/tmp/td-old`.

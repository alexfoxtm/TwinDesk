# Broadcast extension: a resolution change ends the old encoder, starts exactly one new one

Branch `t3/86994ae2`, base `47c63740`. No version bump, no device, no screen capture, no push.

## What changed

`ios/Broadcast/SampleHandler.swift`

- Encode completions now carry the encoder generation they were submitted under
  (`encoderGeneration`, bumped in `configure` at every new encoder) and are dropped when a
  different encoder is current. A size change replaced the `VTCompressionSession` but its
  completions checked only the connection, so the old encoder's late config/frame packets were
  sent under the new session's hello. The same fence covers settings-triggered re-creations
  (`parse` size/bitrate change) and restarts.
- While nobody watches (`!wanted`, sizing only), the early return ran before the size check, so
  a resolution change was frozen until a watcher arrived: the old encoder stayed and the hello
  kept the old size. The unwatched path now compares the raw buffer's size/orientation against
  the sized-from values (no transfer or rotation) and falls through to the normal resize path
  only on a change, so the old encoder ends and the new size is said at once. Same-size
  unwatched frames still return before any work.

`ios/test/broadcast-session.swift` (run by `ios/test/run-broadcast-session.py`, unchanged)

- Synthetic frames at two resolutions (64x48, then 96x64) through the real
  `processSampleBuffer`; the AppPeer now also records hello sizes and a hello/packet event log.
  - I: the change releases the old encoder exactly once, sends exactly one new hello carrying
    the new size, and the new encoder encodes; a frame captured before the change (earlier
    timestamp) delivered after it releases nothing, starts nothing, sends nothing, and the new
    encoder keeps encoding. (A later-timestamp old-size frame would be a genuine second change
    and re-sizes through the same path, once.)
  - J: an old-size frame submitted just before the change: only the new keyframe's config and
    frame follow the new hello (2 packets), never the old encoder's late output.
  - K: an unwatched change re-sizes once (one release, one new hello); the same size again does
    nothing; the resized encoder encodes once watched, with no second encoder.
  - Session restart stays as rows A-H prove it.

## Docs row

| Broadcast extension resolution change | One release and one new encoder per change; late old-encoder output dropped; unwatched changes re-sized | I: the change releases once, one hello at the new size, a late pre-change frame does nothing and the new encoder keeps encoding. J: only the new keyframe follows the new hello. K: an unwatched change releases once and says the new size once | [SampleHandler.swift](ios/Broadcast/SampleHandler.swift) · [broadcast-session.swift](ios/test/broadcast-session.swift) · [run-broadcast-session.py](ios/test/run-broadcast-session.py) | unit (swiftc, macOS offline fixture) | existing |

## Exits

- `python3 ios/test/run-broadcast-session.py` -> exit 0 (three consecutive runs),
  `broadcast-session: completion and cancel are per session; stale callbacks change nothing; the encoder is released once; a size change ends the old encoder and starts exactly one new one.`
- Same fixture against the pre-fix handler (HEAD's `SampleHandler.swift`, test unchanged) ->
  exit 1, `broadcast-session: 4 failed`: J (4 packets after the new hello: the old encoder's
  config+frame sent under it), K (unwatched change ignored: no new hello, no release). Row I's
  wanted-change asserts already held pre-fix.
- `xcrun --sdk iphonesimulator swiftc -typecheck -swift-version 5 -target arm64-apple-ios17.0-simulator ios/Broadcast/SampleHandler.swift <tr stub>` -> exit 0 (SDK 27.2).

No files outside this worktree were touched; the pre-fix copy lived in `/tmp/bc-old`.

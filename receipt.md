# Broadcast extension: a failed encoder replacement retires the old generation first

Branch `t3/1005d0cb`, base `cc1d2797`. No version bump, no device, no screen capture, no push.

## What changed

`ios/Broadcast/SampleHandler.swift`

- The encoder generation is now bumped when an encoder is **retired** (`releaseSession`), before
  `VTCompressionSessionCompleteFrames` can deliver its queued output, instead of when a new one is
  configured. `configure` no longer bumps it.
- Why: `makeSession` released the old encoder, then tried two creations. When both failed it
  returned without a new `configure`, so the generation never changed and the old encoder's
  flushed/queued completion still passed the generation check and was sent under the stale
  `sentConfig`/size. A failed create now leaves no admissible old output, and the next retry
  creates one new encoder with a clean hello/config.

`ios/test/broadcast-session.swift` (run by `ios/test/run-broadcast-session.py`, unchanged)

- A fake encoder substitutes only the two calls that decide admissibility:
  - `VTCompressionSessionCreate` counts attempts, can fail the next N, and otherwise delegates to
    the real VideoToolbox symbol (found with `dlsym`).
  - `VTCompressionSessionEncodeFrame` builds a real H.264 sample buffer (valid SPS/PPS + one AVCC
    NAL) so the production packet builder still runs; it can hold a completion instead of
    delivering it.
  - `VTCompressionSessionCompleteFrames` delivers what is held for that session, as a release
    flushes real queued output.
- L: after the first encoder encodes, one frame's completion is held; the next frame changes the
  size with two forced create failures. Both attempts are made, the old encoder is released once,
  no hello is announced and **0 stale packets** are sent. Then a normal retry starts exactly one
  encoder, its hello carries the new size, and it encodes.
- A-H and I-K still pass unchanged against the substituted encoder.

## Docs row

| Broadcast extension resolution change | Retire an encoder's generation before its queued output is flushed, even when the replacement cannot be created; a failed create sends nothing and the retry starts one clean encoder | L: with two forced create failures, the held old-encoder output sends 0 packets and 0 hellos, the old encoder is released once; the retry sends one hello at the new size and encodes | [SampleHandler.swift](ios/Broadcast/SampleHandler.swift) · [broadcast-session.swift](ios/test/broadcast-session.swift) · [run-broadcast-session.py](ios/test/run-broadcast-session.py) | unit (swiftc, macOS offline fixture) | existing |

## Exits

- `python3 ios/test/run-broadcast-session.py` -> exit 0,
  `broadcast-session: completion and cancel are per session; stale callbacks change nothing; the encoder is released once; a size change ends the old encoder and starts exactly one new one.`
- Same fixture against the pre-fix handler (generation bumped in `configure`, not `releaseSession`)
  -> exit 1, `fail: L: a failed replacement sends no stale old-encoder output: 1`.
- `xcrun --sdk iphonesimulator swiftc -typecheck -swift-version 5 -target arm64-apple-ios17.0-simulator ios/Broadcast/SampleHandler.swift <tr stub>` -> exit 0 (SDK 27.2).

No files outside this worktree were touched.

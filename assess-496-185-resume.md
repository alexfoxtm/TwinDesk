# Assessment: transfer resume (upstream #496, #185 residual)

- Upstream: [InukaAsith/TwinDesk#496](https://github.com/InukaAsith/TwinDesk/issues/496) "File transfers repeatedly interrupted: session socket closed (1006) mid-transfer, queued files stuck and reconnect does not resume", opened 2026-12-13 by SUZQ. Still open: the owner answered that he would work on it; no linked branch or PR.
- Assessed tree: `t3-resume-scope` at `962b448f`; branch `t3-resume-scope`, made from `962b448f`.
- Scope: resuming an interrupted file transfer on the fastfile/fx2 paths. #496's Windows host falls under the standing exclusion (Windows and Linux hosts retired 2026-12-11, `UPSTREAMS.md:23`); its "dead shell after reconnect" half is session liveness, not resume.
- Verdict: **DECLINE-AS-FIX**. It is a feature, not a small fix; the owner has to choose its scope.

## What the fork already has

The fork carries the whole resume handshake between two Macs, from the owner's own commits `c3e46a8a` ("Resume a file from the ranges the sender has checked") and `76c8ae46` ("Restart a file unless the sender checked the kept ranges"), both 2026-12-10 on fork `main` and not upstream. The receiver proposes the complete leading range hashes it holds, the sender checks them against its file, answers `file.resume {off}`, and the transfer skips the verified part on the chunk path and on fx2. Nothing of this is a port of #496; upstream has no patch for it.

## Where offsets live today

The authoritative unit is not a byte offset but the list of range hashes over `plan(size)` (`shared/fx2-engine.js:46-54`: max 8 MiB ranges, 4 ranges, 1 MiB alignment; the plan is mirrored in `android/.../Fx2.kt:23` and `ios/TwinDesk/Core/Fx2.swift`). The byte offset is derived: `ranges[k].off`.

| Layer | State kept | Where |
|---|---|---|
| Wire, receiver → sender | `resume`: hex SHA-256 per complete leading range | `file.accept`, `shared/protocol.js:180` |
| Wire, sender → receiver | `off`: the byte offset to start at | `file.resume`, `shared/protocol.js:181` |
| Wire, chunk path | `off` on the first chunk after a resume | `mac/filesend.js:401`, checked at `mac/drop.js:1416-1418` |
| Wire, end | `fx2`: every range's hash | `shared/fastfile.js:250-255`; `docs/protocol.md:422-425` |
| Receiver (Mac) | `kept` Map: per rel `{size, k, hashes, off, tmp, stage, final, key, reservation, hash, at}`; 20 batches, 7 days, **memory only** | `mac/drop.js:300`, `:1655-1692`, `:1637-1643` |
| Receiver write cursor | `t.pos`, `t.have`, `t.resumeOk`, `t.rangeHashes` | `mac/drop.js:1147-1155`, `:1706-1727`, `:1430-1446` |
| Sender (Mac) | `f.resumeAsked`, `f.off`, `f.have`, `f.hash` | `mac/filesend.js:110`, `:378-387`, `:388-413` |
| Sender verification | `propose` / `verify` / `hashRanges` | `shared/file-resume.js:21-33`, `:70-84`, `:37-64` |
| fx2 engine (Mac) | `haveOf` leading hashes; skipped in serve/put/pull/target; `ev: range` | `shared/fx2-engine.js:66`, `:296-303`, `:344-385`, `:411`, `:453-520` |
| Outbox (sender, disk) | paths + `cont`, survives a restart | `shared/outbox.js:10-13`, `:101-108` |
| fx (v1) | no resume: it refuses early so the chunk path takes the file | `shared/fastfile.js:333-335` |
| Phones | no proposal and no `file.resume`: accept is sent without `resume`, and `Fx2` has no `have` | `android/.../Files.kt:427-431`, `:574`, `Fx2.kt:36-42`; `ios/TwinDesk/Core/Files.swift`, `Fx2.swift`; `android-tv/.../Files.kt:80`, `:136` |

Docs: `docs/protocol.md:515-531` ("Waiting to send, Pause and the rest of a batch"); coverage row `docs/tests.md:205` ("File resume", existing, unit node).

## What a resume handshake needs

1. The receiver holds a partial that is bound to this peer, this rel and this size, with the hashes of its complete leading ranges.
2. It proposes them in `file.accept {resume}`.
3. The sender verifies each one against its own file before it skips a byte.
4. It answers `file.resume {off}`.
5. The receiver writes at that offset and tells its engine the leading ranges are already there, so nothing truncates them.
6. `file.end` carries every range's hash, and the receiver adopts the file only if they all match.
7. Both endpoints implement it, and both engines honour `have`.
8. The partial's stage, path claim and cleanup are owned across the interruption.

Steps 1-8 exist today only when both ends are Macs.

## Residual gaps

1. **Android sender** (phone → Mac, the direction left in scope): it ignores `file.accept {resume}` and never sends `file.resume`, so the Mac's proposal waits `RESUME_WAIT_MS` (3 s), is restarted, and the file goes from 0 (`mac/drop.js:1416-1418`, `shared/fastfile.js:794-826`). `Fx2.kt` also cannot skip leading ranges.
2. **Android, iOS and TV receivers** (Mac → phone): they never propose, so the Mac sender always starts at 0.
3. **Durability**: the receiver's records are memory only; an app restart loses them, and crash leftovers are swept a day later (`mac/drop.js:306-307`, comment at `:1637`).
4. iOS and TV have the same gap; TwinDesk Web does not receive files.

## Why it is not a small fix

The smallest complete cross-device unit (Android sender honouring the Mac's proposal) needs: a Kotlin port of `propose`/`verify`/`hashRanges`; the accept path, seek, first-chunk `off` and running-hash continuation in `Files.kt`; `have` support in `Fx2.kt` (or an explicit chunk-only fallback); and a Robolectric suite. That is roughly 300-600 lines over 3-4 files. The reverse direction, iOS and durability are separate work on top.

## Test strategy

- Existing unit coverage, run here: `node shared/test/file-resume.js` and `node shared/test/fx2.js`, whose four-range resumed PUT and GET are at `shared/test/fx2.js:205-245` and the wait-for-`file.resume` case at `:269-284`.
- New Kotlin (Robolectric) tests for proposal and resumed writes in the style of the Files tests, plus the fx2-disabled chunk case.
- Cross-endpoint integration: interrupt an Android → Mac send, reconnect, assert only the missing ranges go and the final digest matches; repeat with fx2 off.
- Keep the failure cases: a flipped byte in a proposed range, a changed size, another peer, no `file.resume` before the first byte (must truncate and restart), and a truncated partial.
- Read the exit code from the log, never the notification (`AGENTS.md` § 1.4).

## Size estimate and options

| Option | What it buys | Size |
|---|---|---|
| A: Mac durability | kept records survive a restart, identity-bound, with cleanup | ~200-350 lines + tests, 1 lane |
| B: Android sender | completes Android → Mac on the chunk path and fx2 | ~300-600 lines Kotlin + tests, 1-2 lanes |
| C: full feature | B + Android/iOS receivers + iOS sender + durability | ~1000-1500 lines across 3 platforms |

## Recommendation: DECLINE-AS-FIX

Reframe it as **"Resume interrupted transfers across devices"** and let the owner pick A, B or C. No protocol change is needed: both fields are optional and an older app ignores them (`docs/protocol.md:531`), so no `PROTOCOL_VERSION` bump. The cost is endpoint and state work, not protocol.

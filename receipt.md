# Receipt: Android peer rows mark stale and disconnected phones

- **Branch:** `t3/e064b667`
- **Base:** `739845e5333453324a726c92d4414df3d105bac6`
- **Implementation commit:** `0aae76052b139ceab226296f606e55e52842a797` (this receipt is the commit after it)
- **Scope:** correct fork only. No push, merge, upstream, CI, full build, signing, install, device, network or route change. `Link.kt` untouched. No version bump.

## Gap at the exact SHA

In `android/app/src/main/java/com/twindesk/android/PeerUi.kt` (base SHA), the paired list at line 148 drew every saved phone as `Paired · Not nearby`, and the nearby list drew every found phone as ready. `Found.lastSeen` and `Host.lastSeen` were never read, and the session's end left no mark. No test in `android/app/src/test` covered a stale, disconnected or dormant peer, so the gap was open.

## What changed

- `PeerPresence.kt` (new): `PeerMark` (connected, paired, lastSeen, endedAt) → `PeerPresence` (`Live`, `Recent`, `Stale`, `Dormant`). The session wins, then a session that just ended, then the saved age. `peerFreshness` words it; `PeerMarkRow` draws it. `PEER_RECENT_MS` is 2 minutes and `PEER_DORMANT_MS` is 30 days.
- `Peer.kt`: `endedAt`, set in `ended()`, so a phone that just disconnected is known as such.
- `PeerUi.kt`: both peer lists use `PeerMarkRow` with the real marks. A dormant pairing's base is `Paired`; the age follows.
- `docs/android-peer.md`: § In the list.
- Eight `assets/i18n/*.json` catalogs: the new sentences.
- `PeerPresenceTest.kt` (new): pure state and age checks, plus a Robolectric/Compose render of four fake marks.

## Coverage row (kept here, not in docs/tests.md)

| Android peer rows | A stale or disconnected phone reads differently from a live one | Four fake marks: a live session, one that just ended, one not heard for 3 hours, and a pairing not used for 40 days. Live reads Connected; the ended session reads Disconnected just now; the other two carry Last seen 3 h ago and Last seen 40 days ago. A beacon from a phone here now is recent, a stamp in the future is not old, and a dormant pairing is never called offline or expired. From `android/`, run `./gradlew :app:testFullDebugUnitTest --tests '*PeerPresenceTest' --offline` | `android/app/src/main/java/com/twindesk/android/PeerPresence.kt` · `PeerUi.kt` · `Peer.kt` · `android/app/src/test/java/com/twindesk/android/PeerPresenceTest.kt` | Robolectric and Compose (local) | new |

## Runs (exit codes from the log)

- `node shared/test/android-i18n.js` → exit 0: 1716 texts in 8 languages.
- `./gradlew :app:testFullDebugUnitTest --tests '*PeerPresenceTest' --offline` → exit 0, `BUILD SUCCESSFUL`, 3 tests, 0 failures (test XML `tests="3" failures="0"`).
- Red proof: with `peerFreshness`'s `Stale`/`Dormant` line temporarily returning `""` (the old flat hint), the same command → exit 1, `1 failed` at `PeerPresenceTest.kt:95` (`an old peer carries its age`). Restored, then the command → exit 0 again.
- Compile slot `~/orca/tmp/twindesk-compile-slot` was taken for each run and released on exit (checked absent afterwards).

## Not run

No device, emulator, network, signing, install or full app build. The Compose test checks semantics text, not pixels, TalkBack or a live session.

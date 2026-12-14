# Android: manual Stop/foreground replay and old Mac compatibility

- worktree: `~/orca/tmp/t3-android-stop`
- branch: `t3-android-stop-fence` (from `c29b69c91c35a72ba59a476c4e3b06e6230c3e80`)
- head: `5a928e11c7acedafb22688631c04a8b55ba4e709` (this receipt is the commit after it)

## Entry points

- `Core.disconnect` (`Core.kt:870`) is the app's Stop/Disconnect: it invalidates Link's return
  intent, bumps `returnGeneration`, drops the saved return, clears `resumeHost` / `resumeLater` /
  `resumeUntil`, then queues `Link.disconnect` on Link's thread.
- `Core.onLinkClosed` (`Core.kt:1148`) re-arms the legacy resume on an accidental close:
  `resumeHost`, `resumeUntil`, or `resumeLater` in the background.
- `Core.resume` (`Core.kt:1445`) and `Core.foreground` (`Core.kt:459`) dial later through the
  `returnGeneration` admit fence added in `5132fef4`/`34e96dfb`.
- `Link.onWelcome` (`Link.kt:1898`) compares the welcome's `macId` with `host.id` when the dial was
  admitted, reclaiming, netem or embedded.

## Proven (each test failed before the fix)

1. **A late close after Stop arms another dial.** A close callback already queued on Link's thread
   runs after `Core.disconnect`. It set `resumeHost` (and `resumeUntil`), and `resume()` captured the
   already-bumped generation, so the fence admitted it and a socket opened.
2. **Foreground after Stop dials it.** In the background the same late close parked in `resumeLater`;
   the next `foreground()` dialed it.
3. **A legacy macId pairing is refused on resume.** An old Mac's welcome has no `macId`, but
   `dialAdmit != null` treated the missing field as a mismatch: the welcome was cancelled with
   `reclaim` instead of becoming a session.

## Fix

- `Link.isParting()` exposes the existing parting flag. `Core.onLinkClosed` clears `resumeHost` and
  returns while it is set, so a replay cannot re-arm the resume after Stop. The generation fence is
  unchanged.
- The welcome ID check keeps requiring an explicit `macId` to match for reclaim, netem and embedded
  dials, and whenever the welcome carries one. A legacy welcome with no ID on an ordinary admitted
  resume is accepted: the saved pair and the pinned certificate already bind that dial.

## Exits (read from the Gradle logs, under the compile slot)

| Run | Exit |
|---|---|
| `./gradlew :app:testFullDebugUnitTest --tests '*LinkReconnectTest' --offline` before the fix | 1 (3 failed: late close re-armed the resume host; foreground ended `connecting`; legacy welcome refused) |
| same after the fix | 0 (8 tests) |
| `--tests '*LinkReconnectTest' --tests '*IdleWiringTest' --tests '*CableOnlyTest' --tests '*DiagnosticFilesTest' --tests '*StaleDialTest' --offline` after the fix | 0 |

## Docs row (not added to docs/tests.md)

| Use case | Rule | Expected, including the deny | Evidence | Type | Status |
|---|---|---|---|---|---|
| Android Stop and legacy resume | Stop is final for a resume already queued, and an old Mac without macId still resumes | After a late close following Disconnect, no resume host, parked resume or window is armed and no dial opens; opening the app dials nothing. A legacy pairing keyed by its macId becomes a session when its welcome omits the ID on an admitted resume, while a reclaim, netem or embedded dial still requires a matching explicit ID. | `android/app/src/test/java/com/twindesk/android/LinkReconnectTest.kt` | unit (Robolectric, fake transport and queued executors) | new |

---

# Receipt: Mac updater bundle version check

---

# Receipt: Mac updater _macCheck and an absent CFBundleVersion

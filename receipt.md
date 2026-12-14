# Android wireless reconnect after a manual Disconnect

- branch: `t3/71ee7a8c`
- head: `34e96dfb56be1d4ef45d8ec6a32f018497a08148` (adds the test and the fix; this receipt is the commit after it)

## Entry points

- `Core.onLinkClosed` schedules `bg.schedule({ resume() }, 1500, MILLISECONDS)` (`Core.kt:1204`) after an accidental drop. `resume()` dials through `Link.connect`, which queues its body on Link's executor.
- `Core.foreground` queues `bg.execute { connect(known, false) }` (`Core.kt:473`) when the app returns to a drop that was parked in the background.
- `Core.disconnect` sets Link's `parting`, bumps the return generation, drops the saved return consent and clears `resumeHost` / `resumeLater` / `resumeUntil`, then calls `link.disconnect()`.

## Gap

Clearing those fields stopped a callback that had not fired yet, but not a dial already queued: the dial ran before `Link.disconnect`'s own queued body closed it, so a socket was opened after a manual Disconnect. The foreground path had the same hole. Both automatic dials now pass `returnGeneration` as their admit fence, which Link checks on its own thread before opening.

## Exits (read from the logs)

| Run | Exit |
|---|---|
| `./gradlew :app:testFullDebugUnitTest --tests '*LinkReconnectTest' --offline` before the fix | 1 (2 failed: `a dial opened after Disconnect: [connecting, idle]`; foreground ended `connecting`) |
| same after the fix | 0 |
| `--tests '*CableOnlyTest' --offline` after the fix | 0 |
| `--tests '*LinkReconnectTest' --tests '*IdleWiringTest' --tests '*CableOnlyTest' --offline` after the fix | 0 |

A first combined run exited 1 on `CableOnlyTest.queuedWirelessDialsDieWhenCableOnlyFlips` at `tasks.isEmpty()`; it passed alone and on the combined rerun, so it looks like an existing flake, not this change.

## Docs row (not added to docs/tests.md)

| Use case | Rule | Expected, including the deny | Evidence | Type | Status |
|---|---|---|---|---|---|
| Android wireless reconnect after Disconnect | A manual Disconnect cancels a resume that is already scheduled or queued | After a drop schedules the resume callback, Disconnect leaves no dial. A resume dial already queued on Link's queue opens no socket. A resume queued by foreground after a background drop dials nothing once Disconnect has run. A normal drop with no Disconnect still dials. | `android/app/src/test/java/com/twindesk/android/LinkReconnectTest.kt` | unit (Robolectric, fake transport and queued executors) | new |

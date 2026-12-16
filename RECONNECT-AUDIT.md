# Reconnect and stream-stability audit: TwinDesk 172

- Source audited: `8bc38b07` (`Merge t3-integrated-candidate-12e (M12e) into candidate 12f`).
  The 172 build bump `9db270e0` is an ancestor (`git merge-base --is-ancestor` → 0).
- Method: static source audit only. No device was driven, no screen input sent, no network
  disrupted, nothing built or installed. Claims that need a live run are marked *needs runtime check*.
- Scope: app-level reconnect and stream stability. The wfd-listener transport fix is a separate
  lane and is not re-reported here.
- Verdicts are per check: SUPPORTED, BROKEN or MISSING.

## Verdict matrix

| Area | Mac (Electron) | iPhone / iPad | Android phone | Web device |
|---|---|---|---|---|
| Drop on network change / sleep | SUPPORTED (host), BROKEN (guest retry pace, R-2) | BROKEN (low: no path wake, R-6) | SUPPORTED | BROKEN (dead socket, R-1) |
| Stream resume vs restart | SUPPORTED (viewer window kept, sharing restarts) | SUPPORTED (viewer kept, mirror 15 s) | SUPPORTED (bounded re-offer) | BROKEN (viewer closed, R-3) |
| Reconnect backoff / loops | BROKEN (fixed 3 s, no asleep stop, R-2) | BROKEN (stops after 30 s in front, R-4) | SUPPORTED | SUPPORTED (capped 10 s) |
| Stale-session cleanup | SUPPORTED | SUPPORTED (no host grace, R-5) | SUPPORTED | SUPPORTED (server side) |

## Findings, ranked by real user impact

### R-1 · Web device never notices a silently dead socket (off the USB-C path) · BROKEN · High

- `web/app.js:742-747`: the only pong deadline is guarded by `via` (`if (via && performance.now() - lastPong > 8000 …)`), so it runs only while the socket is on a USB-C cable address. `lastPong` is otherwise only displayed (`web/app.js:646`).
- `web/app.js:531-532`: `connect()` returns while the socket is CONNECTING or OPEN, so the `online` handler (`web/app.js:768`) and the visibility handler (`web/app.js:759-766`, which reconnects only when `ws` is null) cannot force a redial.
- The computer side does detect and reap it (`shared/web/webhub.js:650-656`: native ping every 20 s, terminated after ~40 s of no pong; `webhub.js:638-649` removes the socket from `socks`), but the page cannot receive that close over a path that is gone.

Impact: after a phone sleeps or switches Wi-Fi, the page can keep showing Online and silently drop sends until the browser's own TCP timeout (often minutes) or a reload. Needs runtime check on a real phone.
Lane: web link liveness: run the pong deadline on every socket, close and reconnect on expiry, reset on `online`/visibility.

### R-2 · Mac guest retries forever at ≤3 s and never stops for `asleep` · BROKEN · Medium

- `mac/link.js:334-349`: `_onError` handles BAD_TOKEN, REPLACED/RELEASED and BUSY; `asleep` falls through to `lastError = 'Closed (asleep)'`, so `_onClose` (`mac/link.js:360-375`) schedules another dial.
- `mac/link.js:392-415` with `shared/protocol.js:45` (`RECONNECT_MS: [1000, 2000, 3000]`): after three attempts it dials every 3 s for as long as the app is open, with no jitter and no further growth. Same in Mesh: `mac/mesh/link.js:366-383`, `425-443`.
- Contrast: Android grows to 30 s (`android/.../Link.kt:2046-2062`) and its return intent backs off to 32 s (`android/.../Core.kt:1196-1198`); iOS treats `asleep` as deliberate (`ios/TwinDesk/Core/Core.swift:706`).

Impact: a sleeping or long-gone Mac host is dialed continuously (each attempt up to a 5 s handshake, `mac/link.js:164`), and the UI stays on "Reconnecting…" with no offline verdict. Lane: Mac link backoff with jitter, and stop on `asleep` until wake/poke.

### R-3 · Web screen viewer is closed on every ordinary reconnect · BROKEN · Medium

- `web/app.js:566-577`: `sock.onclose` calls `closeOverlay(true)` whenever creds exist.
- `web/app.js:560-561` and `626-634`: the viewer is resumed (`resumeScreen` + `startScreen`) only when the close came from a USB-C move (`via` set or `prev` socket).
- Contrast: iOS keeps the viewer and re-reports its policy on the new session (`ios/TwinDesk/Core/Screen.swift:288-300`, `512-527`); Android re-offers within a 12 s budget for a Mac peer (`android/.../ViewerRetry.kt:27-54`, `Web.kt:1185-1205`); the Mac keeps its PC window with "Waiting for the other computer…" (`mac/pcview.js:65-67`, `154-161`).

Impact: any Wi-Fi blip or computer restart ends the picture; the person must reopen the viewer. Lane: web viewer retention with a bounded re-offer.

### R-4 · iOS stops reconnecting 30 s after a drop while in front · BROKEN · Medium

- `ios/TwinDesk/Core/Core.swift:709-711`: the 30 s grace starts on an accidental close; `Core.swift:715-729`: attempts every 4 s inside it.
- `Core.swift:715-729` + `744-750`: once the grace expires, the 15 s retry chain starts only when `Background.shared.active` (location or audio keeps the app alive, `Background.swift:40,62-67`). In the foreground with neither, nothing retries until the app goes away and comes back (`Core.swift:123-129` `setFront` → `link.wake()` → auto connect) or the person taps Connect.
- Android has a foreground late resume driven by discovery (`android/.../Core.kt:1473-1481`, every 30 s), and wakes on network change (`Core.kt:91-99`).

Impact: an outage longer than 30 s (Wi-Fi switch, airplane toggle, slow DHCP) leaves the iPhone offline even though the Mac is back. Lane: port Android's late resume to iOS on discovery or path change.

### R-5 · Phone-to-phone hosting has no grace: a blip ends the session · MISSING · Low-Medium

- `ios/TwinDesk/Core/Peer.swift:700-703`: `wsClose` calls `ended()` as soon as the guest socket closes; same on Android (`android/.../Peer.kt:366`).
- The Mac host keeps 30 s of grace (`mac/server.js:373-391`, 379-383), and the guest side retries for 30 s (`Peer.swift:235-249`, `Core.kt:1209-1211`), so the two ends disagree.

Impact: an in-flight phone-to-phone transfer or screen view is torn down on a short blip that the guest is still retrying. Lane: host-side grace on peer hosting, matching the computer's.

### R-6 · iOS path monitor does not wake the link on a network change · BROKEN (low) · Low

- `ios/TwinDesk/Core/Core.swift:164-167`: `pathUpdateHandler` only calls `autoConnectTailnet()` when a tailnet wait exists.
- Android calls `link.wake()` on a network change (`android/.../Core.kt:91-99`); the Mac gets it through `Quiet.watchPower` (`shared/quiet.js:226-235`, wired at `mac/main.js:812`).

Impact: small in front, where the session is busy and the 8 s limit applies; a quiet link can stay dead for minutes. Lane: `link.wake()` in the path handler.

### R-7 · iOS Peer retries a sleeping peer host every 2 s · BROKEN (low) · Low

- `ios/TwinDesk/Core/Peer.swift:235-249`: the deliberate list lacks `Proto.E.asleep` (it has released, replaced, badToken, busy, local), so a sleeping peer host is retried for the 30 s grace. `Core.swift:706` does list it; Android treats it as non-accidental (`android/.../Core.kt:1155`).
Lane: add `asleep` to the list.

### R-8 · iOS Mirror gives up at 15 s while the session resume window is 30 s · Low

- `ios/TwinDesk/Core/Mirror.swift:191-199`: after a close, sharing stops 15 s later if the session has not returned. The link resume window is 30 s (`Core.swift:709`, `Proto.phoneGrace = 30`).
Impact: a resume in seconds 16-30 loses the broadcast. Lane: align the grace with the resume window (or reconnect-driven).

### R-9 · No jitter in any reconnect timer · Low

- `mac/link.js:399-401`, `mac/mesh/link.js:425-430`, `web/app.js:579` (800 ms × 2^n, capped 10 s), `ios/TwinDesk/Core/Core.swift:728` (fixed 4 s), `android/.../Link.kt:2053`.
Impact: devices that lost the same host retry in lockstep after its restart. Lane: one shared backoff helper with jitter.

### R-10 · Phone grace timer is not unref'd · Low

- `mac/server.js:379-383`: a plain `setTimeout` for up to 30 s after the last phone drops. It keeps the Electron main process alive for that window. `close()` clears it (`mac/server.js:464`).
Lane: `.unref()` as other timers do (`mac/server.js:446`).

## Supported behavior (not bugs)

- Host sleep/wake: going to sleep ends sessions with `asleep`, refuses new hellos until resume, and invites former guests after waking (`shared/sleepwake.js:1-56`, `mac/server.js:171,316,427-450`, `mac/mesh/server.js:458-479`). Quiet links are woken on resume/unlock (`shared/quiet.js:69-72`, `226-235`).
- Direct-mode session bookkeeping: `current` cleared on close, phone grace, release, forget, close on sleep (`mac/server.js:102-132`, `373-424`). Mesh ends every client on sleep (`mac/mesh/server.js:458-479`) and finds a resumable session by key (`mac/mesh/server.js:190-206`).
- Stale discovery entries are pruned on all three devices: `mac/discovery.js:236-246`, `ios/TwinDesk/Core/Discovery.swift:249-258`, `android/.../Discovery.kt:447-451` (10 s, phones 20 s on iOS).
- Web server sessions: 20 s native heartbeat, terminate after ~40 s, socket removed from the per-device set on close (`shared/web/webhub.js:638-656`).
- Android reconnect: durable return intent with exponential backoff and a 5-failure cap (`android/.../Core.kt:1186-1198`), 1.5 s resume inside the 30 s grace (`Core.kt:1209-1211`), late resume on discovery (`Core.kt:1473-1481`), wake on network change and screen-on/unlock (`Core.kt:91-99`, `322-341`).
- Stream retention: iOS viewer survives a reconnect and re-policies (`ios/TwinDesk/Core/Screen.swift:288-300`, `512-527`); iOS mirror waits 15 s for the session (`Mirror.swift:373-389`); Mac PC viewer keeps its window until no session exists (`mac/pcview.js:65-67`, `154-161`); Mac capture retry backs off 2 s→32 s and retries at once after sleep/unlock (`mac/stream.js:19`, `193-199`, `305-313`); Android viewer retry is bounded to 12 s and two re-offers (`ViewerRetry.kt:44-54`).

## Limits

- Static reading only: exact user-visible timing of R-1 (browser TCP timeout), R-2 (dial duration on a sleeping host) and R-4 (whether the OS delivers a close first) needs a runtime check.
- Device-specific code compiled only by their own toolchains was read, not executed.

# Performance / jank audit 172

Static code audit of `8bc38b07` (fork release 172 line), Mac/Electron surfaces. No code changed, no profiling run.
Costs are **order-of-magnitude estimates from the code**, not measurements.

## Summary, ranked by user impact

| # | Finding | Severity | Est. cost | Caught by a test? |
|---|---------|----------|-----------|-------------------|
| P1 | Everything loads before the first frame (main + renderer) | High | 100–500 ms avoidable startup work | No |
| P2 | 1 Hz whole-state push and page re-render while connected | Medium | ~1–10 ms/s, spikes to tens | Partial (`pushstate-headless`) |
| P3 | Mesh mode keeps 4 Hz timers that Direct mode stops | Medium | 12–40 wakeups/s idle | No (Direct only: `wake-pace`) |
| P4 | App-window poll at 10 Hz while apps are launched | Medium | 10 helper IPC/s | No |
| P5 | 16 MB JSON messages parsed on the main thread | Low‑Med | 50–160 ms block, worst case | No |
| P6 | Synchronous settings writes on the main thread | Low | ~0.5–2 ms per save, bursts | No |
| P7 | Embedded Tailnet status refreshed every 1.2 s | Low | one helper RPC + JSON per 1.2 s | No (functional only) |
| P8 | Web hub: 700 ms clipboard poll, 3 s address timer | Low (Web) | small, continuous | No |
| P9 | Always-on renderer timers (1 s now-playing/call, 15 s page render) | Low | 1–2 DOM writes/s + full page render/15 s | No |
| P10 | Capture source lookup retries 6 × 200 ms | Low | up to ~1.2 s+ to start a share on error | Functional only |

---

## P1. Cold start blocks the first frame

**Where**
- `mac/main.js:48-121` — 129 relative `require`s evaluated synchronously at load, ≈1.76 MB of JS (e.g. `phoneview.js` 86 KB, `drop.js` 83 KB, `phone-bridge.js` 65 KB, `ipc.js` 55 KB). The module filter (`Mods`) only reads settings later (`:809`), so top-level requires run whatever modules are off. `mesh/main.js` (126 KB) is the one conditional require (`:82`).
- `mac/main.js:801-1716` — `app.whenReady()` does ~900 lines of synchronous wiring before `createWindow()` at `:1716`: settings read, identity, `Server`, `Discovery`, `startServices`/helper spawn (`:897`), Drive/shelf/devctl/iOS-sign/embedded tailnet setup, `setupNet()` (`:1322`), `setupIpc()` (`:1507`).
- `mac/control.html:75-153` — 57 blocking `<script>` tags, ≈1.0 MB, before first paint (`shared/lang/en.js` alone is 322 KB). 40 more scripts load deferred through `modload.js` (≈0.88 MB).

**Why it costs.** Every byte above runs on the startup path before a window can paint. The compile cache (`mac/main.js:39-42`) only covers the main process, and only from the second run; the renderer relies on Chromium's code cache. Estimate: 100–500 ms of avoidable work (parse/eval plus constructor work), i.e. a visible part of a ~1 s app start on Apple silicon.

**Caught today?** No. `mac/test/page-idle.js` checks that only the shown page is built first; nothing measures or budgets startup time.

**Fix lane (not done):** split the top-level require graph behind the existing module/lazy patterns, move `setupNet`/`setupIpc` off the pre-window path where they allow it, trim eager renderer scripts (en.js is the single biggest item), add a startup timing receipt.

## P2. 1 Hz whole-state push and page re-render while a session is connected

**Where**
- `shared/protocol.js:26` `PING_MS: 1000` → `mac/server.js:218` liveness timer → pong → `mac/server.js:204-208` emits `rtt` → `mac/main.js:838-841` calls `pushState` (`:245`).
- Each push rebuilds `interfaces()` (`mac/main.js:278`, getifaddrs), the tray key `JSON.stringify` (`:748`), and clones the whole state object to the renderer (`:389`).
- Renderer: `mac/ui-start.js:509` `onState(render)` → `render` (`:443`) → `renderPage` (`:462`). Open pages also rebuild O(n) signatures per push, e.g. every message serialized at `shared/ui-messages.js:1046`.
- Mesh: `mac/mesh/main.js:718-721` and `:810` push at the same rate, and each push additionally runs `edges.tick`, `meshView.tick`, `mgr.tick`, `syncScopedScreens`, `refreshScreen` (`:~360-367`), sending at `:365`.

**Why it costs.** One full IPC clone plus one page render per second, forever, while the window is watched and a peer is connected. Estimate ~1–5 ms main + ~1–10 ms renderer per second; tens of ms when a list page actually rebuilds. This runs on the same main loop that times pointer/lane work during a session.

**Caught today?** Partially: `mac/test/pushstate-headless.js` asserts that a hidden window builds no window snapshots. Nothing bounds push frequency, payload size or render cost.

**Fix lane:** push only what changed (diffs or per-tab slices), stop the rtt-driven push when the rtt value is not displayed, move the O(n) page signatures off the 1 Hz path.

## P3. Mesh mode keeps 4 Hz timers that Direct mode stops

**Where**
- `mac/mesh/kvm.js:171` `setInterval(…, 250)` unconditionally; `_tick` (`:701-713`) returns immediately at home but still wakes 4×/s. Direct mode arms its ticker only while input is shared (`mac/kvm.js:449`).
- `mac/mesh/server.js:44,81` liveness tick at 250 ms; `mac/mesh/link.js:346` keepalive tick at 250 ms per authenticated link.
- `mac/mesh/main.js:1585-1588` address read + `pushState` every 5 s, `:1590-1594` permission check every 3 s, `:1642-1660` Bluetooth timer every 3 s. Direct mode gates the same work on window visibility and state through `mac/wake-pace.js` (`mac/main.js:1681-1703`).

**Why it costs.** 12–30 wakeups/s with one to three devices, 40+/s at ten links, all keeping the main loop and CPU out of deep idle. Each tick is microseconds; the cost is battery and latency jitter, not a visible freeze.

**Caught today?** No. `mac/test/wake-pace.js` covers Direct pacing decisions only; mesh timers are unpaced and untested.

**Fix lane:** reuse the wake-pace gating in mesh, arm the KVM ticker only while input is shared (as Direct does), fold the 3 s/5 s timers into one paced timer.

## P4. App-window poll at 10 Hz while apps are launched

**Where:** `mac/apps.js:13` `POLL_MS = 100`, started at `:275`. Each poll awaits a helper IPC `appWindows`, filters, and builds a `JSON.stringify` key (`:352`).

**Why it costs.** 10 helper round trips and 10 JSON parses per second for as long as any app is launched on the shared display; the send is correctly deduplicated by the key, but the *asking* is not. Estimate 0.1–1 ms per round trip in main (native helper work excluded).

**Caught today?** No.

**Fix lane:** poll at 250 ms–1 s, or push window changes from the helper event/tap side.

## P5. 16 MB JSON messages parsed on the main thread

**Where:** `shared/protocol.js:46` `MAX_PAYLOAD: 16 MB`; parse at `mac/server.js:164`, `mac/link.js:217`, `mac/mesh/server.js:219`; mesh re-serializes per hop (`mac/mesh/link.js:87`, `:468`).

**Why it costs.** JSON.parse runs at roughly 100–300 MB/s, so a single maximum-size message blocks the main thread for ~50–160 ms, and a mesh forward pays it twice. Normal traffic is small (file chunks 64 KB, `:78`; clipboard parts 256 KB, `:77`), so this is a ceiling/DoS-shaped risk rather than a daily cost.

**Caught today?** No.

**Fix lane:** cap control messages well under the file limits, or move multi-MB bodies to the HTTP/fast-file path.

## P6. Synchronous settings writes on the main thread

**Where:** `mac/store.js:40-41` `writeFileSync` + `renameSync` on every `saveSettings`; 53 call sites in `mac/main.js` + `mac/mesh/main.js` alone, plus `mac/mesh/ipc.js`.

**Why it costs.** Each save rewrites and fsyncs the whole settings JSON (~10–30 KB): ~0.5–2 ms. Single toggles are fine; bursts (layout drags, pairing, display changes) stutter the loop. Clipboard history is memory-only, so the files stay small.

**Caught today?** No.

**Fix lane:** coalesce saves (write once per turn / every ~250 ms) and keep the atomic rename.

## P7. Embedded Tailnet status refreshed every 1.2 s

**Where:** `mac/embedded-tailnet.js:281` `setInterval(() => this._refresh(epoch), 1200)` while TwinDesk Network runs; each refresh is a helper request and JSON parse.

**Why it costs.** ~0.8 RPC/s plus JSON for the whole life of the network connection, even with no change. Small, but it is a second always-on timer on the main loop.

**Caught today?** `mac/test/embedded-tailnet.test.js` is functional, not a cost check.

**Fix lane:** drive refreshes from helper events; keep a slow (10 s+) safety poll.

## P8. Web hub polls the clipboard every 700 ms and addresses every 3 s

**Where:** `shared/web/webhub.js:83` `CLIP_POLL_MS = 700`, `:353` clipboard timer, `:348` address timer; also `shared/web/pcmedia.js:26` 3 s.

**Why it costs.** Continuous clipboard read and address re-read while TwinDesk Web runs. Small on the Web surface, but unbounded in duration.

**Caught today?** No.

**Fix lane:** poll only while a web client is connected and focused; use the clipboard change event where the platform has one.

## P9. Always-on renderer timers in the control window

**Where:** `shared/ui-nowplaying.js:259` 1 s tick (rewrites a range and two labels while a track is visible), `shared/callpop.js:91` 1 s, `mac/ui-start.js:507` full page re-render every 15 s regardless of state change.

**Why it costs.** Small, but the 15 s render is the exact full-page path P2 already exercises; together they mean the page is never allowed to settle.

**Caught today?** No.

**Fix lane:** one shared 1 s ticker that stops when its section is hidden; replace the 15 s full render with the relative-time elements it is there for.

## P10. Capture source lookup retries 6 × 200 ms

**Where:** `mac/stream.js:212-219`. On a display/permission mismatch it calls `desktopCapturer.getSources` up to six times with 200 ms waits before failing.

**Why it costs.** `getSources` is typically the slow part (100s of ms), so a failed share start can spend 1–2 s before reporting; it is once per start, not continuous.

**Caught today?** `mac/test/stream-capture.js` covers behavior, not the latency.

**Fix lane:** reuse `mac/displays.js`'s reconciled source list instead of enumerating per attempt.

---

## Checked and fine (no finding)

- Frame pipeline is WebRTC/WebCodecs with GPU scaling and hardware H.264/H.265: `mac/capture.js:92-157`, `mac/stream.js:419-426` (capture capped by `streamMaxHeight`, default 1080; 30 Mbps). No per-frame JS copies in the Mac path.
- Frame interpolation runs only while a stream is live and skips unchanged pictures: `shared/framegen.js:189-202`, `:254-269`.
- Phone preview JPEG is throttled to one per 4 s at 200 px, quality 0.64: `mac/phoneview-renderer.js:138-151`.
- Drop and file-send changes are coalesced at 250 ms: `mac/drop.js:1793-1802`, `mac/filesend.js:425-437`.
- Renderer pages build one per idle turn: `mac/page-idle.js`, `mac/ui-start.js:32,82-90`; module scripts defer: `shared/modload.js`.
- Main-process compile cache is enabled: `mac/main.js:39-42`.
- Notification icons are capped at 48 000 chars: `shared/notificon.js:8`.
- Direct-mode timers are paced by visibility/state: `mac/wake-pace.js`, `mac/main.js:1659-1683`, `1691-1703`, `1784-1805`.
- Discovery beacons are one 2 s timer: `mac/discovery.js:61`, `shared/protocol.js:13`.

## Scope and limits

- Mac/Electron (`mac/`, `shared/`) reviewed in depth; `web/` and `shared/web/` at a glance; Android and iOS spot-checked only (no conclusive main-thread finding this round).
- No device or simulator profiling was run, so all numbers are static estimates.
- `shared/test/movebench.js` is the only performance benchmark in the tree and is excluded from hosted CI (`docs/tests.md:7`).

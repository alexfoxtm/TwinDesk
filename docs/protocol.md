# TwinDesk protocols: tdv1 and tdv2, fx and fx2

TwinDesk 2.5 has a new input protocol (**tdv2**) and a new file protocol (**fx2**). Both are
negotiated per session and fall back to the old ones by themselves. An older app, a Bluetooth link,
or a network that blocks UDP keeps working exactly as before.

| | Old | New in 2.5 |
|---|---|---|
| Mouse moves | **tdv1**: deltas (`k.mm`) on the TLS session (WSS over TCP) | **tdv2**: running totals on an encrypted UDP lane |
| Clicks, keys, wheel, gestures | On the session | On the lane **and** the session, numbered, applied once in order |
| Where it runs | Node, in the Electron app | `tdfast` (Rust) inside the native helper; Node's lane as a fallback |
| Files | **fx**: one HTTPS stream on the session's port, or `file.chunk` on the session | **fx2**: its own process and HTTPS server, parallel ranges, hashed while streaming |
| Chosen by | Always available | hello and welcome (`il`, `fx2`); General › Advanced › Input protocol |

## The session (unchanged)

Every link between two devices is one TLS session (WSS) on TCP **47800**, pinned to the paired
device's certificate, whether it runs on the network, through a phone's USB cable (adb) or through
Bluetooth LE. Discovery uses UDP **47801**. Control messages are JSON (`shared/protocol.js`). The
guest sends **hello**, and the host answers with **welcome**. New capabilities are added as fields in
those two messages, so an app that doesn't know a field ignores it.

A paired phone running TwinDesk Network can send `embedded.route.want {request}` after a pinned local
Mac welcome. The request is fresh for each transport and network run. Direct and Mesh reply with
`embedded.route {request, macId, node}` when the listener is ready and again when the Mac node changes.
Only that live socket and request may refresh the saved Mac route. Older versions ignore these messages.
The phone’s identity on the Mac still comes from witnessed ingress.

On a witnessed iOS connection, `es: 1` in hello and welcome negotiates Mac screen video.
The Mac sends `embedded.media {key}` only after its per-session TURN worker starts. The open
viewer sends `screen.policy` and may use `screen.ctl` under the existing sharing controls.
The offer carries one relay-only loopback TURN/TCP server. iOS substitutes its offer's own
loopback port and carries binary frames of up to 32 KiB over pinned WSS at `/embedded/turn`
with the key in `X-TwinDesk-Media`. Each child uses a fresh bridge to the same Mac node.
Answers and trickled candidates belong to the active capture. The local offer identifier
never leaves iOS. There is no LAN media fallback.

Both sides must also send `esi: 1` for interactive Receive Screen. The viewer accepts with
`screen.policy {accept: true, inputEpoch: true, displayPicker: true}`. The Mac sends
`stream.input {on: true, session, inputEpoch}` only for its current live screen grant.
The six pointer and key messages (`in.mm/md/mu/wh/kd/ku`), Direct display or mode changes
(`screen.ctl`), Mesh picks (`screen.pick`), `screen.desktops` and `screen.space` carry that
session and epoch. The Mac echoes both on their replies and on `screen.textFocus`.
Revocation sends `stream.input` with `on: false` and a null epoch. A new offer invalidates
the old grant even when its session number repeats. Without bilateral `esi`, the original
video, Start, Stop and mode negotiation still work. Audio stays off.

### The viewer's Apps row

A Galaxy viewer with Deck enabled includes `dockApps: 1` in its accepted
`screen.policy`. An eligible Mac echoes it in that viewer's `screen.state` while the
current picture, Deck and control permissions are available. Older versions ignore
these optional fields. The protocol version stays the same.

The viewer requests `screen.apps {request, session, viewGen}` for the picture it
decoded. The request ID is a fresh lowercase UUID. The Mac echoes those fields
in `screen.apps.result` with `ok: true`, a snapshot UUID and up to 12 entries in
`apps`. Each entry carries `{handle, name, icon, running, front}`. The handle belongs
to that snapshot. Names and icons come from the Deck picker. The icon is a PNG
data URL or an empty string. A front app is also running. Window titles, file paths,
process IDs and bundle IDs stay on the Mac.

A tap sends `screen.app.activate {request, session, viewGen, snapshot, handle}`.
The Mac can acknowledge it with `screen.app.activate.result {request, session, viewGen, ok}`.
The snapshot is single-use and expires after ten seconds. The Mac allows five
seconds for each request, including the wait for native acknowledgement. Timeout
does not retry or undo an action already dispatched. Each viewer can have one
pair of native window and icon reads in progress.

The Mac checks the original owner and picture again before acting. A running choice
can activate only the process and bundle listed. If that process has quit, the Mac
refuses the switch. A dormant choice still in the picker may launch or focus that
app. If macOS refuses focus, the Mac reports failure.

The computer can send `phone.app.info {package}` on the paired Android session to open that
launcher app’s system App info. Older phones ignore the message.

Mac Direct recognizes the reserved `apps.profiles` capability and its opaque `profileRevision`
in Android's `phone.info`. With those fields, API 35 or later and request-ID support on the same
Apps pairing, it can ask for `phone.apps.list {requestId, profiles: true, profileRevision}`.
Profile inventory replies echo both the request ID and the revision and carry a full snapshot in
`profiles: [{key, kind, state, apps?}]`. A ready row's apps carry
`{id, name, comp}`. The key is the Android user serial. It has no place in a package string or
the App info request. The Mac keeps this snapshot outside the personal inventory cache and
retires it when its authenticated owner announces a different revision or withdraws the capability.
Android's capability advertising is disabled pending the [native profile checks](profile-windows.md).
In the staged route, a forwarded `notif` with `user: 'other'` may carry `profile` and
`profileRevision` when Android already published a profile catalog on that trusted route before
reading the notification and the same grant is current at queue time. Direct binds the explicit
origin to the ready app in the catalog it held when the notification arrived.

### Connection Doctor

On desktop, **Check** times an existing `ping` and `pong` on the selected paired socket with a 5 s
limit. The probe uses an opaque string in the echoed `ts` field so it does not change the regular
heartbeat RTT. After a successful Check, **Measure** uses the same echo in chunks with one chunk
in flight. It reports the combined send and echo rate with an 8 s deadline and an 8 MiB budget.
Bluetooth and the user-run relay allow Check only. Changing the selected peer or socket invalidates
the exchange. The check and sample start only from their respective buttons.

Android offers **Check now** beside the round-trip row while an authenticated computer session is
current, and no Measure. It sends one `ping` with the same opaque echo on that exact socket, shows
"Checking…" for at most 5 s, then the measured round trip, "No reply within 5 seconds", or that it
couldn't send. The echo is timed by its monotonic arrival on the socket, before link work queues,
and the 5 s wait runs independently of that queue; exactly 5 s is late, as on desktop. Only its own
token, echoed on the socket that sent it, counts: a late, stale or foreign echo changes nothing,
an echo that arrived before the deadline is still measured when it is correlated after it, and no
opaque echo replaces the passive heartbeat RTT. One Check runs at a time; Stop, a disconnect, a
route change, leaving the card or the app leaving the foreground drops a waiting one, and a tap
from before a route change starts nothing. A close or failure of the socket retires it when
received, and a new primary socket retires it in the same change, so a closing or replaced socket
never shows a result on the new session. A Check's progress is not a route change: it sends no
heartbeat.

iPhone and iPad offer the same **Check now** in Connection › Connection Doctor, for the paired
computer: one existing `ping` with an opaque string `ts`, timed by the echoing `pong` on the socket
that carried it, with the same 5 s bound, one Check at a time, and no Measure. Arrival is timed
monotonically in the socket's receive callback, and the message is processed there in receive
order on the link's own queue, so a Check tap queued behind it is never admitted first. Time
waiting for the callback counts toward the measurement. The deadline runs independently on the
main queue. A late, stale or foreign echo changes nothing, and an echo that arrived before the deadline
still measures when it is correlated after it. A write completion that failed is shown as a send
failure for its own route and token only. A terminal error on the current socket retires the
Check when it is received, so an already shown tap starts nothing before the close; an old
socket's late failure does not retire a replacement. Disconnecting, replacing or handing off the
socket (even to the same computer), closing it, leaving the card or the app becoming inactive
drops a waiting Check before a deadline already queued on main can fire. Leaving the card or
becoming inactive also cancels taps still queued for admission. Starting a handoff retires the
old button and refreshes the current route. If the move times out, the surviving socket
can be checked without another welcome. An identity mismatch during the move can still
suspend checks and laptop battery updates on the surviving connection. A tap from before
a route change starts nothing. Check progress never
sends a heartbeat, and no opaque echo replaces the passive RTT. The Doctor labels the route in use
with the same rule as every other status line, Tailscale first, then USB, Bluetooth, Ethernet,
Wi-Fi; with both wired and Wi-Fi up, the peer address's one matching subnet decides, so an
unrelated wired adapter cannot rename a Wi-Fi session. Attribution uses the full interface
mask. On subnets wider than /22, iOS limits both the discovery sweep and its directed broadcast
to the local /24. A deliberate Disconnect is the Doctor's
"Disconnected here", a forgotten computer is not still shown as paired, and a new pairing starts
with no earlier event.

### Quiet links (#143)

Each side pings every **PING_MS** (1 s) and closes the socket after **TIMEOUT_MS** (8 s) of silence.
A session that nothing uses goes quiet, so a phone's radio and CPU (and a laptop's) can
sleep (`shared/quiet.js`, `Link.kt`, `Link.swift`):

- Each side sends **`idle {on}`** whenever its own side changes. A socket is quiet only while both
  sides have said `on: true`. An older app never says it (and ignores it), so it keeps the 1 s pings.
- A side is busy while input is shared either way (the KVM silence watch runs on pings), file bytes
  move, a screen or the Remote is in use, the phone app is on screen, within 15 s of a session
  starting or of waking (sleep, unlock, screen on), or with **General › Connections › Prioritize
  performance over battery life** on. In multi-device mode only the input partner's link counts as
  busy. Clipboard, notifications and status messages don't make a side busy.
- Quiet: one ping every **5 min** (a computer that restarted can't leave a dead session up), closed
  after **11 min** of silence. A message sent while quiet is followed by one ping (a **probe**). With
  no answer within 8 s the socket closes, and the session comes back as after any drop.
- Leaving quiet, the 8 s limit counts from then. Bluetooth sockets never go quiet.
- The input lane (tdv2) between computers keeps its own 1 s idle ping.

### Low laptop battery

No new packet: the low battery alert rides the ordinary numeric heartbeat. A Mac with an internal
battery adds `laptopPowerV: 1` to its `ping` (`shared/laptop-power.js`). A phone that offers the alert
answers that ping's `pong` with `laptopWatch {v: 1, on: true, epoch}`; `epoch` is a fresh opaque UUID
for that route and consent, echoed literally. On a matching pong, a missing field or
`{v: 1, on: false}` withdraws the watch. The pong's numeric `ts` must equal a ping that socket sent,
and answers are taken once each, in the order those pings went out: on an ordered link a pong can
arrive later than the next ping, so a late answer to an older ping never undoes a newer withdrawal or
a newer grant. A withdrawal clears only that watch and its sequence: pings already sent stay
outstanding, so a grant that answers a later one still counts. The watch belongs to that one socket:
a resume, a promotion, a replacement, a release, Stop or a close drops it, and the phone negotiates
again.

While the watch is live, a ping that was due anyway may carry
`laptopPower {v: 1, epoch, seq, atMs, level, source, charging, discharging}`: a positive safe-integer
sequence per watch, the acquisition start in Unix ms (the read's start, never its late callback), an
integer level 0–100, `source` `battery` or `ac`, and explicit Booleans. `battery` requires
`charging: false` and `discharging: true`; `ac` requires `discharging: false`. A sample that is older
than 75 s, in the future, from before the watch, or already attached is left out, never restamped. A
read that started before a newer read, an AC/battery source change or a sleep is discarded, so an old
answer never follows a newer one. Eligibility is per watching socket: a sample must have started
after that socket's own watch began, so one phone's newer watch does not suppress another's sample.
The phone checks every field again at receipt and before it posts. An older phone ignores the extras,
an older Mac sends none, and `PROTOCOL_VERSION` does not change.

The Mac starts no timer, ping or phone poll for this. It reuses successful Overview and roster
reads, and adds at most one battery-only read a minute on the existing controls tick while watched.
That tick also refreshes a sample that would expire before the next one, so a quiet client's due ping
still finds a sample under 75 s old. A confirmed desktop is never probed again, and the heartbeat is
never delayed.

In Mesh, the Mac's primary heartbeat goes to the selected device's session, and a busy or selected
link can leave another device's route with no Mac ping at all: it answers the Mac's pings and sends
its own, but nothing carries `laptopPowerV` to it, so it cannot be offered the watch. The alert is
then unavailable on that device without any change to the idle cadence: nothing here adds a ping,
timer or wakeup to reach it, and the phone can still withdraw or revoke its local consent.

## Input

### tdv1: everything on the session

The driving side sums pointer deltas and sends `k.mm {dx, dy}` on the session. It holds moves
back (still summed) while 64 KB wait on the socket. Clicks and keys (`k.md`, `k.mu`, `k.wh`, `k.kd`,
`k.ku`, `k.ge`) go on the same stream.

Mac one-to-one input can optionally require a held modifier at an edge. A compatible driver says
`crossingModifierV1: true` and the physical modifier bits in `crossingFlags` on `kvm.take`; a
compatible receiver echoes the capability on `kvm.accept`. After that the driver sends `k.mod`
with `flags` whenever the physical modifiers change. Bits 0–3 represent Command, Control, Option
and Shift. These messages are ordered and fenced with pointer movement on tdv2, and do not inject
key events. If the driver does not advertise the capability, the receiver leaves the return edge
ungated so older peers cannot trap the pointer.

An ordinary edge keeps the initial modifier bits from a compatible driver, the full cooldown
and its configured resistance. A Direct portal's take carries no held bits, whatever the driver
holds at crossing time. The receiver waits for the driver's first `k.mod` snapshot after
acceptance before using a held modifier to bypass resistance. While it waits, the return edge
still lies in front of the pointer, so it cannot step onto a neighboring display, but the take's
bits never authorize the return. A receiver without the pending snapshot uses the take's bits
for its return arm, so the neutral take also keeps it from applying a key released during
placement. A
snapshot that confirms the key is released lets the pointer continue onto that display. This
keeps a key released during placement from speeding up the return.

After at least 8 points of inward travel, an explicit portal on the arrival side can reopen
after 40 ms, or sooner if the configured cooldown is shorter. Other edges and outward flicks
remain guarded. A portal with a required chord still checks that chord.
Multi-device checks that chord on the Mac's physical keyboard, or asks the driver
(`kvm.portal.check` / `kvm.portal.chord`), instead of streaming modifier state.

That's simple and reliable, but TCP delivers bytes strictly in order. On Wi-Fi:

- **Head-of-line blocking.** One lost packet holds back every move behind it until it's resent,
  so the pointer stalls for 20–300 ms when the air gets busy.
- **Shared stream.** A move waits behind a file chunk or a clipboard picture on the same socket.
- **Garbage collection.** Each move becomes JSON in the helper, gets parsed by Node and is then
  garbage-collected. A GC pause or a busy event loop shows up in the pointer.

tdv1 is still used with an older app, over Bluetooth, when UDP can't get through, and when you pick
**TCP (tdv1)** in General › Advanced › Input protocol.

### tdv2: the input lane

Moves go on a separate encrypted UDP socket next to the session, called the **lane**, with no
retransmission layer. Each move carries the **running total** since the pointer crossed over, so a
lost packet costs nothing: the next one carries everything. Clicks and keys keep TCP's guarantee by
going both ways at once.

#### Negotiation (capability `il`)

1. **Guest:** on an IP transport, it binds a UDP socket and adds `il: {v: 1, port}` to hello.
2. **Host:** if `il.v === 1`, it binds its own socket, makes a 32-byte random key and answers with
   `il: {v: 1, port, key}` in welcome (the key is 64 hex characters). It reaches the guest at the
   session's remote address on the guest's port.
3. **Both sides** start pinging. The lane is **up** when the first PONG comes back.
4. **No `il` in welcome** means the guest closes its lane. Input stays on the session.

The lane ends with the session, and a resumed session negotiates a new one. Wi-Fi Direct and hotspot
links are allowed. If the lane can't get through there, it never comes up.

#### Wire format (little-endian)

```
0..2  'T' 'L'
2     version = 1
3     type
4..12 seq, u64, per sender, from 1
12..  AES-256-GCM(body)
end   16-byte tag

AAD   = bytes 0..12
nonce = 00000000 ‖ seq (8 bytes)
keys  = HKDF-SHA256(key, empty salt, "twindesk-il-v1 host" | "twindesk-il-v1 guest", 32 bytes)
        Each side seals with its own role's key and opens with the peer's.

1 PING    u64 t_us
2 PONG    u64 t_us (echoed)
3 MOVE    u32 route, u32 mn, u32 es, f64 cx, f64 cy      56 bytes on the wire
4 EVENTS  u8 n, then n × {u32 es, u16 len, JSON}         the last ≤ 4 events, for redundancy
5 PAD     u32 n, then a controller state's 12 bytes      shared controller (shared/pad-share.js), newest n wins
```

- `route` names the crossing, and it's reset each time the pointer moves to the other side.
- `mn` is the move number, and the receiver applies a MOVE only if its `mn` is newer.
- `cx` and `cy` are the running totals. The receiver injects the difference from what it last applied.
- `es` is the number of the last event sent before this move.

Packets are at most 1200 bytes. `shared/inputlane.js` is the reference implementation. Its golden
vectors are in `shared/test/inputlane-vectors.json`, and `native/tdfast` is tested against them.

#### The guarantees

- **Exact under loss.** Totals instead of deltas: the pointer always ends where it should, with
  nothing to resend.
- **Moves aren't sent more often than one per 2 ms**, and the first one goes at once. After the last
  move, the latest MOVE is sent again at +8 ms and +24 ms. While you drive, each ping also carries
  it for 3 s.
- **Events exactly once, in order.** Every click, key, wheel and gesture gets an event number `es`
  and a **fence** (the `route`, `mn` and totals of the moves before it). It goes on the lane and on
  the session. The receiver applies whichever copy comes first, drops the duplicate, and holds back
  any gap until it's filled. The session copy always comes.
- **A click never overtakes a move, and a move never overtakes a click.** A MOVE whose `es` is newer
  than the last event applied waits for that event. An event first applies its fence, so the click
  lands exactly where the pointer was.
- **Security.** Any packet that fails authentication is dropped. A 64-packet sliding window rejects
  replays. The keys come from the session, which is already pinned to the paired device.
- **Roaming.** The peer's address is the source of the last authenticated packet, so the lane
  follows a switch between Wi-Fi and a cable.
- **Liveness.** Pings go every 100 ms until the lane is up, then every 250 ms while driving or driven
  and every 1 s otherwise. After 3 intervals without a PONG the lane is **down**. Moves then go on
  the session as `k.mm` with `mn`, `mc: [cx, cy]` and `route`, so the totals still apply. Pinging
  continues, and the lane comes back up by itself.
- **Priority.** The socket is marked voice-class DSCP (`IP_TOS 0xB8`) so Wi-Fi's WMM voice queue can send input ahead of video and files.

#### Native: tdfast

`native/tdfast` is the lane in Rust, with a C ABI (`tdfast.h`):

- `td_bind`, `td_start`, `td_active`, `td_drive_reset`, `td_move`, `td_fence`, `td_send_event`,
  `td_driven`, `td_hold`, `td_fence_apply` and `td_close`.
- One thread with no async runtime. A 1 ms receive timeout drives the throttle, the tail resends
  and the pings.
- `td_move` runs on the input hook's thread and never blocks.
- **Nothing is allocated per move.**

| OS | Helper | How tdfast is used |
|---|---|---|
| macOS | Swift (`Lane.swift`) | Linked statically, arm64 and x86_64, built by `mac-helper/build.sh` |

On the driving side, the event tap calls `td_move` and nothing goes to stdout or Node. On the driven
side, tdfast hands the helper the delta to inject, already deduplicated and in order with the events.
Node only starts the lane and handles the events.

Node probes the helper with `lane {op: bind}`. If that fails (an older helper, a build without cargo,
`TWINDESK_NO_TDFAST`), Node runs the same wire itself in `shared/inputlane.js`, which also allocates
nothing per move. The two implementations work with each other, so a native lane on one side and a
Node lane on the other is fine. Mesh uses the Node lane, one per device session.

#### Switches

- **General › Advanced › Input protocol:** **UDP (tdv2)**, the default, or **TCP (tdv1)**. It's read
  at startup, so a change applies after a restart.
- **`TWINDESK_NO_IL=1`** keeps input on the session, and **`TWINDESK_NO_TDFAST=1`** keeps the lane in Node.
- **`TWINDESK_LANE_LOSS=0.05`** drops that share of sent packets, for testing.

#### Tests

- `shared/test/inputlane.js`: seal and open, replay, MoveApply under loss and reordering, EventOrder, two live lanes and the golden vectors.
- `shared/test/inputlane-kvm.js`
- `shared/test/tdfast-interop.js`: JS ↔ Rust on real UDP with 30% loss, IPv4 and IPv6.
- `cargo test` in `native/tdfast`.

## Files

### Direct Photos Move

Direct Photos Move is disabled in both apps while the Android Trash constraint below applies. The
Mac app omits `hub.policy.photoMove`. Android omits `hub.state.media.move` even when an earlier
Mac sends `photoMove: true`, and discards `media.move` before Photos dispatch. Those messages
start no copy, review notification or Trash request. `media.save`, `media.saveAs` and
`media.delete` with `action: 'trash'` still use their own handlers.

The staged coordinator fixtures exercise the following protocol. A configured Mac requires
`hub.state.media.move: true`, Android's Trash and Save As capabilities and a current Photos route.
Move uses the authenticated, non-Bluetooth socket and the chunked file path.

1. `media.move {a: 'get', op, ids, id, batch}` requests one image. The UUID `op` and the same
   ordered set of 1–300 unique image IDs (`i` followed by digits) identify the operation. Each
   attempt has a fresh UUID `batch`. Android binds that set and its transfers to the socket,
   the current Photos instance and its read grant.
2. `file.offer {drop: 'photo-move', op, photoId, id, batch, size, sha256, name, count: 1, index: 0}`
   carries the whole original's SHA-256 and size. Android requires the original MediaStore
   stream so a metadata-redacted copy cannot qualify for Trash. `photoId` identifies the selected
   image, and `id` identifies the transfer. An unavailable image can reply with `media.move {a: 'get', op, batch, ok: false, why}`.
   The Mac checks `file.end`, reads the staged bytes, publishes under a free name, syncs the
   file and destination directory, and reads the final path back for size, hash and identity.
   Sync and read-back can use operating-system caching and do not guarantee a drive-cache flush.
   Only then does it send `files.done {batch, ok: true, files: 1}`. Android requires a completed
   send and this reply on the exact batch's socket before it marks an item delivered.
3. After every image verifies and the person confirms on the Mac, the Mac checks the copies
   again and sends `media.move {a: 'trash', op, items: [{id, size, sha256}]}` once. Android
   requires the exact delivered set and checks each original for size, modification metadata
   and hash. `media.move {a: 'trash', op, ok: true, confirm}` means TwinDesk posted its own
   one-shot notification. At tap, TwinDesk checks the exact live operation and re-reads every
   original again. A refusal carries `ok: false, why`.
4. `media.move {a: 'end', op}`, loss of the Photos read grant, expiry, Stop, Forget or a route replacement
   retires the operation, cancels the app-owned action and withdraws the notification. An
   already dispatched tap still needs the matching in-memory operation. Narrowing Android's
   selected-photo access can leave that read grant active. A reconnect starts with a new
   selection and operation.
5. Public MediaStore Trash consent applies to item URIs. It cannot require the verified bytes
   at confirmation, and TwinDesk cannot recall a provider action after dispatch. With that
   API, the candidate replies `why: 'system'` after a successful tap check and keeps the
   originals. A changed original replies `why: 'changed'`.


### Before 2.5: file.chunk and fx

`file.offer`, `accept`, `end`, `done` and `cancel` are control messages on the session. `phone.drag.file`
(below) is not an offer: it names the one file a mirror drag holds.

- **file.chunk:** the bytes as base64 in 64 KB `file.chunk` messages on the session itself. This is
  always available, and it's what Bluetooth and links made by `shared/netlink.js` use.
- **fx:** with hello `{fx: 1}` and welcome `{fx: token}`, on the network or a cable, the bytes go as
  one plain HTTPS stream on the session's port. The guest PUTs what it sends and GETs what the host
  sends (after `file.pull`), pinning the host's certificate. The host checks the token.

Both ran in the app's main process, so a large copy competed with the window, the clipboard and
input for the same event loop. A file was one stream, and verifying it meant reading it again.

### fx2: the file engine

- **Its own process.** `shared/fx2.js` starts `shared/fx2-engine.js` in an Electron utility process
  ("TwinDesk Files"), or in the same process under plain node or with `TWINDESK_FX2_INPROC`. It has
  its own HTTPS server on a free port with the session's identity, and the guest pins it as it pins
  the session.
- **Negotiation:** hello `fx2: 1`, welcome `fx2: {port}`, and `file.pull {fx2: 1, size}`.
- **Requests:** `PUT|GET /twindesk/fx2/<id>?i=&off=&len=&total=`, with the fx token in `x-twindesk-fx`.
- **Ranges.** A file up to 8 MB goes as one range, and a bigger one as 4 parallel ranges. The receiver
  sizes the file up front and writes each range at its offset.
- **Verified while streaming.** Both sides hash each range with SHA-256 as it streams. `file.end`
  carries the sender's hashes (`{fx2: [hex]}`), and the engine compares them, so the file is never
  read twice.
- **Receivers** use one hook (target, adopt, fail) and never see fx2's bytes.
- **Small files.** Up to 16 at once, asynchronous writes with backpressure on every receiver.
- **Hardening.** A file stops at its offered size, a full disk fails cleanly, and a sender can't name
  a temporary file.
- **Fallback.** Anything wrong before the first byte went sends that file, and the rest of the
  session's, the fx way, then as `file.chunk`. `TWINDESK_NO_FX2=1` turns fx2 off.

Historical measurement: 10,000 files of 10 KB went from a Windows PC to a Mac in 47.6 s.

Tests: `shared/test/fx2.js` (30 MB in 4 ranges), `shared/test/fastfile.js` and `shared/test/drop-async.js`.

### The phone and fx

From 2.5.2 the Android app says `fx: 1` in hello too, and moves file bytes the fx way: it PUTs what
it sends and GETs what the computer sends after `file.pull` (`Files.kt`, `Link.fx()`), pinning the
computer's certificate as the session does. Before, its bytes went as base64 `file.chunk`, a third
more on the wire. As with computers: on the network, a cable or a Wi-Fi Direct group / hotspot, never
Bluetooth; anything wrong before a byte went sends that file and the rest as `file.chunk`
(`file.pull {failed}` one way, a refused PUT the other). An older computer gives no token, so it still
gets `file.chunk`; an older phone never asks.

Then the phone says `fx2: 1` too (not on the cable: adb reverse carries only the session's port) and
does fx2 both ways (`Fx2.kt`): its ranges in parallel, each read or written at its offset, the range
hashes in `file.end`. A file it can't read at offsets (a stream, not a file) goes the fx way alone;
anything else wrong before a byte went: that file and the rest of the session go the fx way.

### The iPhone and iPad and fx2

The iPhone and iPad app says `fx: 1, fx2: 1` in hello and does fx2 both ways (`Fx2.swift`), with the
same fallbacks as the phone: anything wrong before a byte sends that file and the rest of the session
the fx way, then as `file.chunk`. That holds on the network, a Wi-Fi Direct group or a hotspot (its own
`172.20.10.x` or the computer's), and on the cable, where `Usb.swift` mirrors the files engine's port
from welcome too. Bluetooth keeps `file.chunk`. It used to keep `file.chunk` on groups and hotspots.

Files to an iPhone or iPad whose session is on Bluetooth wait for Wi-Fi (netlink.js `holdOut`): the
computer sends `net.need {why}`, and the app moves the session onto the network both are on with
`hello {resume}` (`Link.move`), at once when it's on screen, else once its notification is tapped and
TwinDesk opens. The held offer then goes on the moved session. Nothing in 5 minutes: it goes through
Bluetooth as `file.chunk`. Off screen or out of focus the app moves the session back onto its Bluetooth
pipe the same way (`hello {resume}` over the pipe), so neither move ends the session.

### Dragging a file out of the phone mirror

`phone.drag.file` (phone → computer) names the one file held by the drag gesture in its mirrored
screen: `{name, data?}`. `name` is the file's name and `data` is the file's bytes (base64). A
`path` in the message is ignored, so the phone cannot name a file already on this computer. The
computer writes `data` under its own temp directory and starts a native drag only for that file,
when the pointer leaves the picture with the button held. No `name`, or no `data`: nothing is
held, so no drag starts. An older phone sends nothing, so the window
behaves as before; an older computer ignores the message, so the phone's other work goes on. The
phone reads only the file the gesture holds, never another one. The phone sends it only when it
fits the socket's queue (at most about 12.1 MB of file). Otherwise it sends the clear form. It never uses a `file.offer` from the same phone for this: an offer is an
independent transfer. Dropping files onto the mirror (computer → phone) is unchanged.

### Fast files on a link made for them

Wi-Fi Direct groups and hotspots made by netlink.js carry fx and fx2 as the network does (they used
to keep `file.chunk`). The link stays up while bytes move: each side touches netlink's `files` need on
its bytes (`FastFiles.active`, `Netlink.touch`), as `file.chunk` does.

### The files engine on demand

The computers' files engine (`shared/fx2.js`) runs only when something may need it: a session, another
TwinDesk computer on the network, a socket coming in, a hello going out, or a job. It stops 30 s after
nothing does, never during a session. Its port goes in welcome, so a host whose engine isn't up yet
holds the welcome until it listens (a few tens of ms; up to 1.5 s, then without `fx2`).

### fxPlain: unencrypted file transfers

Files › Encrypt file transfers, on by default. Turned off, file bytes can go over plain HTTP:

- **Negotiation:** the guest's hello `fxPlain: 1` (a computer when its switch is off; the phone
  always, so its computer decides), the host's welcome `fxPlain: {port, fx2Port?, token}` only when
  the guest asked and the host's switch is off too. Either side without it: TLS as before.
- **Where:** `port` is the app's plain server for fx (`shared/fastfile.js`), `fx2Port` the files
  engine's (`shared/fx2-engine.js`). Same paths and requests as fx and fx2.
- **Token:** its own, random per session, sent in the encrypted welcome. The session's token never
  goes in the clear, and the plain servers take only the plain one.
- **What stays encrypted:** the session, and so `file.end`'s SHA-256s (fx2's per range). The
  receiver checks them, so a file can be read on the network but not changed unnoticed.
- **Never over the cable** on the phone: adb reverse carries only the session's port. The phone's
  plain requests use their own HTTP/1.1 client (`FxHttp.kt`), since the app's network policy refuses
  cleartext everywhere else.

### TwinDesk Drive

A synced folder with its own `drive.*` messages on the session. Its bytes go over HTTPS on the
host's session port, as fx's do: the guest GETs and PUTs on `/twindesk/drive/`, pinning the host's
certificate and showing the session's fx token. Never over Bluetooth. See [drive.md](drive.md).

### Waiting to send, Pause and the rest of a batch

Send files keeps what can't go now in an outbox (`shared/outbox.js` on the computers, `Files.Waiting`
on Android): files sent while no device is connected, a batch's rest after Pause, and the files a
dropped connection cut off. Only the paths are kept, never copies. Nothing polls: the outbox is
looked at when a device connects.

On iPhone and iPad the record on disk is the waiting share's only truth. Each file's record is
`waiting` (for one exact computer and pairing), `choice` (a person must pick) or `sending` (a
target was picked). The record is written before the entry exists in memory; if that write fails
the entry is shown as not saved and only a person's tap can send it. Opening the prompt writes
`choice` first. Only a successful write of `sending`, with the chosen target, lets the transport
start. The record is deleted only after the transport accepted the file. A refused send goes back
to its former state; if that write fails, `sending` stays. After a restart `sending` becomes
`choice`, because it may already have gone, and is never sent by itself. A batch is one record per
file: no file's failure changes another file's record, and there is no rollback of several
records. `choice` never becomes `waiting` without a person. When the pairing store cannot be read,
nothing is sent, even while connected, until a readable store proves the owner; what cannot be
proved is a `choice`. Records from before these states existed are read as `choice`; a copy
with no record (the released app's leftovers) is deleted at start, never listed, and a damaged
record with its file is shown as `choice`. The Outbox copy lives as long as its record or its
running transfer: the transfer removes it when it ends, and Remove, Forget and Cancel remove it
too. The Files page lists each waiting share with its
name, its computer (or Choose a computer), Send… and Remove. The record keeps the copy's file name
and the computer id in clear, and a salted SHA-256 of the id, fingerprint and token, never the
token. Only staging files (Documents/Inbox, the app's temporary folder) are moved into the
outbox; anything else is copied, so a cancel or Forget never deletes the person's file. Forget
drops that computer's records and copies. A choice need does not hold back other shares that may
go, and new targets are a reason to flush. The share extension and a drop keep the computer seen
when the share was taken, not whoever is connected when the bytes arrive.
An entry names one device **and** one pairing lifetime id (`peer`, `pair` in the saved entry): a
random value made when a person pairs the two devices and saved in the pairing record
(`paired.json` on the side that accepts, `hosts.json` on the side that dials). A new pairing that
takes the same device id is offered, sent, resumed and settled nothing of the old one's files, Pause
then Resume goes back to the exact lifetime that kept the batch, and Forget drops that device's
entries from the saved list too. The id survives a grant (the mesh introducing the same pair again)
only with proof that it is the same installation: a live authenticated session under the old
credential on the host, or the same saved certificate fingerprint on the guest. Without that proof a
grant starts a new id, and the old files do not go to it. A manual pairing again, or a QR pairing,
always starts a new id, and Forget removes it. The two directions of one pair are two saved records;
they share one id only with such proof, which the host record does not keep (it saves no peer
fingerprint), so a file queued in one direction stays visibly waiting when the other is connected
and Resume reports no success. Forget also retires the batches the device had on their way (so the
closing socket writes no remainder back) and clears the last-connected record they would otherwise
wait on. A new send while nothing is connected carries a lifetime only when the saved record proves
that destination; an old last-connected record it cannot prove is not promised a delivery. An entry
saved before the pairing was recorded has no lifetime: it stays listed for a Remove and goes only to
a session with no pairing identity to tell it apart, never on a guess. An entry saved by the
unreleased token-hash version keeps its value; an upgraded record takes that same value as its id
once, so those entries still match, and any other entry stays waiting. Android's `Files.Waiting`
records the computer and its pairing lifetime the same way.
An Android record from an older version gets a random id at its first
read, saved before it is used, and a waiting entry bound to the token-derived value is moved to it
once, only when the saved record still proves that value.
On Android an entry (`Files.Waiting`) names the computer and one pairing lifetime id: a random value
saved in that computer's record, kept through a token renewal of the same pairing. A new pairing that
takes the same device id gets a new one and nothing of the old one's files; Forget, and a refused
token, drop the computer's entries. A record from an older version gets its id at the first read, saved before it is
used. An entry the released app wrote names the computer only and is given that computer's saved
pairing once; one bound to the token-derived value of an unreleased version is moved to the id once,
only when the saved record still proves that value. Any other entry without a pairing stays listed
for a Remove.

- **`file.cancel {id, pause: true}`:** the sender paused its batch. The receiver drops that file as
  for a cancel, ends the batch without `files.done` and remembers its folders.
- **`file.offer {…, cont}`:** a batch that carries on an earlier one. `cont` is the first batch's id.
  A receiver that remembers it puts the files into the same folders (no "Photos 2"), and a receiver
  that doesn't simply ignores it. Only files that didn't arrive (no `file.done ok`) are offered again.
  A file that started arriving goes on from the ranges the receiver names in `file.accept`'s
  `resume`, once the sender has checked them against its own file and said `file.resume {id, off}`;
  a sender or receiver that does not know them sends the file from its start.

Both fields are optional: an older app ignores them, so no capability is needed.

### Folder sync, Galaxy to Mac

With hello `folderSync: 1` and a Direct Mac welcome `folderSync: 1`, one readable folder on the
Galaxy can be copied one way into one folder on the Mac. It uses the ordinary `file.*` messages and
the encrypted `fx` upload; it is not a Send and never appears in Received Files.

- **`folder.sync`:** the Galaxy sends `{sel, on}`. `sel` is an opaque selection id (letters, digits,
  `.`, `_`, `:`, `-`) for the picked tree, and `on` is whether copying is on. The Mac answers on that
  socket with `{sel, on, grant}` or `{sel?, on: false, why}`. `grant` is a fresh opaque receive grant
  for this socket, this selection and this destination. `why` is `unsupported`, `not_approved`,
  `folder`, `route` or `off`. A Mac with no destination folder, or no approval for the exact pairing
  and that `sel`, grants nothing; a new `sel` needs the Mac's approval again. A `folder.sync` from a
  replaced socket is ignored and gets no answer. The Mac applies a click only to the pairing and
  selection shown when it was made. When it approves the current selection, it sends `{sel, on: true, grant}` unasked. The grant dies on a route change,
  Stop, Forget, a changed grant, a changed folder or a changed selection.
- **`file.offer drop: 'folder-sync'`:** `{id, grant, rel, size, sha256}`, one file at a time. `rel`
  is the path under the picked tree, `/`-separated, and `sha256` is the source digest. The Mac
  refuses an offer whose grant is not current, whose path has a segment it cannot represent, or
  whose size is over `FILE_MAX_BYTES`. A file already there with the same bytes gets
  `file.done {ok: true, same: true}` and no `file.accept`: nothing is uploaded.
- **Then as any file:** `file.accept`, the fx2 or fx PUT or `file.chunk`, and `file.end {sha256}`.
  fx PUT bytes reach the Mac for the current peer with no socket; they count only while the grant's
  socket is the current one, and a chunk on any other socket is ignored. The Mac stages beside the
  destination under a name it makes, requires the offered byte count and the offered digest of the
  staged bytes as they are on disk (an fx2 file is written by the files engine, so the running hash
  never sees it). Every writer checks that the same regular staging file is still inside the
  destination and has one link. A missing, moved or linked stage aborts the transfer and clears
  the partial bytes through its open descriptor. `file.done {ok: false}` names that fixed reason and carries no path. The Mac checks the grant and the staging path
  again before publishing with the Save As pattern (no-clobber link or guarded atomic replacement). `file.done {ok: true}`
  follows publication.
- **Reconnect:** a partial file is discarded. The next eligible connection gets a new grant and
  rescans. A completed file whose acknowledgment was lost is recognized by its bytes at the
  destination and is not uploaded again. An incomplete one starts at byte zero with a new id.

### File size

`FILE_MAX_BYTES` is 16 TiB (it was 4 GiB, #143). Offers above an older app's 4 GiB are refused there
with `too_big`, as before.

## Compatibility

| This app ↔ other side | Input | Files |
|---|---|---|
| 2.5 ↔ 2.5, network or cable | tdv2 (native where the helper has tdfast) | fx2 |
| 2.5 ↔ 2.5, Wi-Fi Direct or hotspot | tdv2 if UDP gets through, else tdv1 | fx2 |
| 2.5 ↔ 2.5, Bluetooth | tdv1 | file.chunk (moves to Wi-Fi Direct when it's big) |
| 2.5 ↔ 2.4 or older | tdv1 | fx or file.chunk |
| Computer ↔ Android, network, Wi-Fi Direct or hotspot (both up to date) | tdv1 (no lane on Android yet) | fx2 (fxPlain when the computer allows it) |
| Computer ↔ Android, cable | tdv1 | fx |
| Computer ↔ Android 2.5.2+ (older) | tdv1 | fx on the network or a cable, else file.chunk |
| Computer ↔ Android, Bluetooth, or an older side | tdv1 | file.chunk |
| Computer ↔ iPhone or iPad, network, cable, Wi-Fi Direct or hotspot | tdv1 | fx2, else fx, else file.chunk |
| Computer ↔ iPhone or iPad, Bluetooth | tdv1 | file.chunk |

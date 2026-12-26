# Files with LocalSend-compatible apps

TwinDesk on the Mac and on Android can find devices that run an app speaking the LocalSend protocol
(v2), send them files and receive theirs, with no TwinDesk on the other side and no pairing. It runs
beside the computer's session and needs none. "LocalSend" names the protocol; TwinDesk is not
affiliated with LocalSend.

## Turning it on

It is off until you turn it on, on each device:

- **Mac:** Files › *Files with LocalSend-compatible apps*.
- **Android:** Files › *Files with LocalSend-compatible apps* (it is there without a computer connected).

While it is off nothing is listened for, announced or accepted. Android also requires the Files module and suspends LocalSend in cable-only mode.
With the screen off and no active transfer or pending offer, Android pauses multicast announcements
but keeps the TCP listener open.

## What it does

- **Finds devices** on the network by the protocol's multicast announce (UDP 224.0.0.167:53317), or by
  an address you type (*Add a device by its address*) where the network doesn't carry multicast.
  Receiving starts on TCP 53317. When that port is already taken (the LocalSend app on this device),
  receiving moves to a free port the operating system chooses. Other devices are told that TCP port,
  in the announcement and in `/info`, and only after it is open. Discovery stays on UDP 53317.
  A different port asked for by the caller is used as given: if it is taken, this device can still
  find others and send, and does not receive.
- **Sends** files (folders too, from the Mac) to a device you pick. The other person accepts there.
  A device that asks for its PIN gets a field for it. On Android, select **Send nearby** in another
  app’s Share menu while LocalSend is enabled, then pick a device. The picker keeps the shared files
  accessible while the transfer runs. Closing it cancels an unfinished send.
- **Receives** only what you accept. Every transfer is asked about first, with who it says it is,
  its address and whether that device was checked before; there is no "always accept". Accepted
  files go to the Mac's received-files folder, or Downloads › TwinDesk on Android.

## What keeps it safe

- **Certificates.** Each device has a self-signed certificate; its SHA-256 is the fingerprint the
  protocol announces. An announce is only a claim: a device is listed as verified after a TLS
  connection to its address shows that certificate, and files are sent only over a connection whose
  certificate is the expected one (checked before a byte of the request is written). Our own
  connections present our certificate too, so a receiver that asks for one can check who is sending.
- **Key exchange.** On Android 17 (API 37) and later, incoming and outgoing connections prefer
  `X25519MLKEM768`, then `X25519` and `secp256r1`. If the platform rejects the preference, the
  socket keeps its previous TLS settings.
- **Who is asking.** The device behind an offer is the certificate its connection presented, never
  the name, fingerprint or address the request writes about itself. A sender that presents none (an
  older app, or anything that only says who it is) is still asked about, as *didn't prove which
  device it is*, with no fingerprint shown, and is never a known device. *Known* is a certificate
  the person here accepted files from before, or sent files to (kept in `localsend-known.json`:
  fingerprints, names and timestamps, no keys, the last 256). A name that reads like a known or listed device's
  from another certificate is called out in the question. A device already checked isn't renamed or
  moved by an announce or a `/register` that doesn't come with its certificate.
- **No downgrade.** Devices with encryption off (plain HTTP), protocol v1 and versions after 2 are
  listed as not supported with the reason, and nothing is sent to them. A device known over HTTPS is
  never moved to HTTP by a later announce.
- **Sessions.** One token per file, only from the address that made the offer; the body must be
  exactly the size that was offered, and a file that comes with a SHA-256 must match it. Only the
  sender's address can cancel its session.
- **Names.** What a sender calls a file never decides where it lands: `..`, separators, control
  characters and reserved names are removed, nothing existing is replaced. Characters that are not
  shown or that turn the text around (the right-to-left override in `invoice‮fdp.exe`) are taken
  out of file and device names. Letters that only look alike (Latin and Cyrillic "a") are not told apart.
- **Limits.** Local addresses only; one address holds at most 12 connections and the server 64 in
  all, so one stranger can't take every connection and keep everyone else out; one question per
  address at a time and three in all, counted again in the same step that asks, so requests
  arriving together still make one question; two offers being read per address; a pause after a
  Decline; four transfers at once; 5000 files an offer; a free-space check; idle sessions end.
- **Interfaces.** The port is open on every interface (addresses come and go), and a connection that
  arrives on an address that isn't a local network's is closed before TLS; one from an address that
  isn't local gets 403.
- **What arrives.** On macOS every received file, and each folder made for it, is marked as
  downloaded (`com.apple.quarantine`), so Gatekeeper checks an app or a script before its first run.
  On Android, Accept needs the phone unlocked: on the notification (Android 12 and later ask for the
  unlock themselves) and on the page shown over the lock screen. Decline never does.
- **On and off.** Turning it off while it is still starting leaves nothing listening.

## Not supported

Plain HTTP devices, protocol v1, the browser download API (protocol section 5), the HTTP address scan
(section 3.2: use *Add a device by its address*), and text messages as messages (they arrive as a
file, with the text shown in the question).

## For developers

| File | What |
|---|---|
| `shared/localsend/core.js` | The protocol for Node: identity, discovery, server, client. No Electron. |
| `shared/localsend/wire.js` | The setting, the state a page shows and its actions. No Electron: the app gives it its dialogs. |
| `shared/ui-localsend.js` | The cards on the Files page (`UI.localsend()`). |
| `mac/localsend.js` | The Mac's question, file dialog and notifications around `wire.js`. |
| `android/.../LocalSendCore.kt` | The same protocol in Kotlin, with nothing of Android. |
| `android/.../LocalSend.kt`, `LocalSendUi.kt` | The phone around it: the switch, Downloads, the question, the cards. |



The two loopback suites use stand-in peers, including a receiver requiring a client certificate.
Separately, both the Node and Kotlin cores exchanged files with the
[official LocalSend CLI 1.18.2](https://github.com/localsend/localsend/releases/tag/v1.18.2)
in an isolated Linux container. The CLI held TCP 53317, each TwinDesk core used a fallback port,
and received bytes matched in both directions. The CLI discovered TwinDesk through explicit
loopback registration. This does not exercise multicast or either app's UI.

```
node shared/test/localsend.js           # two Node nodes, a client and a receiver written from the protocol text
node shared/test/localsend-android.js   # the Kotlin core on a JVM against the Node core (needs Java and Gradle's cache; skipped without)
```

`core.js` and `LocalSendCore.kt` are TwinDesk's implementation of LocalSend Protocol v2.2
(https://github.com/localsend/protocol). No LocalSend code is included. TwinDesk is not affiliated
with LocalSend. The protocol text is MIT, Copyright (c) 2022-2024 Tien Do Nam.

The announcement's `port` (protocol section 3.1) is the TCP port peers connect to, not the UDP
discovery port. Both cores therefore write it from the socket that bound (`address().port` /
`localPort`) and do not announce until that bind has finished. Fallback applies only when the
requested TCP port is the protocol default, 53317. `port: 0` and any other explicit port are bound
exactly, which is what the tests use.

# Connect with Android: phone to phone

An Android phone has one active session at a time. Starting a phone session disconnects
a connected or connecting computer. When a computer session is welcomed, the phone session ends.

## What it does

- **Files**, both ways, into Download/TwinDesk. Use Send files on the Android page, or share from any
  app to TwinDesk while no computer is connected.
- **Clipboard** text, both ways.
- **Notifications**, both ways. Sending this phone's own notifications needs notification access
  (the full build).
- **The other phone's Messages, Photos and Files**: read and answer texts, look at photos and save
  them, browse its storage and save files. Each needs that phone's permission, and Allow asks it there.
- **Screen**: the other phone's screen, to look at only. There is no control. The other phone taps
  Start (Android's own prompt).

## In the list

Each phone under Connect with Android is drawn from what the app already knows, so an old row does
not look as ready as a live one. A session now reads Connected. One that just ended reads
Disconnected just now. A phone or saved pairing not heard for a while carries its age (Last seen 3 h
ago, 40 days ago), and a pairing not used for a month reads as dormant. A pairing is never called
offline or expired: its token works until Forget, and Connect stays available.

## Who hosts

The phone that taps Connect is the guest, and the other phone is the host.
Connect with Android must be on. Cable-only mode suspends hosting and phone discovery.

- **Host for other phones** on: the phone runs a TLS server on TCP 47806, falling back to a free port if the bind fails.
- Off: a phone near it sends `peer.ask` over discovery. A paired phone starts hosting at once. A new
  phone gets an Allow / Not now prompt, then hosting runs for two minutes and stays up while pairing or hosting a session.

Phones find each other through the existing discovery beacons. With phone discovery on, a beacon carries
`ap: 1`, plus `phost: <port>` while it hosts. Computers ignore both fields, and older phones ignore
other phones' beacons, so nothing changes for them.

## The session

- **Pairing and hello** are the computers' own protocol: numeric comparison with a 6-digit code on
  both phones, a token, and the certificate pinned. The guest uses a second `Link` instance with its
  own paired list (`peerHosts`). The host's key is ShareKey (Android Keystore).
  A connection gets one `pair.start`, as on the Mac: a second one ends the pairing, closes the
  connection and counts as a failed try for that address.
- After the first session, the guest gives the host a token and certificate of its own (`peer.rev`).
  Either phone can then connect to the other later without pairing again. A port outside
  1...65535 is not kept: the host saves 47806 instead, as iOS does, so no link is built to it.
- **Messages on the session:**
  - `clip`, `notif`
  - `f.offer` / `f.accept` / `f.done` / `f.cancel`
  - `q` → `r` requests, matched by `qid`
  - `screen.ready` / `screen.state` / `screen.stop`
  - `peer.sound` / `peer.sound.want` / `peer.sound.state`: the sharing phone answers a want with
    its state, but not the same want again (on, port, token and key) while that sound is still on, because an older
    app asks again after every state. The listening phone answers a state only when playing its sound is switched on here, and once for each
    capture (its UDP port and token), so the two do not keep answering each other.
- **Bytes travel outside the session**, as HTTPS to the host, checked with the session's key
  (`x-twindesk-peer`, sent in `peer.key`) and the session's address:
  - `PUT|GET /peer/f/<id>`: the guest PUTs what it sends and GETs what the host sends.
  - `POST|GET /peer/screen`: the guest POSTs its screen and GETs the host's. The packets are
    `ScreenStreamer`'s (scrcpy's 12-byte headers) with H.264. A new stream starts at a keyframe.

## Code

| File | Role |
|---|---|
| `Peer.kt` | Both roles, pairing as the host, the features |
| `PeerServer.kt` | TLS, WebSocket and HTTP/1.1 |
| `PeerScreen.kt` | Capture service, encoder, viewer |
| `PeerUi.kt` | The Android page, its dialogs, the other phone's Messages, Photos and Files |

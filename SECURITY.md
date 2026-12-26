# Security

## Reporting a vulnerability

Please report security problems privately, not in a public issue:
**[Report a vulnerability](https://github.com/InukaAsith/TwinDesk/security/advisories/new)**
(the repository's Security tab › Report a vulnerability).

Include what you can of:

- the TwinDesk version and platforms (Mac, Android, Android TV, iPhone or iPad);
- what an attacker needs (the same network, Bluetooth range, a paired device, a local account);
- steps to reproduce, or a proof of concept;
- what it gives them (reading the screen or files, injecting input, running code, a crash).

You'll get an answer within a few days. Fixes go out in the next release, or sooner for anything
that lets an unpaired device in. Once a fix has shipped, the advisory is published and credits you
unless you'd rather not be named.

## Supported versions

| Version | Fixes |
|---|---|
| Latest release | Yes |
| Older | No: update to the latest release |

The Mac, Android phone and iOS updaters check the fork’s GitHub releases.

## How TwinDesk protects a session

- **Pairing.** In manual numeric pairing, the person at each device confirms the same 6-digit
  code derived from the host's certificate fingerprint and a nonce from each side. The guest commits
  to its nonce before seeing the host's. The Mac refuses new attempts while five failures or
  cancellations from that address remain in the last ten minutes. It excludes `127.0.0.1`.
  With automatic joining enabled, a paired Mesh computer can introduce two computers without
  another code exchange.
- **Native Mac sessions** use certificate-pinned WSS (TCP 47800 by default), including over USB
  and Bluetooth LE. The Mac host compares the presented token’s hash in constant time.
  TwinDesk Web has separate pairing and supports both HTTPS and unencrypted HTTP.
- **Input lane (tdv2).** Mouse and keyboard over UDP use AES-256-GCM with a random key made for each
  session and sent inside the TLS session (one key per direction, HKDF-SHA256), and a 64-packet
  replay window.
- **Files.** File transfers are encrypted by default. In Direct mode, turning off Files › Encrypt
  file transfers lets compatible peers transfer file bytes over HTTP with a separate per-session token.
- **Optional services.** TwinDesk has no account service. TwinDesk Network uses Tailscale, and
  an Android phone can reach a Direct Mac through a [self-hosted relay](docs/relay.md).
  TwinDesk Web can deliver encrypted notifications through a browser push service.
- **Exposure before pairing.** On the Mac’s native control port, an unpaired device can request
  pairing but cannot use paired features. The Mac closes unauthenticated control sockets after 70 seconds
  and keeps at most 16 per non-loopback address.

## Known limitations

- **Pairing storage.** A Mac stores tokens for hosts it dials in `hosts.json` or `hosts-mesh.json`
  and hashes for incoming pairings in `paired.json` or `paired-mesh.json`. Anyone who can read
  the host files can copy those tokens. Android phones keep host tokens in private preferences.
  iPhone and iPad keep host tokens in the Keychain. TwinDesk Web saves pairing credentials
  in browser storage and includes the device ID and key in the page’s URL fragment.
- **Discovery** broadcasts each device's name, ID, kind, port and certificate fingerprint on the
  local network (UDP 47801), and Bluetooth LE advertising shows its name while TwinDesk is looking
  for devices. None of these lets a device in without pairing.
- **Tailscale.** TwinDesk follows your tailnet's access rules. Anyone your tailnet lets reach the
  computer can try to pair with it, as on a local network.
- **Remote control is the point of the app.** A paired device can see the screen and send input
  wherever you have turned those features on. Forget a device you no longer trust (Connection ›
  Forget) and its token stops working at once.

## Out of scope

- Attacks that need the device unlocked and in hand, or administrator or root access.
- A paired device using the features you turned on for it.
- Antivirus false positives on the installers (see #12).
- Bugs in the operating system, Electron, scrcpy or adb, unless TwinDesk uses them unsafely.

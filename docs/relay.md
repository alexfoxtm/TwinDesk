# Your own relay

TwinDesk connects devices on the same network, over a USB cable, over Bluetooth, or through Tailscale. **Your own relay** adds one more way: an Android phone away from your Mac’s network connects through a small server that you run yourself. It is off until you add one, and nothing is sent anywhere before that.

## What the relay sees

- The relay only joins two connections and copies bytes between them.
- The session inside is TwinDesk's usual one: TLS with your computer's pinned certificate and the pairing's token. The relay can't read it or change it.
- The relay sees the connecting IP addresses, a stable computer ID derived from the certificate fingerprint and the optional relay key. These setup messages precede the encrypted session.
- It keeps nothing on disk.

## Run it

You need Node 16 or later on a machine that both devices can reach, for example a small cloud server, or a home server with a forwarded port.

```
node relay/twindesk-relay.js --port 47100 --key "choose-a-secret"
```

The key is optional, but use one: only devices given the same key can use your relay. The Mac and relay strip characters outside ASCII `0x21`–`0x7e` and keep the first 128 remaining characters. The relay refuses to start if a nonempty key becomes empty. The environment variables `RELAY_PORT`, `RELAY_KEY` and `RELAY_HOST` work too.

Run the relay on another machine, not on the computer itself.

## Add it

1. On the Mac in Direct mode, go to **General › Your own relay**.
2. Enter the address (for example `relay.example.com:47100`) and the key, then click **Save**. The row says when the computer is connected to the relay.
3. Connect the phone once on the same network. It learns about the relay from the computer.

When the Mac is missing from local discovery, Android tries the relay on alternate attempts that
reach this step after other routes such as Tailscale. A resume without a saved address can try it
on every such attempt. Removing the address clears it on Android at the next Direct welcome
outside the embedded network.

## Cost

While an address is set, the computer keeps one idle connection to the relay and sends a ping each minute. The phone does nothing until it needs the relay. Without an address, nothing runs.

# TwinDesk embedded Tailscale

The embedded Go engine, device-name validation, one-use local bridge, and private-tailnet fixtures come from AppShare at `acf64930eac04c976f204441e64dc25a67c69b6d`. TwinDesk uses its own node identities, profile directory, and TCP port 47800. Build outputs include the Go and dependency notices.

Sign in to the same Tailscale account in each TwinDesk installation. The Mac's embedded Tailscale pairing QR names its stable node and pins its TwinDesk TLS certificate. The Mac must approve new pairings. An embedded session requires the approved TwinDesk token from the device on the witnessed Tailscale route. Each dial uses a short-lived local bridge with a one-use proof before TLS. Stop closes the bridges. Sign out removes only the local TwinDesk network profile.

Commands are `./build.sh mac arm64 <output>` (or `x64`), `./build.sh ios`, and `./build.sh android <output>`. Use Go from go.mod, Xcode for Apple builds, and the pinned NDK for Android.

An Android phone, iPhone or iPad paired on the LAN can use that pairing over the embedded network without another QR scan. Sign in on both devices. With cellular data and no local Wi-Fi or Ethernet path, ordinary Connect prefers an eligible embedded route over a cached LAN address or beacon and a nearby Bluetooth radio. Bluetooth remains available when there is no eligible route. A working session stays connected. USB, explicit invitations and Android's existing relay and standalone Tailscale choices keep their own rules.

In the foreground, iOS can return over cellular after an accidental drop if Reconnect automatically is on and the same Mac is still selected. Android can use the embedded route on its first return attempt when the saved session allows a reconnect without taking over. Stop or Sign out cancels an outstanding embedded attempt.

The iOS Tailscale card lists saved Macs. A Mac without a saved node can be checked when the engine sees same-account candidates. Connect tries up to four per action, rotating larger lists. Only a matching TLS certificate allows the saved token to be sent. A matching Mac ID in the authenticated welcome is required before saving the node. A known node limits the dial to that node. Use **Pair over Tailscale** on the Mac for a new pairing or explicit repair. The QR remains available while the listener is ready, even when a phone is connected. Direct mode still enforces its single-session rules.

When both devices run TwinDesk Network, a paired phone or tablet can refresh a saved Mac node without scanning another QR. Connect locally to the same Mac once. Direct and Mesh send their current node through the authenticated session when the listener is ready, including after a restart or a move from Bluetooth to Wi-Fi. The update leaves the working connection in place. A remote dial still requires the exact saved node in the eligible online set, the pinned certificate and the pairing token. Replacing the phone’s node on the Mac still requires explicit repair.

On Android, the `TwinDeskNetwork` logcat tag reports up to 64 transitions per process. `selfPresent=false` while running can mean an incomplete engine snapshot. `online=0` means no eligible online Macs were reported. With candidates present, `missing` counts saved bindings absent from that set and `matched` counts those present. The local route line compares the previous binding with the authenticated Mac’s announcement. The embedded dial line reports whether an attempt reached welcome. An Offline row alone cannot distinguish a stale binding from an absent peer.

On the Mac, local `[network]` lines report service state and `serveReady` on transitions. An authenticated phone connection reports just its OS and transport. Only witnessed ingress reports `embedded-tailnet`. The `ip` category also includes local TCP bridges.

After returning to Wi-Fi, Android verifies the paired Mac's certificate over its local network before switching back to the normal connection. TwinDesk Network stays signed in for the next fallback. A manual TwinDesk Network connection on the same Wi-Fi stays on that route until the network changes.

An already-authorized Mac can use Android Wireless debugging through the embedded route while the phone has Wi-Fi and its current wireless ADB listener is available. Android's own debugging approval still applies, and Stop or a connection change closes the tunnel. TwinDesk preserves the wireless TLS listener when the Galaxy returns to its LAN connection. Initial Wireless debugging pairing remains on the same Wi-Fi.

On cellular, TwinDesk can use an already-running authenticated ADB listener at the phone's loopback address. It forwards the Android authorization handshake and accepts only an existing Mac key. TwinDesk does not enable the listener or enroll keys over this route.

In Direct and Multi-device mode, open Receive screen on an updated iPhone or iPad to view the paired Mac over Tailscale. The Mac must be sharing or allow the viewer to start sharing. Video uses a per-session TURN relay on the same embedded route. When both apps support interactive viewing and the Mac allows screen input, you can use the keyboard and pointer and choose among the displays and desktops the Mac offers. Older viewers stay view-only. Audio, camera and shared folders still require a direct connection on iOS.

Updated Macs and Android phones carry screen and audio through a per-session TURN relay. Native Android mirroring and shared folders in both directions also use the embedded route. These connections require a current pairing session and keep the existing screen and folder permissions. Ordinary file transfer and Photo Save As use the authenticated session. Automatic Direct-mode photo backup over the embedded route requires an unmetered connection.

Direct mode can use the Android lock viewer over the embedded route when the Mac's existing Screen Sharing and remote-view permissions allow it. USB and Wi-Fi Direct require their underlying physical links. Separate fast-file endpoints continue to use the normal connection. Local and standalone Tailscale routes retain their existing behavior.

# Assessment: upstream issue #185 (Wi-Fi Direct drops)

- Upstream: [InukaAsith/TwinDesk#185](https://github.com/InukaAsith/TwinDesk/issues/185) "Comprehensive Bug Report v3.0.0", filed 2026-11-10 by alikalhor77, closed 2026-12-13T14:08:56Z by InukaAsith.
- Assessed tree: `t3-assess-wfd` at `962b448f`, compared with `upstream/main` at `178adf41` (the head UPSTREAMS.md records for the last sync).
- Scope: the Wi-Fi Direct part only (item 1), plus the app-level drop symptom it shares with item 2. Items 3-9 are Windows-specific or other features.

## What the issue says

- Wi-Fi Direct is "in an unusable state", with "severe connection drops, and instability"; the reporter recommends removing the feature until it is rebuilt.
- Hotspot transfers dropped at the application level while the OS link stayed up; "Take Over" re-established the session immediately.
- The owner answered on 2026-11-13: "I'm investigating wifi direct" (comment 6842856028).
- The timeline has no linked commit: the issue was closed by hand, after the last upstream push (2026-12-13T11:57). There is no upstream patch to port.

## Failure mode reproduced by code-reading

1. **The group goes, the IP socket dies.** The Wi-Fi Direct group is Android `WifiP2pManager` (`android/app/src/main/java/com/twindesk/android/Netlink.kt:31-125`). If Android tears the group down, the interface and its 192.168.49.x address disappear and every socket on it closes. The session link sees the close (`mac/mesh/link.js:395-413`) and reconnects with backoff, address rediscovery and the Tailnet fallback (`mac/mesh/link.js:425-446`). The Bluetooth socket is kept as the fallback while the session was moved onto Wi-Fi (`docs/mesh.md:197-202`, `ctx.alt` / `link.alt`), so a group drop degrades the session to Bluetooth instead of ending it. A socket that stays open but silent is closed by the keep-alive after `TIMEOUT_MS` / `IDLE_TIMEOUT_MS` (`mac/mesh/link.js:473-495`).

2. **The phone bridge loses ADB and the screen.** The bridge's scrcpy control session closing sets an error and restarts after 2 s (`mac/phone-bridge.js:727-734`). On a Wi-Fi Direct link alone, Android cannot switch wireless debugging on, because a Wi-Fi Direct group is not a Wi-Fi network (`mac/phone-bridge.js:40-42`, `:522-531`; mesh copy `mac/mesh/phone-bridge.js:421-431`). Without TCP mode 5555 set up beforehand (`_tcpip`, `mac/phone-bridge.js:696-710`) the bridge waits for Wi-Fi, and only Accessibility input survives. The bridge reaches the phone at the session address on a direct link (`adbAddress`, `mac/phone-bridge.js:843-853`).

3. **App-level close that reconnect does not resume.** A 1006 close with the TCP connection still `ESTABLISHED` is a session-layer loss, exactly what the issue's item 2 describes. The fork reconnects the link but does not resume a pending transfer queue; that is upstream [#496](https://github.com/InukaAsith/TwinDesk/issues/496), still open, not #185.

## Does the fork already mitigate it?

Yes, for everything upstream changed after v3.0.0. All of these commits are ancestors of `962b448f` (checked with `git merge-base --is-ancestor`):

- **Network fallback (#345)**: when the network drops and the session carries on over Bluetooth, a Wi-Fi Direct link is made for it and released when the phone's LAN returns (`shared/netlink.js:24-29`, `:143-154`, `:114-121`; phone side `android/app/src/main/java/com/twindesk/android/Netlink.kt:183-212`; release note `CHANGELOG.md:277`; tests `shared/test/netlink-fallback.js`, `shared/test/netlink-regressions.js`).
- **ADB over TCP 5555 on a direct link**, where wireless debugging cannot run (`mac/phone-bridge.js:40-42`, `:397-400`).
- **Hosting fallback and retries**: host after a failed join, once per session, to avoid the Galaxy A05 kernel panic (`android/app/src/main/java/com/twindesk/android/Netlink.kt:99-108`, `:141-144`, `:373-385`).
- **2.4 GHz band choice** when the computer is 2.4 GHz only (`android/app/src/main/java/com/twindesk/android/Netlink.kt:88-92`).
- **Fork-specific**: the Bluetooth alt socket kept through a move (`docs/mesh.md:197-202`), the mesh link reconnect (`mac/mesh/link.js:425-446`), and the embedded TwinDesk Network, which avoids the LAN entirely (`network/README.md`).

## Residual gaps (not from #185)

- `Netlink.kt` registers no `WifiP2p` broadcast receiver; a silently dropped group is noticed only through the session socket, and the Netlink state can stay `hosting`/`joined` while `needs` is non-empty, so `ensure()` is not called again (`android/app/src/main/java/com/twindesk/android/Netlink.kt:298-309`, `:335-345`). This is a real but separate hardening item.
- Transfer-queue resume after an abnormal close is #496, open.
- Windows host items in #185 are out of scope: retired hosts (owner decision 2026-12-11, `UPSTREAMS.md:23`).

## Recommendation: SKIP

There is no upstream patch tied to #185 (closed without a linked commit), and the fork already carries every upstream Wi-Fi Direct mitigation through its current sync head. A port would duplicate inherited code. If the underlying drop is to be fixed, scope it from #496's session-resume gap or the missing P2P group-loss callback, not from #185.

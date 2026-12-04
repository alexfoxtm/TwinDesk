# TwinDesk upstream ports

## Adopted changes

December 1, 2026. Source is [InukaAsith/TwinDesk](https://github.com/InukaAsith/TwinDesk), compared
from `693a1ad5f9e1b3f08f6371c772c1a5aa6ab68b6a` through `6f8b7ff44c34bfe9f92c083671d115149a1b28e0`.
The fork starts at `f247299c51f3c5e774dcad76f5d06ac9d010d0dd`.

| Upstream commit and author | Fork disposition |
| --- | --- |
| [679abc80aa33ab61ae137158e962e2d668fef81e](https://github.com/InukaAsith/TwinDesk/commit/679abc80aa33ab61ae137158e962e2d668fef81e), [@InukaAsith](https://github.com/InukaAsith), Linux ARM [#384](https://github.com/InukaAsith/TwinDesk/pull/384) by [@Spifey](https://github.com/Spifey) | Ported host-native x64 and arm64 packaging, CI, and system ADB on arm64. Both package jobs use the same APK from the x64 job. |
| [53bc39b500f17e9f3e88f57411ebd2afaaa72771](https://github.com/InukaAsith/TwinDesk/commit/53bc39b500f17e9f3e88f57411ebd2afaaa72771), [@InukaAsith](https://github.com/InukaAsith) | Adapted the wide card, screen tiles and active styling for the fork's single assignment per device. Kept Wake, Stop, Default, add-size selection and the existing host controls. Mac retains its per-stream Extend hold and scoped viewer controls. Skipped notification changes and the upstream stream model. |
| [6f8b7ff44c34bfe9f92c083671d115149a1b28e0](https://github.com/InukaAsith/TwinDesk/commit/6f8b7ff44c34bfe9f92c083671d115149a1b28e0), [@InukaAsith](https://github.com/InukaAsith) | Adapted viewer Mirror and mode availability to the fork's device-scoped Windows and Linux X11 streams. Kept the Wayland capture picker. Added Windows slot resizing and the single-object Mac resize action under the fork's display retirement paths. Skipped extra stream channels. |

December 2, 2026. Fork base `f0d9d85b1141bb0aaf41290703e21596d4052488`.
Upstream main was [`a2307883e3567ae98ba0166a9906385d0c88a3c9`](https://github.com/InukaAsith/TwinDesk/commit/a2307883e3567ae98ba0166a9906385d0c88a3c9).

| Upstream commit and author | Fork disposition |
| --- | --- |
| [f58c8824c3456669e39047a1128b63763e3d6273](https://github.com/InukaAsith/TwinDesk/commit/f58c8824c3456669e39047a1128b63763e3d6273), [@InukaAsith](https://github.com/InukaAsith) | Adapted the **With {computer}** section for Mac Multi-device only. While a TV or web device is selected, the section exposes hidden computer pages for a directly connected computer. The fork waits for both acceptance of the selection request and a matching live selection before opening a page. |

The remaining Deck changes were ported separately on December 3. The release banner in `a2307883` was skipped.

December 2, 2026. Fork base `477112d7203b1e35b893833d480f1de70ee93b36`.
Upstream main was [`90abecc7bec3d9b56849e00a81d765d9dfb556d0`](https://github.com/InukaAsith/TwinDesk/commit/90abecc7bec3d9b56849e00a81d765d9dfb556d0).

| Upstream commit and author | Fork disposition |
| --- | --- |
| [f80e22df15d8768a0acacb333b8f1668cb0aa1d1](https://github.com/InukaAsith/TwinDesk/commit/f80e22df15d8768a0acacb333b8f1668cb0aa1d1), [@InukaAsith](https://github.com/InukaAsith) | Adapted General › Debug and Back in Multi-device on Mac, Windows and Linux. General shows the existing two-minute activity status. Moved Phone Files’ Saving and Shared folders behind the toolbar gear, including while file browsing is unavailable. Starting a new import returns to the browser. The upstream changelog hunk was omitted. |

December 2, 2026. Fork base `1100a9fbd3a306fad95dcdcca4351e87578323fd`.
Upstream main was [`90abecc7bec3d9b56849e00a81d765d9dfb556d0`](https://github.com/InukaAsith/TwinDesk/commit/90abecc7bec3d9b56849e00a81d765d9dfb556d0).

| Upstream commit and author | Fork disposition |
| --- | --- |
| [6a4b56184069812cc4faad8f20e07c0f46c52e19](https://github.com/InukaAsith/TwinDesk/commit/6a4b56184069812cc4faad8f20e07c0f46c52e19), [@InukaAsith](https://github.com/InukaAsith) | Adapted the localized “this computer” fallback for Share screen and other peer text in both desktop modes. The name pass retains Connection names and keeps device names literal in screen headings. |

December 2, 2026. Fork base `8aa18b5d4b70f46971a6723ac96290d41d1995eb`.
Upstream main was [`b0c41dab5b40b3bd3001ff83aae160d8162e0b8b`](https://github.com/InukaAsith/TwinDesk/commit/b0c41dab5b40b3bd3001ff83aae160d8162e0b8b).

| Upstream commit and author | Fork disposition |
| --- | --- |
| [6302a1797851929952d268d9cf70c56e03cc7a42](https://github.com/InukaAsith/TwinDesk/commit/6302a1797851929952d268d9cf70c56e03cc7a42), [@InukaAsith](https://github.com/InukaAsith) | Removed the `ACCESS_LOCAL_NETWORK` declaration from TwinDesk Phone and TV so both SDK 36 apps use Android 17's implicit LAN grant through `INTERNET`. Adapted the source regression to check both sides of that permission contract. The upstream changelog and release version changes were omitted. |

December 3, 2026. Fork base `713034aa0730fa62d5e0e09b141f3879f68158d8`.
Upstream main was [`b0c41dab5b40b3bd3001ff83aae160d8162e0b8b`](https://github.com/InukaAsith/TwinDesk/commit/b0c41dab5b40b3bd3001ff83aae160d8162e0b8b).

| Upstream commit and author | Fork disposition |
| --- | --- |
| [f30879048213c80f11f307bb042f7663fc52a386](https://github.com/InukaAsith/TwinDesk/commit/f30879048213c80f11f307bb042f7663fc52a386), [@Pengusto](https://github.com/Pengusto) | Ported the five Jump to a device card strings across all seven shared locales and the hint inset below the monitor map. |

December 3, 2026. Fork base `b694a73c1a46fee5bbf34fbdc33155f3d5566df0`.
Upstream main was [`b0c41dab5b40b3bd3001ff83aae160d8162e0b8b`](https://github.com/InukaAsith/TwinDesk/commit/b0c41dab5b40b3bd3001ff83aae160d8162e0b8b).

| Upstream commit and author | Fork disposition |
| --- | --- |
| [68282f8d70105691ab06e9e10107917ce8f84f61](https://github.com/InukaAsith/TwinDesk/commit/68282f8d70105691ab06e9e10107917ce8f84f61), [@Pengusto](https://github.com/Pengusto), [#398](https://github.com/InukaAsith/TwinDesk/pull/398) | Adapted the Mac Multi-device Mouse guard to the classic-script `CursorPortalsUI` binding. Mac Direct already calls that binding and is unchanged. |
| [b0c41dab5b40b3bd3001ff83aae160d8162e0b8b](https://github.com/InukaAsith/TwinDesk/commit/b0c41dab5b40b3bd3001ff83aae160d8162e0b8b), [@InukaAsith](https://github.com/InukaAsith), [#398](https://github.com/InukaAsith/TwinDesk/pull/398), [#399](https://github.com/InukaAsith/TwinDesk/pull/399) | Adapted the same guard on Windows and Linux, Direct and Multi-device, and appended the card on those four flat Mouse pages. The module still has to be loaded. The card's own switch, permission and support state are unchanged. The upstream changelog hunk was omitted. |

December 3, 2026. Fork base `991811c98789fef1b7a2f752a5f878f87c790639`.
Upstream main was [`b0c41dab5b40b3bd3001ff83aae160d8162e0b8b`](https://github.com/InukaAsith/TwinDesk/commit/b0c41dab5b40b3bd3001ff83aae160d8162e0b8b).

| Upstream commit and author | Fork disposition |
| --- | --- |
| [a97ef05c9b1dfd705a796be90b0585496ffeb55e](https://github.com/InukaAsith/TwinDesk/commit/a97ef05c9b1dfd705a796be90b0585496ffeb55e), [Alex Hughes](https://github.com/hughesyadaddy), [#392](https://github.com/InukaAsith/TwinDesk/pull/392), [#393](https://github.com/InukaAsith/TwinDesk/pull/393) | Adapted the Windows helper to coalesce the active lane's pending moves once per UI drain. A matching fence drains before input, and a peer or route change or Stop retires pending motion. Kept the existing immediate lane event delivery and Node ordering. |
| [02235701fe8cd1fa485ffa334b8f798067e2c8ff](https://github.com/InukaAsith/TwinDesk/commit/02235701fe8cd1fa485ffa334b8f798067e2c8ff), [Alex Hughes](https://github.com/hughesyadaddy), [#396](https://github.com/InukaAsith/TwinDesk/pull/396) | Adapted modifier synthesis for captured Mac desktop shortcuts. The session tap accepts each helper-marked HID event once during the capture that deferred it. Stop retires deferred input and releases synthesized modifiers. |
| [58a5e8576a884bb0d7609068b9e92377856b18e0](https://github.com/InukaAsith/TwinDesk/commit/58a5e8576a884bb0d7609068b9e92377856b18e0), [@InukaAsith](https://github.com/InukaAsith), [#397](https://github.com/InukaAsith/TwinDesk/pull/397) | Ported the regression expectations that ordinary held keys remain with the existing capture Stop and peer release paths. |
| [4a4b1c2eb549b9439a0326043f5a5242eb7a3eb5](https://github.com/InukaAsith/TwinDesk/commit/4a4b1c2eb549b9439a0326043f5a5242eb7a3eb5), [@InukaAsith](https://github.com/InukaAsith), [#394](https://github.com/InukaAsith/TwinDesk/pull/394), [#395](https://github.com/InukaAsith/TwinDesk/pull/395) | Adapted the Mac, Windows and Linux Multi-device OBS setup to the current control window and kept the Deck mixer query. Page and space tiles keep their type when their destination is unset or removed. Windows uses WMI for the internal panel when the LCD driver is unavailable, preserving external DDC/CI. Omitted the upstream changelog. |
| [90abecc7bec3d9b56849e00a81d765d9dfb556d0](https://github.com/InukaAsith/TwinDesk/commit/90abecc7bec3d9b56849e00a81d765d9dfb556d0), [@InukaAsith](https://github.com/InukaAsith) | Skipped upstream 3.3.0 README download links and badges. |
| [3a4749196dcbce96ba5e8f14bf94b61138599db9](https://github.com/InukaAsith/TwinDesk/commit/3a4749196dcbce96ba5e8f14bf94b61138599db9), [@InukaAsith](https://github.com/InukaAsith) | Skipped upstream banner cache-busting rename. |
| [11a07106e8cba917503f7e761ea7a97e1da726b4](https://github.com/InukaAsith/TwinDesk/commit/11a07106e8cba917503f7e761ea7a97e1da726b4), [@InukaAsith](https://github.com/InukaAsith) | Skipped upstream 3.3.0 release banner. |
| [eaceac4381481964e3babfb17fa1e9f57d9a05e4](https://github.com/InukaAsith/TwinDesk/commit/eaceac4381481964e3babfb17fa1e9f57d9a05e4), [@InukaAsith](https://github.com/InukaAsith) | Skipped upstream “New in 3.3” README copy and image references. |
| [d58caa7108a6015ded813d6de526c6b635cae4c2](https://github.com/InukaAsith/TwinDesk/commit/d58caa7108a6015ded813d6de526c6b635cae4c2), [@InukaAsith](https://github.com/InukaAsith) | Skipped upstream 3.3.0 Share screen, File Shelf and Mesh manager release images. |
| [0835fd376919bff7197a7a9a55ed17da37bae0f1](https://github.com/InukaAsith/TwinDesk/commit/0835fd376919bff7197a7a9a55ed17da37bae0f1), [@InukaAsith](https://github.com/InukaAsith) | Skipped upstream release-first Android APK sourcing. The fork's Linux packaging uses the shared APK from its x64 build job. |


December 3, 2026. Fork base `047c86b812e49ca427cf5020a13f0d1658ee0f72`.

| Upstream commit and author | Fork disposition |
| --- | --- |
| [f58c8824c3456669e39047a1128b63763e3d6273](https://github.com/InukaAsith/TwinDesk/commit/f58c8824c3456669e39047a1128b63763e3d6273), [@InukaAsith](https://github.com/InukaAsith) | Ported the Deck widgets, dashboard appearance, mobile page shortcuts and Android Settings sections. Android keeps its fold layout and safe insets, and iOS keeps its hinge behavior. Windows and Linux Multi-device now wait for the accepted and matching live selection before opening a computer shortcut, as Mac already did. Build tokens require Electron's OS-backed encryption. Widget responses stay with the requesting control window or Deck connection. Omitted README and changelog changes. |

# TwinDesk upstream ports

## Rules

This fork has two upstreams. Both are GPL-3.0.

| Remote | Repository | What it is |
| --- | --- | --- |
| `upstream` | [InukaAsith/TwinDesk](https://github.com/InukaAsith/TwinDesk) | The original TwinDesk. The fork started from it. |
| `duodesk` | [0xCodez/DuoDesk](https://github.com/0xCodez/DuoDesk) | The Aurora redesign of TwinDesk. |

Add the second remote with `git remote add duodesk https://github.com/0xCodez/DuoDesk.git`. Both remotes are read-only for us: fetch from them, never push to them.

1. **Take the better of the two.** For each area (a feature, a screen, a fix), compare TwinDesk, DuoDesk and what the fork has, and bring in the one that works best for the owner's devices. When both changed the same thing, don't merge both: pick one and say why in the table below. When neither is better than the fork, skip it and record that.
2. **Port into the fork; don't merge branches.** Bring a change in as a port or an adaptation on a fork branch. Don't `git merge` an upstream branch into `main`, because both upstreams rewrite files the fork has changed.
3. **Fork features win.** A port must keep every fork feature: the fork's app identities and the `alexfoxtm-twindesk://` scheme, fork-scoped SSH entries, the embedded network, Apple device support, and the owner's Mac, iPhone, iPad and Galaxy fixes. Losing one is a High finding. If an upstream change can't fit without losing one, adapt it or skip it.
4. **Skip what isn't ours.** Leave out upstream changelog hunks, release banners, build-number and version-code bumps, update channels, and signing or store settings. The fork keeps its own build number in `ios/ForkBuild.xcconfig`. A marketing version or release notes are taken only when a row below records it after a runtime parity check.
5. **Record every decision here.** One table row per upstream commit or release: the commit link, its author, and what the fork did (ported, adapted, or skipped, with the reason). Give the fork base and the upstream head you compared against. Keep the original authors' credit in the row and the licence headers in the files.
6. **Check before porting.** Fetch both remotes and compare from the last head recorded below, so nothing is ported twice or missed.
7. **Review and test like any other change.** A port gets one review, and its affected tests run before it reaches `main`. Anything that changes what the owner sees goes on the test list.
8. **Nothing goes back without the owner's word.** Don't open a pull request or an issue on either upstream, and don't push there, unless the owner asks for that exact change.

9. **Skip Windows and Linux host changes (owner decision, 2026-12-11).** The fork ships macOS, iPhone, iPad, Android phones and foldables, Android TV, and TwinDesk Web served by the Mac. Skip Windows/Linux-only commits and hunks, including the host and native helper trees, installer and release workflows, Nix, Full KVM, the AirPlay receiver, and the shared host-only modules removed with them. Record the decision as “skipped: Windows/Linux”. Never re-add those targets. Port the surviving platform hunks and shared code as usual. Keep `win` and `linux` as peer OS values and preserve existing pairings and capability negotiation.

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
| [4a4b1c2eb549b9439a0326043f5a5242eb7a3eb5](https://github.com/InukaAsith/TwinDesk/commit/4a4b1c2eb549b9439a0326043f5a5242eb7a3eb5), [@InukaAsith](https://github.com/InukaAsith), [#394](https://github.com/InukaAsith/TwinDesk/pull/394), [#395](https://github.com/InukaAsith/TwinDesk/pull/395) | Adapted the Mac, Windows and Linux Multi-device OBS setup to the current control window and kept the Deck mixer query. Page and space tiles keep their type when their destination is unset or removed. Windows uses WMI for the internal panel when the LCD driver is unavailable, preserving external DDC/CI. The #394 and #395 changelog lines are in the fork changelog. The Cursor portals line from the same upstream hunk stays out. |
| [90abecc7bec3d9b56849e00a81d765d9dfb556d0](https://github.com/InukaAsith/TwinDesk/commit/90abecc7bec3d9b56849e00a81d765d9dfb556d0), [@InukaAsith](https://github.com/InukaAsith) | Skipped upstream 3.3.0 README download links and badges. |
| [3a4749196dcbce96ba5e8f14bf94b61138599db9](https://github.com/InukaAsith/TwinDesk/commit/3a4749196dcbce96ba5e8f14bf94b61138599db9), [@InukaAsith](https://github.com/InukaAsith) | Skipped upstream banner cache-busting rename. |
| [11a07106e8cba917503f7e761ea7a97e1da726b4](https://github.com/InukaAsith/TwinDesk/commit/11a07106e8cba917503f7e761ea7a97e1da726b4), [@InukaAsith](https://github.com/InukaAsith) | Skipped upstream 3.3.0 release banner. |
| [eaceac4381481964e3babfb17fa1e9f57d9a05e4](https://github.com/InukaAsith/TwinDesk/commit/eaceac4381481964e3babfb17fa1e9f57d9a05e4), [@InukaAsith](https://github.com/InukaAsith) | Skipped upstream “New in 3.3” README copy and image references. |
| [d58caa7108a6015ded813d6de526c6b635cae4c2](https://github.com/InukaAsith/TwinDesk/commit/d58caa7108a6015ded813d6de526c6b635cae4c2), [@InukaAsith](https://github.com/InukaAsith) | Skipped upstream 3.3.0 Share screen, File Shelf and Mesh manager release images. |
| [0835fd376919bff7197a7a9a55ed17da37bae0f1](https://github.com/InukaAsith/TwinDesk/commit/0835fd376919bff7197a7a9a55ed17da37bae0f1), [@InukaAsith](https://github.com/InukaAsith) | Skipped upstream release-first Android APK sourcing. The fork's Linux packaging uses the shared APK from its x64 build job. |

December 4, 2026. Fork base `047c86b812e49ca427cf5020a13f0d1658ee0f72`.
Upstream main was [`5eb6b39581558e6728f53d890a212e2f11aa934c`](https://github.com/InukaAsith/TwinDesk/commit/5eb6b39581558e6728f53d890a212e2f11aa934c).

| Upstream commit and author | Fork disposition |
| --- | --- |
| [28fab90265f90bbb0d653028292f9907285db0bf](https://github.com/InukaAsith/TwinDesk/commit/28fab90265f90bbb0d653028292f9907285db0bf), [Alex Lopes](https://github.com/alexlsilva7), [#390](https://github.com/InukaAsith/TwinDesk/pull/390); [4a7045f4a0a8a2ea65fc71f0dce3da8e80d6a3dd](https://github.com/InukaAsith/TwinDesk/commit/4a7045f4a0a8a2ea65fc71f0dce3da8e80d6a3dd), [@InukaAsith](https://github.com/InukaAsith); [5eb6b39581558e6728f53d890a212e2f11aa934c](https://github.com/InukaAsith/TwinDesk/commit/5eb6b39581558e6728f53d890a212e2f11aa934c), [@InukaAsith](https://github.com/InukaAsith) | Adapted Android touchpad zoom onto the existing Mac gesture predicate. `touchpadZoom` is sent only when the computer is not a Mac, so Mac scale, pinch, and hold-to-right-click stay. A non-Mac touchpad pinches, pans, and drags while zoomed without asking for a detail tier. Regenerated the fork search index. |
| [64da0eb548baf6e589ae3ab8e2b8630cd7f041ef](https://github.com/InukaAsith/TwinDesk/commit/64da0eb548baf6e589ae3ab8e2b8630cd7f041ef), [@Pengusto](https://github.com/Pengusto), [#401](https://github.com/InukaAsith/TwinDesk/pull/401); [f914ec9fc2c9b45ae2d76e053a2a5b6ad7180f29](https://github.com/InukaAsith/TwinDesk/commit/f914ec9fc2c9b45ae2d76e053a2a5b6ad7180f29), [@Pengusto](https://github.com/Pengusto); [85e32ca120bda8239d1d0bc3d34df17ab72ea12b](https://github.com/InukaAsith/TwinDesk/commit/85e32ca120bda8239d1d0bc3d34df17ab72ea12b), [@InukaAsith](https://github.com/InukaAsith), [#408](https://github.com/InukaAsith/TwinDesk/pull/408) | Ported return through any portal, including after an ordinary edge, and the keys for going there, coming back, or both. Kept the synthetic modifier and capture Stop paths. |
| [78b5585c75a5ffe9cfca2acd5a03cefe248fc258](https://github.com/InukaAsith/TwinDesk/commit/78b5585c75a5ffe9cfca2acd5a03cefe248fc258), [@InukaAsith](https://github.com/InukaAsith), [#413](https://github.com/InukaAsith/TwinDesk/pull/413) | Already equivalent. The Photos viewer is a direct child of the page, beside the grid, so it is not trapped in an animated card. No code change. |
| [d419ad226c8c05bf5d64fe6ea734e3bc322ec093](https://github.com/InukaAsith/TwinDesk/commit/d419ad226c8c05bf5d64fe6ea734e3bc322ec093), [@InukaAsith](https://github.com/InukaAsith), [#411](https://github.com/InukaAsith/TwinDesk/pull/411) | Ported the Android 17 EPERM warning and Open permissions path. While the network is reachable, Nearby devices still uses the existing grant action. |
| [b6e2ba03fd23c584644f093c1a0896ee56028029](https://github.com/InukaAsith/TwinDesk/commit/b6e2ba03fd23c584644f093c1a0896ee56028029), [@InukaAsith](https://github.com/InukaAsith); [4c7b776be23fa0b1f7e2f5de58bccc7e9f04fa1b](https://github.com/InukaAsith/TwinDesk/commit/4c7b776be23fa0b1f7e2f5de58bccc7e9f04fa1b), [@InukaAsith](https://github.com/InukaAsith); [e5a8a39cf9346b565e631f7e22fbafac8de27752](https://github.com/InukaAsith/TwinDesk/commit/e5a8a39cf9346b565e631f7e22fbafac8de27752), [@InukaAsith](https://github.com/InukaAsith); [098bb62eb56c76b3929524acd88e3cae38c190cd](https://github.com/InukaAsith/TwinDesk/commit/098bb62eb56c76b3929524acd88e3cae38c190cd), [@InukaAsith](https://github.com/InukaAsith) | Ported the Windows–iPhone Bluetooth link: advertising state, retry limit, and the phone advertising when Windows cannot. Kept current pairing, BLE LAN, and the tailnet route preference on the new serve path. |
| [91daf3adf1d335365db7c046a5ac45b70461ab32](https://github.com/InukaAsith/TwinDesk/commit/91daf3adf1d335365db7c046a5ac45b70461ab32), [@InukaAsith](https://github.com/InukaAsith) | Adopted the 3.3.2 marketing version after checking runtime parity. Retained the fork’s build counters and changelog. |
| [306dd41ce9e46fd6f629820bf306f7a08e7a6bb9](https://github.com/InukaAsith/TwinDesk/commit/306dd41ce9e46fd6f629820bf306f7a08e7a6bb9), [@InukaAsith](https://github.com/InukaAsith), [#410](https://github.com/InukaAsith/TwinDesk/pull/410) | Ported the typed desktop selection, with the late-bound call kept as a fallback. |
| [306dd41ce9e46fd6f629820bf306f7a08e7a6bb9](https://github.com/InukaAsith/TwinDesk/commit/306dd41ce9e46fd6f629820bf306f7a08e7a6bb9), [@InukaAsith](https://github.com/InukaAsith), [#414](https://github.com/InukaAsith/TwinDesk/pull/414) | Photos copy and TwinDesk Web pictures use the existing `writeClipImage`. |
| [306dd41ce9e46fd6f629820bf306f7a08e7a6bb9](https://github.com/InukaAsith/TwinDesk/commit/306dd41ce9e46fd6f629820bf306f7a08e7a6bb9), [@InukaAsith](https://github.com/InukaAsith), [#415](https://github.com/InukaAsith/TwinDesk/pull/415) | Automatic folder mount stays quiet. Explicit Open still reveals it. Embedded ownership checks are unchanged. |


December 3, 2026. Fork base `047c86b812e49ca427cf5020a13f0d1658ee0f72`. Upstream head not recorded at the time; accepted exception, since the last head recorded before it is `b0c41dab` and the next is `5eb6b395`.

| Upstream commit and author | Fork disposition |
| --- | --- |
| [f58c8824c3456669e39047a1128b63763e3d6273](https://github.com/InukaAsith/TwinDesk/commit/f58c8824c3456669e39047a1128b63763e3d6273), [@InukaAsith](https://github.com/InukaAsith) | Ported the Deck widgets, dashboard appearance, mobile page shortcuts and Android Settings sections. Android keeps its fold layout and safe insets, and iOS keeps its hinge behavior. Windows and Linux Multi-device now wait for the accepted and matching live selection before opening a computer shortcut, as Mac already did. Build tokens require Electron's OS-backed encryption. Widget responses stay with the requesting control window or Deck connection. Omitted README and changelog changes. |


### DuoDesk v2.5.0

Fork base `9c0eb4837a69a8e0da40eaa658987e4257d440b7` (the parent of the DuoDesk 2.5.0 port `57b07f50`); the release tag is the upstream reference.

[00850e781](https://github.com/0xCodez/DuoDesk/releases/tag/v2.5.0), by
[@0xCodez](https://github.com/0xCodez). Adapted the Aurora Mac installer background,
local feedback draft, and direct download for the update asset already selected by
TwinDesk. About links to TwinDesk's sponsorship information. The fork's GitHub
issues are disabled and its current release has no downloads, so drafts are
copied explicitly and downloads use the configured feed or its release page.
Multi-device camera and viewer status are already wired on all three desktops.
The fork retains its product and driver names, SSH alias, and release feed.

December 4, 2026. Fork base `047c86b812e49ca427cf5020a13f0d1658ee0f72`.
Upstream main was [`366c5ae12c1f9bdb97a5222501fb120a95c4c86d`](https://github.com/InukaAsith/TwinDesk/commit/366c5ae12c1f9bdb97a5222501fb120a95c4c86d). The [`v3.3.3` tag](https://github.com/InukaAsith/TwinDesk/tree/v3.3.3) points to `86baa29abbf42d157f7dde39a5f2643a1c3e7bae`.
The 3.3.2 rows above were rechecked against this range. A portal release or disconnect cancels pending placement. Stop retires a paused iOS Bluetooth service and a pending Windows Start before either advertises.
For keyed return portals, a capable Multi-device receiver asks the current driving Mac yes/no per portal chord whether its physical key chord is held on the driver’s keyboard (still honoring the receiver’s own keyboard, keeping prior behavior with older peers, and falling back locally on timeout), without forwarding keystrokes when keyboard sharing is off.

| Upstream commit and author | Fork disposition |
| --- | --- |
| [86baa29abbf42d157f7dde39a5f2643a1c3e7bae](https://github.com/InukaAsith/TwinDesk/commit/86baa29abbf42d157f7dde39a5f2643a1c3e7bae), [@InukaAsith](https://github.com/InukaAsith) | Skipped. Mac, Windows and Linux packages keep bundling the fork-signed full APK (`io.github.alexfoxtm.twindesk.android`). The upstream installer would download a differently signed upstream APK. |
| [366c5ae12c1f9bdb97a5222501fb120a95c4c86d](https://github.com/InukaAsith/TwinDesk/commit/366c5ae12c1f9bdb97a5222501fb120a95c4c86d), [@InukaAsith](https://github.com/InukaAsith) | Skipped upstream 3.3.3 README download links and AltStore source. |

As of December 4, upstream pull requests #423 and #424 were still open and were not taken. Both are merged in upstream/main now (`76473199`, `5317df76`) and were adapted on December 7; see their rows below.

The [upstream 3.3.3 version change](https://github.com/InukaAsith/TwinDesk/commit/f7481c94) remains on a separate candidate. This reconciliation retains the installed 3.3.2 marketing version and build 115.

December 7, 2026. Fork base `23bff528a25909976b558e7b4c7ce4d53fdff2e0`.
Upstream main was [`ab4473a5e51ee0c843a9b685e0854ff28e488329`](https://github.com/InukaAsith/TwinDesk/commit/ab4473a5e51ee0c843a9b685e0854ff28e488329), compared from `366c5ae12c1f9bdb97a5222501fb120a95c4c86d` (20 commits, 14 on the first-parent line). Each kept commit was cherry-picked in first-parent order, and merges with `-m 1`.

| Upstream commit and author | Fork disposition |
| --- | --- |
| [67dbbb57bb8ec94d3d6b5975c28c43f7ea88cc26](https://github.com/InukaAsith/TwinDesk/commit/67dbbb57bb8ec94d3d6b5975c28c43f7ea88cc26), [@InukaAsith](https://github.com/InukaAsith), [#445](https://github.com/InukaAsith/TwinDesk/issues/445) | Ported. Windows Direct and Multi-device read Start at login once, again after it is set, and when the main window opens, so no registry handle leaks per state build. |
| [f212266dbf4b20b1b7a296786a070eaeece0d981](https://github.com/InukaAsith/TwinDesk/commit/f212266dbf4b20b1b7a296786a070eaeece0d981), [@InukaAsith](https://github.com/InukaAsith) | Ported. Windows and Linux Notifications › Recent (`windows/ui-notifs.js`, `linux/ui-notifs.js`) is a newest-first list with a day heading, app icon or letter, device, time, `×n` for a repeat that day, and Copy and Open on hover. The fork's `shared/ui-feed.js` was unchanged from upstream. Mac Notifications, Messages and its chat apps, notification actions and Reply do not use this feed and are unchanged. Clipboard keeps Drop's bubbles. |
| [04f2a82db818138eb1a6754c79114f29c196cee0](https://github.com/InukaAsith/TwinDesk/commit/04f2a82db818138eb1a6754c79114f29c196cee0), [@InukaAsith](https://github.com/InukaAsith) | Adapted. Windows Mouse › Shake strength (Gentle, Normal, Firm) goes to the helper in `kvmConfig`. The row is in the fork's existing Feel card on Direct and Multi-device; the upstream grouped-sections layout of the Mouse page was not taken. Translations, including `{count} times` for the notification list. |
| [0972c7928bfa4dfd9fb70c9847fce9cf1bd645d6](https://github.com/InukaAsith/TwinDesk/commit/0972c7928bfa4dfd9fb70c9847fce9cf1bd645d6), [@InukaAsith](https://github.com/InukaAsith), [#432](https://github.com/InukaAsith/TwinDesk/issues/432) | Ported. Linux Input access › Fix copies the helpers out of the AppImage before root installs them, and installs them before writing the uinput rules. |
| [70dc4eceb28030a05b2d638825922b8e64ecafb2](https://github.com/InukaAsith/TwinDesk/commit/70dc4eceb28030a05b2d638825922b8e64ecafb2), [@InukaAsith](https://github.com/InukaAsith), [#429](https://github.com/InukaAsith/TwinDesk/issues/429) | Adapted. A Mac quit or restart that has not finished exits after 15 s, and a PC app window no longer holds the quit. On Mac Direct the timer is its own `before-quit` listener ahead of the fork's Focus release drain, which holds a quit for at most 6 s, so Silence together still turns off its Focus first. The iPad drain is unchanged. |
| [c02de0d43a2de00cdebe84af074fa9598b2b79ee](https://github.com/InukaAsith/TwinDesk/commit/c02de0d43a2de00cdebe84af074fa9598b2b79ee), [@InukaAsith](https://github.com/InukaAsith), [#439](https://github.com/InukaAsith/TwinDesk/issues/439) | Ported as `3af8faa8` (GPL-3.0, upstream author Inuka Asith). After the 30 s grace window, discovery redials that computer at most every 30 s, and Prioritize performance holds a partial wake lock and a Wi-Fi lock while the session is on the network. The fork keeps its persistent return intent, USB cable only path, embedded network and `timers` scheduler. Galaxy doze check still unrun: with the screen off and Prioritize performance on, confirm the pings continue and a dropped session returns within about 30 s. |
| [0c888131abeaab8d0c61ef62b780aaf6c7969c1a](https://github.com/InukaAsith/TwinDesk/commit/0c888131abeaab8d0c61ef62b780aaf6c7969c1a), [@InukaAsith](https://github.com/InukaAsith) | Ported. Mac Share screen viewer sends the Mac's modifiers with each key-down, and Windows lets go of a modifier whose key-up was lost. Caps Lock goes over as a whole tap. |
| [3ca795811a41807d9e016860877d01d0234a9cf2](https://github.com/InukaAsith/TwinDesk/commit/3ca795811a41807d9e016860877d01d0234a9cf2), [@InukaAsith](https://github.com/InukaAsith), [#443](https://github.com/InukaAsith/TwinDesk/pull/443) | Ported with `-m 1`. The Windows helper's BLE advertising backoff escalates and gives up after five aborts without a sustained start. |
| [dc952a0f8d46ded3e9f66859c93e3e2b5674e66e](https://github.com/InukaAsith/TwinDesk/commit/dc952a0f8d46ded3e9f66859c93e3e2b5674e66e), [@ChrisMorris26](https://github.com/ChrisMorris26), [#443](https://github.com/InukaAsith/TwinDesk/pull/443) | Included by its merge `3ca79581`. |
| [d9c0f9daed115404d85cde8ed48dbdbae4fc4fe1](https://github.com/InukaAsith/TwinDesk/commit/d9c0f9daed115404d85cde8ed48dbdbae4fc4fe1), [@InukaAsith](https://github.com/InukaAsith), [#442](https://github.com/InukaAsith/TwinDesk/pull/442), [#441](https://github.com/InukaAsith/TwinDesk/issues/441) | Ported with `-m 1`. On Windows an Android SDK's adb older than 37.0.0 no longer shadows the bundled adb. `ADB` still wins. |
| [0de99746407965f095682fccfc934ef2ceb69612](https://github.com/InukaAsith/TwinDesk/commit/0de99746407965f095682fccfc934ef2ceb69612), [@ChrisMorris26](https://github.com/ChrisMorris26), [#442](https://github.com/InukaAsith/TwinDesk/pull/442) | Included by its merge `d9c0f9da`. |
| [764731998ed0c20edc59a5ca3ce3f8692c882953](https://github.com/InukaAsith/TwinDesk/commit/764731998ed0c20edc59a5ca3ce3f8692c882953), [@InukaAsith](https://github.com/InukaAsith), [#423](https://github.com/InukaAsith/TwinDesk/pull/423), [#421](https://github.com/InukaAsith/TwinDesk/issues/421) | Adapted with `-m 1`. Linux Wayland Share screen streams at physical pixels. The fork's assigned-Mirror source check and Wayland capture picker are kept. Not skipped for the December 4 reason: #423 is merged now and does not touch the APK or the release feed. |
| [645a190d0eecd60d195b4c1a2d7b11b9d96d19dd](https://github.com/InukaAsith/TwinDesk/commit/645a190d0eecd60d195b4c1a2d7b11b9d96d19dd), [@skylightlim](https://github.com/skylightlim), [#423](https://github.com/InukaAsith/TwinDesk/pull/423) | Included by its merge `76473199`. |
| [7a7a22c2c840a220eb4d0cee4562b2f9d153b066](https://github.com/InukaAsith/TwinDesk/commit/7a7a22c2c840a220eb4d0cee4562b2f9d153b066), [@InukaAsith](https://github.com/InukaAsith), [#435](https://github.com/InukaAsith/TwinDesk/pull/435) | Ported with `-m 1`. Num Lock follows the input as Caps Lock does, on Windows, Linux and Full KVM. A Mac hands over Num Lock on and ignores one it gets. The upstream README line was skipped; the fork keeps its own README. |
| [93758a666575cebf8a2ed9343cdd7d6e74711300](https://github.com/InukaAsith/TwinDesk/commit/93758a666575cebf8a2ed9343cdd7d6e74711300), [@icariantk](https://github.com/icariantk), [#435](https://github.com/InukaAsith/TwinDesk/pull/435) | Included by its merge `7a7a22c2`. |
| [d155c8debf4b8bf1195c5109417e22304181767f](https://github.com/InukaAsith/TwinDesk/commit/d155c8debf4b8bf1195c5109417e22304181767f), [@icariantk](https://github.com/icariantk), [#435](https://github.com/InukaAsith/TwinDesk/pull/435) | Included by its merge `7a7a22c2`. |
| [f39cb72e76c632f5bb1d8e97c99d6e3fe2aa909a](https://github.com/InukaAsith/TwinDesk/commit/f39cb72e76c632f5bb1d8e97c99d6e3fe2aa909a), [@InukaAsith](https://github.com/InukaAsith) | Ported. The `fullkvm-caps` test listens on a named pipe on Windows. |
| [5317df7630ea093562092174482a99398c1c8842](https://github.com/InukaAsith/TwinDesk/commit/5317df7630ea093562092174482a99398c1c8842), [@InukaAsith](https://github.com/InukaAsith), [#424](https://github.com/InukaAsith/TwinDesk/pull/424) | Adapted with `-m 1`. Added the new Brazilian Portuguese entries after the fork's own and kept the fork's text for four keys both had. No existing fork translation changed. The i18n test allows extra pt-BR keys. Not skipped for the December 4 reason: #424 is merged now. |
| [c1d60dc315d6fd8ab72447c57e111b6039df7a63](https://github.com/InukaAsith/TwinDesk/commit/c1d60dc315d6fd8ab72447c57e111b6039df7a63), [Alex Lopes](https://github.com/alexlsilva7), [#424](https://github.com/InukaAsith/TwinDesk/pull/424) | Included by its merge `5317df76`. |
| [ab4473a5e51ee0c843a9b685e0854ff28e488329](https://github.com/InukaAsith/TwinDesk/commit/ab4473a5e51ee0c843a9b685e0854ff28e488329), [@InukaAsith](https://github.com/InukaAsith), [#437](https://github.com/InukaAsith/TwinDesk/issues/437) | Ported. Windows Phone › App size opens an Android app window at Default, 85%, 75% or 66% density, Direct and Multi-device. |

The 3.3.2 marketing version and build 121 in `ios/ForkBuild.xcconfig` are unchanged. The [upstream 3.3.3 version change](https://github.com/InukaAsith/TwinDesk/commit/f7481c94) was not applied. Product names, driver names, the Android application id `io.github.alexfoxtm.twindesk.android`, signing and the release feed are unchanged.

December 8, 2026. Fork base `463753c9e00950a0ebbdc79359a5c060209891e6` (the December 7 sync record).
Upstream main was [`8172b691ca146d74470999b755f5e1996e2c4e5f`](https://github.com/InukaAsith/TwinDesk/commit/8172b691ca146d74470999b755f5e1996e2c4e5f), compared from [`ab4473a5e51ee0c843a9b685e0854ff28e488329`](https://github.com/InukaAsith/TwinDesk/commit/ab4473a5e51ee0c843a9b685e0854ff28e488329) (27 non-merge commits; the eight merges in the range only combine them).
`git cherry 1a8f6f18 8172b691 ab4473a5` reports 10 patch-equivalent commits and 17 without a patch-id match. For the latter group, the ledger checks distinctive content in the fork tree at `1a8f6f18`.

| Upstream commit and author | Fork disposition |
| --- | --- |
| [9ef7e79c84d5ed8c880f7174392298ca1c06c8f3](https://github.com/InukaAsith/TwinDesk/commit/9ef7e79c84d5ed8c880f7174392298ca1c06c8f3), 181aff, [#440](https://github.com/InukaAsith/TwinDesk/pull/440) | Ported. Hebrew (`he`) catalogs and RTL in every app: `shared/lang/he.js`, `web/lang/he.js`, Android `i18n/he.json`, iOS `he.lproj` and `Lang/he.json`, `dir = 'rtl'` in the web pages, and `isRtl` on Android and iOS. |
| [515e4def286eeb101aca33c0f077677d2307da64](https://github.com/InukaAsith/TwinDesk/commit/515e4def286eeb101aca33c0f077677d2307da64), Ricardo Ortega Magaña, [#450](https://github.com/InukaAsith/TwinDesk/pull/450) | Ported. Patch-id equivalent to fork `063eeb64` (`git cherry` `-`). |
| [604d823a67655d8fedac32e701acb9e6c87a01c6](https://github.com/InukaAsith/TwinDesk/commit/604d823a67655d8fedac32e701acb9e6c87a01c6), Ricardo Ortega Magaña, [#450](https://github.com/InukaAsith/TwinDesk/pull/450) | Ported. `ws` is `^8.23.0` in the Mac, Linux and Windows `package.json`. |
| [9f9bddcebefe0499b8338e5e9e5dd72635170ff3](https://github.com/InukaAsith/TwinDesk/commit/9f9bddcebefe0499b8338e5e9e5dd72635170ff3), Ricardo Ortega Magaña, [#450](https://github.com/InukaAsith/TwinDesk/pull/450) | Ported. Patch-id equivalent to fork `e45cf0b0` (`git cherry` `-`). |
| [c88826587f8cebd6adc24e67ef36dd4dd29d1783](https://github.com/InukaAsith/TwinDesk/commit/c88826587f8cebd6adc24e67ef36dd4dd29d1783), Ricardo Ortega Magaña, [#450](https://github.com/InukaAsith/TwinDesk/pull/450) | Ported. Patch-id equivalent to fork `6fc3679c` (`git cherry` `-`). |
| [1fdcd8dd2cf58a146cb308ba5bf06ed7ddecce5d](https://github.com/InukaAsith/TwinDesk/commit/1fdcd8dd2cf58a146cb308ba5bf06ed7ddecce5d), Ricardo Ortega Magaña, [#450](https://github.com/InukaAsith/TwinDesk/pull/450) | Ported. `LOCK_MAX_MS`, `newQk` and `_ownHost` are in `shared/web/webhub.js`. |
| [439a9721ca1b42b6866bd23345259d2ad9c185d9](https://github.com/InukaAsith/TwinDesk/commit/439a9721ca1b42b6866bd23345259d2ad9c185d9), Ricardo Ortega Magaña, [#450](https://github.com/InukaAsith/TwinDesk/pull/450) | Ported. `safeName` and `RUNS` are in `shared/drop.js` and `shared/drop-host.js`. |
| [c12464d9ab88361c40a0346f28e66c0b0b4b1985](https://github.com/InukaAsith/TwinDesk/commit/c12464d9ab88361c40a0346f28e66c0b0b4b1985), Ricardo Ortega Magaña, [#450](https://github.com/InukaAsith/TwinDesk/pull/450) | Ported. Patch-id equivalent to fork `b8ab7e2f` (`git cherry` `-`). |
| [4003b0d993be9aa4b21914ad9f4f1791e4884988](https://github.com/InukaAsith/TwinDesk/commit/4003b0d993be9aa4b21914ad9f4f1791e4884988), Ricardo Ortega Magaña, [#452](https://github.com/InukaAsith/TwinDesk/pull/452) | Ported. Patch-id equivalent to fork `ab644dd8` (`git cherry` `-`). |
| [d04227f0f52728feb3ee90286a6bed1abde70081](https://github.com/InukaAsith/TwinDesk/commit/d04227f0f52728feb3ee90286a6bed1abde70081), Ricardo Ortega Magaña, [#452](https://github.com/InukaAsith/TwinDesk/pull/452) | Ported. `availableFormats` and `kept` are in `shared/clipimage.js`; `START_LIMIT` is in `shared/watchdog.js`. |
| [a7a91dd32e354f46db28ead9070683a5a113f484](https://github.com/InukaAsith/TwinDesk/commit/a7a91dd32e354f46db28ead9070683a5a113f484), Ricardo Ortega Magaña, [#453](https://github.com/InukaAsith/TwinDesk/pull/453) | Ported. The `ticket` and `Still` retry cancellation is in `windows-helper/src/BleAdvertiseBackoff.cs`. |
| [1e9d3b39ac54dfff01c4f7c6661ccda0f21fdcdd](https://github.com/InukaAsith/TwinDesk/commit/1e9d3b39ac54dfff01c4f7c6661ccda0f21fdcdd), [@Pengusto](https://github.com/Pengusto), [#454](https://github.com/InukaAsith/TwinDesk/pull/454) | Ported. `mac-helper/Sources/macshare-helper/PortalEdge.swift` is present, and the helper advertises `localDisplays`, which `mac/mesh/kvm.js` reads as `helperLocalPortals`. |
| [f2179ce73b3b035cb49fdcd59c799424510e3646](https://github.com/InukaAsith/TwinDesk/commit/f2179ce73b3b035cb49fdcd59c799424510e3646), [@Pengusto](https://github.com/Pengusto), [#454](https://github.com/InukaAsith/TwinDesk/pull/454) | Ported on December 10 as `1ac4f116`; see the December 10 rows below. |
| [fe65da551a8da7fa4ab464af9dc96ee4f4cef46f](https://github.com/InukaAsith/TwinDesk/commit/fe65da551a8da7fa4ab464af9dc96ee4f4cef46f), Cursor Agent, [#455](https://github.com/InukaAsith/TwinDesk/pull/455) | Ported. `/v1/layout` is in `shared/localapi.js`, with `shared/layout-api.js`, `shared/mesh-layout-api.js` and `shared/multi-layout-watch.js`. |
| [e6cbc6b3e316005967005e123b6351c8a577b5f3](https://github.com/InukaAsith/TwinDesk/commit/e6cbc6b3e316005967005e123b6351c8a577b5f3), Cursor Agent, [#455](https://github.com/InukaAsith/TwinDesk/pull/455) | Ported. Patch-id equivalent to fork `f0a10295` (`git cherry` `-`). |
| [6fd0f6864f3162857edb968ea18887bb0eb536cb](https://github.com/InukaAsith/TwinDesk/commit/6fd0f6864f3162857edb968ea18887bb0eb536cb), [@InukaAsith](https://github.com/InukaAsith), [#450](https://github.com/InukaAsith/TwinDesk/pull/450) | Ported on December 10 as `90ab0adb`; see the December 10 rows below. Patch-equivalent fork commit `c5648b2e` is also in the candidate history. |
| [46a64e7f6d0845eb1e9a9c7a2f1cc42ab539df44](https://github.com/InukaAsith/TwinDesk/commit/46a64e7f6d0845eb1e9a9c7a2f1cc42ab539df44), [@InukaAsith](https://github.com/InukaAsith), [#454](https://github.com/InukaAsith/TwinDesk/pull/454) | Ported on December 10 in `1ac4f116` with `f2179ce7`; see the December 10 rows below. |
| [2e97fde406da44e7c7a5a0da7c833e9170075430](https://github.com/InukaAsith/TwinDesk/commit/2e97fde406da44e7c7a5a0da7c833e9170075430), [@InukaAsith](https://github.com/InukaAsith) | Ported. `linux/system.js` uses `process.getuid ? process.getuid() : 0`; the fork's comment also names macOS and Windows. |
| [75b08cb216d6f5ebebae7cc67975a6917323931e](https://github.com/InukaAsith/TwinDesk/commit/75b08cb216d6f5ebebae7cc67975a6917323931e), [@InukaAsith](https://github.com/InukaAsith), [#451](https://github.com/InukaAsith/TwinDesk/pull/451) | Adapted. `CLASSIC_KEY`, `-Remove` and the classic-menu check are in the fork's testable `plan()` and `classicOn()` in `windows/shellmenu.js` and `windows/scripts/calls-register.ps1`; the packaged menu is removed while Windows' old full menu is on. |
| [2564d103762b76a33faeb03272263e5adb1f802a](https://github.com/InukaAsith/TwinDesk/commit/2564d103762b76a33faeb03272263e5adb1f802a), [@InukaAsith](https://github.com/InukaAsith), [#449](https://github.com/InukaAsith/TwinDesk/pull/449) | Ported. `flipScroll` is in `Remote.kt` and `Remote.swift`, the Keyboard button in `remote.html` is visible in touchpad and air-mouse modes, and the seven catalogs carry the new strings. |
| [9133eed8b4a36190d991f19bd6cbda112707cc70](https://github.com/InukaAsith/TwinDesk/commit/9133eed8b4a36190d991f19bd6cbda112707cc70), [@InukaAsith](https://github.com/InukaAsith), [#448](https://github.com/InukaAsith/TwinDesk/pull/448) | Ported. `Drop.jpeg` and the `Store.models` name table are in the iOS sources, the remote page uses `viewport-fit=cover` with `safe-area-inset`, and the seven catalogs carry the new strings. |
| [bf6fc09aa06ef236c4a1e26393ef427a33c3b3a8](https://github.com/InukaAsith/TwinDesk/commit/bf6fc09aa06ef236c4a1e26393ef427a33c3b3a8), [@InukaAsith](https://github.com/InukaAsith), [#447](https://github.com/InukaAsith/TwinDesk/pull/447) | Adapted. The hidden `ime` textarea, the `isComposing` guard and `case 'text'` are in the Mac, Windows and Linux phone windows; the fork keeps its iPhone screen window out and leaves focus to the toolbar selector. |
| [3e596cff56ae6a471ca36d9ceef9e1186e20349b](https://github.com/InukaAsith/TwinDesk/commit/3e596cff56ae6a471ca36d9ceef9e1186e20349b), inukaasith | Adapted in `611bd2f7`. Adopted the 3.3.4 marketing version and release notes while retaining fork build numbering. |
| [f24e851e802836cc0c0a8cfcc72c22082f74d73b](https://github.com/InukaAsith/TwinDesk/commit/f24e851e802836cc0c0a8cfcc72c22082f74d73b), [@InukaAsith](https://github.com/InukaAsith), [#409](https://github.com/InukaAsith/TwinDesk/pull/409) | Ported. Patch-id equivalent to fork `6d815b0d` (`git cherry` `-`). |
| [d3843549af2e07544d804f8d6e0d0b0346278aee](https://github.com/InukaAsith/TwinDesk/commit/d3843549af2e07544d804f8d6e0d0b0346278aee), [@InukaAsith](https://github.com/InukaAsith), [#409](https://github.com/InukaAsith/TwinDesk/pull/409) | Ported. Patch-id equivalent to fork `0a2ec142`; the #409 changelog line is in the fork changelog. |
| [7ef8902273bd3caafad2b6b6edf3199c17163ebf](https://github.com/InukaAsith/TwinDesk/commit/7ef8902273bd3caafad2b6b6edf3199c17163ebf), inukaasith | Adapted in `755f99eb`. Updated the README release reference and incorporated the 3.3.4 AltStore entry. |
| [7f73e9b287c0bc0ce37a855db3569d649296e673](https://github.com/InukaAsith/TwinDesk/commit/7f73e9b287c0bc0ce37a855db3569d649296e673), NAFA ULHAQ AZZAHRA, [#460](https://github.com/InukaAsith/TwinDesk/pull/460) | Ported. Patch-id equivalent to fork `943ba1df` (`git cherry` `-`); the regenerated `SearchIndex.kt` has the Reverse touchpad entry. |

December 10, 2026. Fork base `a97317b23a0baffb46ad390b936efa7d91ccc121`. Upstream head not recorded at the time; accepted exception, since the `v3.3.4` tag was `d3843549` (recorded in the next section) and the ported `df9a5b42` is after it.

| Upstream commit and author | Fork disposition |
| --- | --- |
| [df9a5b42ef36bfccdbeaa95ae64b8547325f32e6](https://github.com/InukaAsith/TwinDesk/commit/df9a5b42ef36bfccdbeaa95ae64b8547325f32e6), [Kalpesh Virupaksh Kurbetti](https://github.com/itskalpesh), [#468](https://github.com/InukaAsith/TwinDesk/pull/468) | Ported pointer input for Android SystemUI and picture-in-picture, throttled drag moves, Windows bottom controls, and app-window restore on Windows and Linux. Kept the fork's closed-frame drop. Skipped the phone Home fallback and Home-before-drawer sequence because either would leave the current app. Android TV keeps its intentional Home mapping. |

December 10, 2026. Fork base `db0f77a81ef1bcc7ec79d4e9088e5e9b4832d173`.
Upstream tag `v3.3.4` was [`d3843549af2e07544d804f8d6e0d0b0346278aee`](https://github.com/InukaAsith/TwinDesk/commit/d3843549af2e07544d804f8d6e0d0b0346278aee). These two commits were `+` from `git cherry origin/main v3.3.4 v3.3.3`. The fork already had cursor portals. This port adds the direction labels and the keyboard actions.

| Upstream commit and author | Fork disposition |
| --- | --- |
| [f2179ce73b3b035cb49fdcd59c799424510e3646](https://github.com/InukaAsith/TwinDesk/commit/f2179ce73b3b035cb49fdcd59c799424510e3646), [@Pengusto](https://github.com/Pengusto) | Ported as `1ac4f116`. The card labels Source and Destination. A local rule can be reversed or deleted from the keyboard. A remote rule cannot be reversed, and the menu says why. Standalone local portals, per-peer Multi-device rules, and the Remove button are unchanged. No backend file changed. |
| [46a64e7f6d0845eb1e9a9c7a2f1cc42ab539df44](https://github.com/InukaAsith/TwinDesk/commit/46a64e7f6d0845eb1e9a9c7a2f1cc42ab539df44), [@InukaAsith](https://github.com/InukaAsith), [#454](https://github.com/InukaAsith/TwinDesk/issues/454) | Ported in the same commit. The seven portal-direction strings are Hebrew, including "Choose a different display for the destination." |

December 10, 2026. Fork base `db0f77a81ef1bcc7ec79d4e9088e5e9b4832d173`.
Upstream tag `v3.3.4` was [`d3843549af2e07544d804f8d6e0d0b0346278aee`](https://github.com/InukaAsith/TwinDesk/commit/d3843549af2e07544d804f8d6e0d0b0346278aee). `git cherry origin/main v3.3.4 v3.3.3` still marked this commit `+` because the earlier port of the pipe test did not include the key-file override.

| Upstream commit and author | Fork disposition |
| --- | --- |
| [6fd0f6864f3162857edb968ea18887bb0eb536cb](https://github.com/InukaAsith/TwinDesk/commit/6fd0f6864f3162857edb968ea18887bb0eb536cb), [@InukaAsith](https://github.com/InukaAsith), [#450](https://github.com/InukaAsith/TwinDesk/issues/450) | Ported as `90ab0adb`. A Windows pipe client uses `TWINDESK_KVM_KEY` when it is set, and `%ProgramData%\TwinDesk\kvm.key` when it is not. The fork's named-pipe hello and `TWINDESK_KVM_SOCK` are unchanged. A Unix socket still has no key file. |

December 12, 2026. Fork base `b95ac97c18c2cfd3c6d33b6bf4a5906de61b1edb`.
Upstream [PR #482](https://github.com/InukaAsith/TwinDesk/pull/482) head was [`a8d44cd243c2c15b0a3e2cec78b817f3b8b9228a`](https://github.com/InukaAsith/TwinDesk/commit/a8d44cd243c2c15b0a3e2cec78b817f3b8b9228a), whose parent is the upstream main `8172b691` recorded above.

| Upstream commit and author | Fork disposition |
| --- | --- |
| [a8d44cd243c2c15b0a3e2cec78b817f3b8b9228a](https://github.com/InukaAsith/TwinDesk/commit/a8d44cd243c2c15b0a3e2cec78b817f3b8b9228a), [Alex Hughes](https://github.com/hughesyadaddy), [#482](https://github.com/InukaAsith/TwinDesk/pull/482) | Adapted the cursor-map fix only. `shared/mesh-layout-api.js` reads the consent instance from its getter before setting an unselected known device's cursor pair, in both directions; the selected device still uses `syncAction`, and a missing consent instance does nothing. The PR's pair switches, sound and microphone, keyboard state and control endpoints are not ported. |

December 12, 2026. Fork base `2478bfea1ccc41390a151ae89179531f2c71603d` (build 164).
Upstream [PR #480](https://github.com/InukaAsith/TwinDesk/pull/480) head was [`8244739108453d7afda84bd1257249cbb2a3e919`](https://github.com/InukaAsith/TwinDesk/commit/8244739108453d7afda84bd1257249cbb2a3e919), whose parent is the upstream main `8172b691ca146d74470999b755f5e1996e2c4e5f` recorded above.

| Upstream commit and author | Fork disposition |
| --- | --- |
| [8244739108453d7afda84bd1257249cbb2a3e919](https://github.com/InukaAsith/TwinDesk/commit/8244739108453d7afda84bd1257249cbb2a3e919), [@Pengusto](https://github.com/Pengusto), [#480](https://github.com/InukaAsith/TwinDesk/pull/480), [#479](https://github.com/InukaAsith/TwinDesk/issues/479) | Adapted. The helper records inward travel once per move (`portalAdvanceArrival`) even during cooldown or while the chord is released. Only an explicit portal reversal may use the short settle: after 8 pt inward it is usable again after `min(cooldown, 0.04)` s, while an ordinary edge keeps the full cooldown, dwell, resistance and arrival guard (`ordinaryShouldSuppress`), and an eligible local file drag counts its inward travel once per event without ever starting a portal. `captureSide` keeps the arrival side when the capture stops without one. A portal with its own key chord crosses without resistance lag, and a keyed return portal does too. The Direct portal take carries no held crossing bits (a later fork fix), and the receiving helper takes its return-edge modifier state only from the post-accept watch snapshot, keeping the portal stop in front of the pointer while that snapshot is pending without ever using the take's bits to authorize the return, so a Command released before the accept is not applied to the return and a confirmed release lets the pointer continue onto the neighboring display. The fork's own guards stay: physical chord state or the driver's yes/no (Multi-device `kvm.portal.check` / `kvm.portal.chord`), per-rule key and direction policy, authorization and partner/route, stale, timeout and revoke gates, older peers, and Stop. Skipped the PR's Mesh `portalMods` / `crossingWatch` / `k.mod` stream and its input-lane type: the fork already asks the current driver's physical keyboard per portal chord, and sends no modifier stream to Mesh when keyboard sharing is off. Skipped its Mesh and shared Node tests for that stream; the fork's own helper and portal suites cover this adaptation. |

December 13, 2026. Fork base `4f7516405237cbbaf06b3a23db40a4fd3e1a3053`. Upstream main was [`178adf4190e2e6fcb4da6e4e6e8835c9efb0b17f`](https://github.com/InukaAsith/TwinDesk/commit/178adf4190e2e6fcb4da6e4e6e8835c9efb0b17f). Windows and Linux host features are retired in the fork (owner decision 2026-12-11), so commits that only serve those hosts are skipped and only their shared change is taken.

| Upstream commit and author | Fork disposition |
| --- | --- |
| [04413ce690f78f305dbb37220f9b234ba28b893e](https://github.com/InukaAsith/TwinDesk/commit/04413ce690f78f305dbb37220f9b234ba28b893e), [@kaileyventures](https://github.com/kaileyventures) | Ported. A device that reports no displays (screen off, displays not arrived yet) keeps its last known displays instead of moving on the Multi-device map. |
| [3e735929abef83d3bf819049fd8ea94c50916709](https://github.com/InukaAsith/TwinDesk/commit/3e735929abef83d3bf819049fd8ea94c50916709), [@InukaAsith](https://github.com/InukaAsith), [#490](https://github.com/InukaAsith/TwinDesk/pull/490) | Adapted. A device reporting no displays saves and redraws nothing. The Mac hunk and the new `shared/test/layout-displays-empty.js` are in; the Windows and Linux hunks are skipped (retired hosts), so the test loops over Mac only. |
| [e23e39a4bd3a5a33233cbadccbd521e5d7e21326](https://github.com/InukaAsith/TwinDesk/commit/e23e39a4bd3a5a33233cbadccbd521e5d7e21326), [@InukaAsith](https://github.com/InukaAsith), [#469](https://github.com/InukaAsith/TwinDesk/pull/469) | Adapted. Asking for the phone camera while wireless debugging is not up no longer throws (`Cannot create property 'facing' on boolean`): the popup call returns nothing. The Mac hunk is in with the fork's Bluetooth handoff arguments; the Windows and Linux hunks are skipped (retired hosts). |
| [42525c2f842a2ac6e7f6c9c87ef22feb3afee3ec](https://github.com/InukaAsith/TwinDesk/commit/42525c2f842a2ac6e7f6c9c87ef22feb3afee3ec), [@InukaAsith](https://github.com/InukaAsith), [#470](https://github.com/InukaAsith/TwinDesk/pull/470) | Ported. The Glass update banner blurs what scrolls under it, as the pinned page head does. |
| [610d32435494c6923fadd069084e8db064385f0c](https://github.com/InukaAsith/TwinDesk/commit/610d32435494c6923fadd069084e8db064385f0c), [@InukaAsith](https://github.com/InukaAsith) | Adapted. Open at login is a LaunchAgent that starts TwinDesk with `--hidden`, packaged app included, because the macOS 13+ SMAppService login item ignores args and openAsHidden. The old login item is removed, a translocated or disk-image copy writes nothing, and an agent that starts another copy is rewritten at start. Kept the fork label `io.github.alexfoxtm.twindesk`; the new `shared/test/mac-login.js` checks it. |
| [9683e3cfa97080812bf44b342394032e8f90bc24](https://github.com/InukaAsith/TwinDesk/commit/9683e3cfa97080812bf44b342394032e8f90bc24), [@InukaAsith](https://github.com/InukaAsith) | Adapted. Every key-down from the Android and iOS viewers carries the modifiers held there (`in.kd` `mods`), so a computer can let go of a modifier whose key-up never came (a stuck Shift made digits symbols and Enter Shift+Enter). The Windows helper and Linux host halves and their tests were skipped: Windows/Linux. The Mac host now reads `mods` too (fork `04801e10`): `mac/input.js` maps them through the same Ctrl/Cmd swap, and `Inject.settleMods` with the pure `ModSettle` lets go of a modifier it pressed that the viewer says is up, never one the person here physically holds. `mac/test/input-mods.js` replays this commit's Windows and Linux fixtures. The app-window input path (`mac/appsend.js`, a `wid`) still carries no `mods`, as upstream's Mac does not either. |
| [8244739108453d7afda84bd1257249cbb2a3e919](https://github.com/InukaAsith/TwinDesk/commit/8244739108453d7afda84bd1257249cbb2a3e919), [@Pengusto](https://github.com/Pengusto), [#479](https://github.com/InukaAsith/TwinDesk/pull/479) | Already ported as `ca34bb76` (December 12 row). Rechecked December 13: `portalAdvanceArrival`, `captureSide` and the crossing flags are in the tree; no new change. |
| [2b3734c14937939c451a8f9e63a8a53583e8b08b](https://github.com/InukaAsith/TwinDesk/commit/2b3734c14937939c451a8f9e63a8a53583e8b08b), [@InukaAsith](https://github.com/InukaAsith), [#482](https://github.com/InukaAsith/TwinDesk/pull/482) | Ported the new `shared/test/mesh-layout-api.js`. `shared/mesh-layout-api.js` already had the consent-getter fix from the December 12 adaptation of `a8d44cd2`; the test passes against it. |
| [a062297ecd2469d6e3b0dfe1b285ffb115112810](https://github.com/InukaAsith/TwinDesk/commit/a062297ecd2469d6e3b0dfe1b285ffb115112810), [@InukaAsith](https://github.com/InukaAsith) | Adapted the one-to-one Local API. Added `shared/mesh-control-api.js` (`createMeshControlApi` and `createPairControlApi`), the `/v1/pair`, `/v1/audio` and `/v1/kvm` routes with the fork's bearer key and loopback rules, and `createPairControlApi` in Mac Direct (`mac/main.js`). `shared/test/pair-control-api.js` runs on the Mac's `pairsync.js` FEATURES (Windows and Linux trees retired), and `shared/test/localapi.js` covers the routes. The Multi-device control wiring from PR #482 remains unported, so those calls answer 404 there. Skipped `linux/main.js` and `windows/main.js`. |
| [a7acc4d900703c9a6ec3a48eb950d848a5ca694d](https://github.com/InukaAsith/TwinDesk/commit/a7acc4d900703c9a6ec3a48eb950d848a5ca694d), [@InukaAsith](https://github.com/InukaAsith) | Skipped: Windows/Linux. It only changes `windows/mesh/ipc.js` and `linux/mesh/ipc.js`, and `shared/test/mesh-ipc-audio.js` only covers those two. The Mac already applies the microphone in `setAudio`. |
| [5b9ee815d25124cbfb60282f38211a9f19b27442](https://github.com/InukaAsith/TwinDesk/commit/5b9ee815d25124cbfb60282f38211a9f19b27442), [sandalisithara2004](https://github.com/sandalisithara2004) | Ported. The Mac clipboard tests' picture fixtures carry a PNG IHDR size header that `shared/imgsize.js` reads, and the fake Electron `nativeImage` has `createEmpty`. |
| [b898e25145c16c03b5f7b7187ed05b1d669274e7](https://github.com/InukaAsith/TwinDesk/commit/b898e25145c16c03b5f7b7187ed05b1d669274e7), [sandalisithara2004](https://github.com/sandalisithara2004) | Adapted. The fork's `mac/clipboard-history.js` keeps the Recent rules (pins with stable history IDs, a 20-pin cap, truncation guards, Clear keeps pins). Added Pause Recent and Move a copied item to the top to Mac Direct and Multi-device; a pinned row keeps its place when copied again; double-click copies a row by its history ID. Skipped the Windows/Linux host wiring, the Windows "Leave out these apps" feature, `shared/cliprecent.js` (duplicate of the fork's module), and zh-TW (not in the fork). |
| [15195b72824a3175ce7b531944cc64789386f1d2](https://github.com/InukaAsith/TwinDesk/commit/15195b72824a3175ce7b531944cc64789386f1d2), [sandalisithara2004](https://github.com/sandalisithara2004) | Ported. A TwinDesk tile in Quick Settings reads On or Off and toggles it: off is Exit (disconnect, stop the service and its notification), on wakes TwinDesk and starts the service without opening the app, and where Android won't let a tile start the service the app opens. `label_power_tile` was added to the seven shared locales the fork keeps; the upstream Traditional Chinese file is not in the fork. |
| [d065fe61003d91b4f507a30c8fb9625f7787a0fd](https://github.com/InukaAsith/TwinDesk/commit/d065fe61003d91b4f507a30c8fb9625f7787a0fd), [sandalisithara2004](https://github.com/sandalisithara2004) | Adapted. `shared/imgsize.js` reads a picture's size from its header (PNG, JPEG, GIF, WebP, BMP) and refuses one over the pixel limit before decoding (icons 1 MP, clipboard 80 MP, photos 120 MP), used by clipboard pictures, notification icons, phone photos and ReZume icons. Android `Bitmaps.kt` reads bounds first and decodes sampled to the shown size for clipboard, notification and Deck icons, album art, contact photos and the peer view. Kept the fork's receipt-checked photo read, `BoundedIconCache`, `NotifIcons`, and adapted its notificon, mac-mesh-clipboard and mac-clipboard-repeat tests to real PNG headers. Skipped the windows/ and linux/ hunks (Windows/Linux). |
| [64dcaebf926040789f9c2c49099a33aea9a7b723](https://github.com/InukaAsith/TwinDesk/commit/64dcaebf926040789f9c2c49099a33aea9a7b723), [@sandalisithara2004](https://github.com/sandalisithara2004) | Adapted. `taken()` skips a dangling link when the Mac numbers a received name, so nothing replaces the link or is written where it points. The same rule now guards the shared receive paths that still used `existsSync`: TwinDesk Web uploads (`freeName`, and `publishUpload` links the finished part instead of renaming over) and Drop's Save to Downloads (`unique`, an exclusive copy). The fork already had an identity-checked async `placeFile`, and its staging directory already numbers names that clean up alike, now pinned by `shared/test/drop-async.js`, so upstream's sync `placeFile`, `uniquePath` and `batchPath` were not taken. Skipped Windows/Linux hunks. |
| [314c79c9d600d3238950e7ddfa8ea30a7b05965c](https://github.com/InukaAsith/TwinDesk/commit/314c79c9d600d3238950e7ddfa8ea30a7b05965c), [@sandalisithara2004](https://github.com/sandalisithara2004) | Adapted. 30 s after start the Mac sweeps half-received `*.macshare-part` files a day after their last write from its incoming folder and received folder. Skipped Windows/Linux hunks. |
| [a42e8ddbbef4794884d92805f6a760258584e00c](https://github.com/InukaAsith/TwinDesk/commit/a42e8ddbbef4794884d92805f6a760258584e00c), [@sandalisithara2004](https://github.com/sandalisithara2004) | Adapted. Chats, history, outbox, the Local API key and iPhone signing settings go through `shared/atomicfile.js`. Kept the fork's chat shape (phones and messaging), the `ios-signing.json` name and its 0o600, and made the kept-copy vault atomic too. |
| [902af2f4db3b470b1ca49e726c475f9c9c1827e9](https://github.com/InukaAsith/TwinDesk/commit/902af2f4db3b470b1ca49e726c475f9c9c1827e9), [@InukaAsith](https://github.com/InukaAsith) | Adapted. Delete and Rename from the phone act on the entry a link names, never on what it points to, and turning sharing off stops a file already streaming: entry-mode `_local`, stream tracking and `_cut` in `shared/foldershare.js`, whose `_cut` checks the stream's folder is still shared with that phone. Kept the fork's capture and token guard and its random upload temp names. The new `shared/test/foldershare-links.js` is adapted to the fork. |
| [01e611a76c33806810801bbd7fd6903a143bc594](https://github.com/InukaAsith/TwinDesk/commit/01e611a76c33806810801bbd7fd6903a143bc594), [sandalisithara2004](https://github.com/sandalisithara2004) | Ported. Connection › Wireless debugging › Preinstalled apps lists the phone's preinstalled packages with their on, off or removed state and a search, and removes or restores one (`pm uninstall -k --user 0`, `cmd package install-existing`). `KEEP` also protects this fork's `io.github.alexfoxtm.twindesk.android`. Skipped the Windows and Linux host wiring and the zh-TW catalog, which the fork does not have. |
| [52cf91fc862f1756b66850cb7cb3900200bf894e](https://github.com/InukaAsith/TwinDesk/commit/52cf91fc862f1756b66850cb7cb3900200bf894e), [sandalisithara2004](https://github.com/sandalisithara2004) | Adapted for the Mac. Multi-device exposes Preinstalled apps and Back up texts and calls through the Mesh control preload and IPC. Skipped the Windows and Linux media-tray wiring, including the shared `ui-nowplaying` hunk: the fork has no `shared/mediatray.js`, and on the Mac `mediaTray` is undefined. |
| [12912d3093ab035826c2b6068834f6944ca65062](https://github.com/InukaAsith/TwinDesk/commit/12912d3093ab035826c2b6068834f6944ca65062), [sandalisithara2004](https://github.com/sandalisithara2004) | Ported. Messages › Back up texts and calls asks where to save, collects every conversation page by page and the call history, and writes one JSON file. Added the never-ported `shared/atomicfile.js`. The Back up controls sit in the fork's split side header with a `.hub-side-foot`. Skipped the Windows and Linux host wiring and the zh-TW catalog. |
| [058ca3d5c47a4d551e6e48d7a61049ce34924c68](https://github.com/InukaAsith/TwinDesk/commit/058ca3d5c47a4d551e6e48d7a61049ce34924c68), [@sitharapunchihewa](https://github.com/sitharapunchihewa) | Adapted. Notifications › Disconnect alerts (off at first): a phone that drops and stays away for 5 s is announced; a blip, an intentional session end, or the setting off says nothing, and the phone coming back takes the notification away. Ported on Mac Direct and Multi-device with `shared/disconnect-alerts.js` and its test. Skipped Windows/Linux wiring (retired hosts) and the `zh-TW` catalog (not in the fork). |
| [d4f1c0b3f8e5f92d443408aa347f00f711bcbf5d](https://github.com/InukaAsith/TwinDesk/commit/d4f1c0b3f8e5f92d443408aa347f00f711bcbf5d), [@InukaAsith](https://github.com/InukaAsith) | Adapted. Phone battery alerts and Disconnect alerts sit in the Notifications page's settings (the gear), not above it, and a search hit in there opens the settings first. The fork's Mac page uses its existing `UI.gearView` (its directions stay the top card's sections); the search opens `.feed-settings` and `.gear-settings`. Skipped Windows/Linux UI wiring (retired hosts). |
| [065ab6b42b4a034623bbdd06a3b8162b8b1b16d7](https://github.com/InukaAsith/TwinDesk/commit/065ab6b42b4a034623bbdd06a3b8162b8b1b16d7), [@Pengusto](https://github.com/Pengusto) | Ported as `86dba1f7`. The portal card edits a rule in place: clearer edge drawing and list, visual target picking, per-portal keys, add, edit, drag, hover, make room, split edge, undo, Escape, remove, and the context menu; Reverse stays local-only. The 15 new strings are in all eight shared locales, with the fork's own keys kept. No backend file changed. |
| [41c397536ed9d2065f1cdb10ac5d2a9cfc2c2ad2](https://github.com/InukaAsith/TwinDesk/commit/41c397536ed9d2065f1cdb10ac5d2a9cfc2c2ad2), [@InukaAsith](https://github.com/InukaAsith) | Adapted automatic refresh to the fork signer: with `which: all` and any-Ipa support, one due app starts a single Refresh all and the iPhone is asked with `all`. Kept the fork's developer-mode, binding and cached-IPA paths. |
| [1cf5d20a7b51a99426cff998a9be954a9b84ff60](https://github.com/InukaAsith/TwinDesk/commit/1cf5d20a7b51a99426cff998a9be954a9b84ff60), [@InukaAsith](https://github.com/InukaAsith) | Adapted Install/Reinstall with a saved session to the fork view and action set. `saved` is offered only in Apple ID mode, and `installSaved` is ignored in local developer mode. |
| [612e7e7119079b160aa3dc4f10c62797847fab0a](https://github.com/InukaAsith/TwinDesk/commit/612e7e7119079b160aa3dc4f10c62797847fab0a), [@InukaAsith](https://github.com/InukaAsith) | Ported: the iPhone's App refresh page shows Refresh all whenever other apps can be signed, before the computer lists them. |
| [48aa6e69949b9f7dc37c315324857ee440de7b2c](https://github.com/InukaAsith/TwinDesk/commit/48aa6e69949b9f7dc37c315324857ee440de7b2c), [@InukaAsith](https://github.com/InukaAsith) | Adapted: the iPhone is matched by its TwinDesk profile date, remembered by the fork's device id, and never replaces an explicit binding. Its app list reaches the iPhone even while the computer doesn't see it. |
| [eae26a130a7f2063dea18a32718621116acc66b2](https://github.com/InukaAsith/TwinDesk/commit/eae26a130a7f2063dea18a32718621116acc66b2), [@InukaAsith](https://github.com/InukaAsith) | Adapted: App refresh lists each app with its date, a Refresh per app and Refresh all. Only the two new strings were added to the fork's seven shared languages; `zh-TW.json` was skipped (removed from the fork). |
| [178adf4190e2e6fcb4da6e4e6e8835c9efb0b17f](https://github.com/InukaAsith/TwinDesk/commit/178adf4190e2e6fcb4da6e4e6e8835c9efb0b17f), [@InukaAsith](https://github.com/InukaAsith) | Adapted to the fork's scan: its saved apps are kept in settings for the next start and dropped when the feature is off. |
| [edf84a7f7b16dfef252c739ad2250e38077300a3](https://github.com/InukaAsith/TwinDesk/commit/edf84a7f7b16dfef252c739ad2250e38077300a3), [@Pengusto](https://github.com/Pengusto), [#475](https://github.com/InukaAsith/TwinDesk/pull/475) | Adapted and integrated with the #474 editor. Adds icons and display glyphs, row and menu icons with hints, a no-key dash, fine and nudged handle ranges, double-click on the whole edge, per-peer undo/redo with an Undo button, focus restore, Tab between rows, and Backspace/Delete on a focused row. The two commits rewrote the same editor, so the integration kept both feature sets (18 conflicts resolved semantically) and the merged UI test keeps both suites. Focus restore onto saved SVG portal lines, deferred at the port because the hit line is rebuilt each redraw, is now in the fork: a redraw returns keyboard focus to the rebuilt hit line or list row by its rule id in the panel it was focused in, and only while that same computer is still selected. |
| [a758c50b02f893b0d9e980cfb7eb6d76a6294a96](https://github.com/InukaAsith/TwinDesk/commit/a758c50b02f893b0d9e980cfb7eb6d76a6294a96), poychang, [#335](https://github.com/InukaAsith/TwinDesk/pull/335) | Ported later the same day as `f74a3287`. Traditional Chinese on every app: the shared and web catalogs, Android `i18n/zh-TW.json` with `values-b+zh+Hant`, iOS `zh-TW.json` and the `zh-Hant` resources, the Mac locale, and the i18n tests. The Windows and Linux UI lines were skipped (retired hosts). |
| [2c769aa0f1370da60227be93d5f01be5dd52c6b5](https://github.com/InukaAsith/TwinDesk/commit/2c769aa0f1370da60227be93d5f01be5dd52c6b5), inukaasith | Ported later the same day as `a995a921`. The #474/#475 cursor portal editor strings in `shared/lang/zh-TW.js`. |

These 17 commits are the rest of the December 13 upstream range (`8172b691..178adf41`), recorded later as skipped. They are InukaAsith/TwinDesk commits, not DuoDesk ones.

| Upstream commit and author | Fork disposition |
| --- | --- |
| [007d302894bd28dab0cfbc5ef21db13fa5e2dc90](https://github.com/InukaAsith/TwinDesk/commit/007d302894bd28dab0cfbc5ef21db13fa5e2dc90), Inuka Asith | Skipped: Windows/Linux. Linux notifications with buttons wait for a click at most an hour, 20 at a time; only `shared/linuxnotify.js`. |
| [9a8c18cce7915cd5d17279ae4e8d744ebd37ae94](https://github.com/InukaAsith/TwinDesk/commit/9a8c18cce7915cd5d17279ae4e8d744ebd37ae94), Yallah Habibi | Skipped: Windows/Linux. The notification action listener stays alive until the desktop closes it; only `shared/linuxnotify.js`. |
| [65930c6570dfbcb6ca0a4334df61b5ad3738cec9](https://github.com/InukaAsith/TwinDesk/commit/65930c6570dfbcb6ca0a4334df61b5ad3738cec9), Yallah Habibi | Skipped: Windows/Linux. The desktop decides how long a notification stays; only `shared/linuxnotify.js`. |
| [b09f3961c0f0f0aa4b1088305e37c7534dd79dcd](https://github.com/InukaAsith/TwinDesk/commit/b09f3961c0f0f0aa4b1088305e37c7534dd79dcd), sandalisithara2004 | Skipped: Windows/Linux. The media tray icon and Play/Pause live in `shared/mediatray.js` and `shared/ui-nowplaying.js` with their Windows and Linux wiring; the locale hunks are that tray's strings. |
| [fe47080eab1c86d8c8e66b5b35504c02df200476](https://github.com/InukaAsith/TwinDesk/commit/fe47080eab1c86d8c8e66b5b35504c02df200476), sandalisithara2004 | Skipped: Windows/Linux. Linux opens `sms:` and `tel:` links; `shared/phonelinks.js`, the Messages and Calls wiring and the Nix entry serve the Linux host. |
| [d9eba161e8479382cd51611e780c8efb2a5d2343](https://github.com/InukaAsith/TwinDesk/commit/d9eba161e8479382cd51611e780c8efb2a5d2343), inukaasith | Skipped: Windows/Linux. Windows helper cursor restore on a capture stop that captured nothing. |
| [6cbc1c8a778be4d771a0344b81aa40fc98b3a33b](https://github.com/InukaAsith/TwinDesk/commit/6cbc1c8a778be4d771a0344b81aa40fc98b3a33b), Yallah Habibi | Skipped: Windows/Linux. The Linux mesh keeps last known displays; only `linux/mesh/layout-sync.js`. |
| [399f9ad60341dbf05c9dcb2a18eac6609d207a45](https://github.com/InukaAsith/TwinDesk/commit/399f9ad60341dbf05c9dcb2a18eac6609d207a45), Yallah Habibi | Skipped: Windows/Linux. The Windows mesh keeps last known displays; only `windows/mesh/layout-sync.js`. |
| [6cff1b9adcc24192ceed4cb7c5f758b0920a1026](https://github.com/InukaAsith/TwinDesk/commit/6cff1b9adcc24192ceed4cb7c5f758b0920a1026), Yallah Habibi | Skipped: Windows/Linux. Windows helper restores the cursor when another agent hid it. |
| [8a721c48a55ee9f17a0e331c0dc030520ba39ad4](https://github.com/InukaAsith/TwinDesk/commit/8a721c48a55ee9f17a0e331c0dc030520ba39ad4), inukaasith | Skipped: Windows/Linux. Windows right-click menu package and mark; only `windows/shellmenu.js`. |
| [4f0425432fa79af3e763eb92270c185233a0b5fb](https://github.com/InukaAsith/TwinDesk/commit/4f0425432fa79af3e763eb92270c185233a0b5fb), inukaasith | Skipped: Windows/Linux. Linux `wl-paste` windows; only `linux/wlclip.js` and its test. |
| [e7d035892242da155e44abfa87398544680b905e](https://github.com/InukaAsith/TwinDesk/commit/e7d035892242da155e44abfa87398544680b905e), inukaasith | Skipped: Windows/Linux. Windows Num Lock injection in the helper. |
| [fa8c41c1a3a5edfd1e52d070054181e8075cdbf0](https://github.com/InukaAsith/TwinDesk/commit/fa8c41c1a3a5edfd1e52d070054181e8075cdbf0), inukaasith | Skipped: Windows/Linux. The Windows helper reports its portal version. |
| [119b10d75846fab7f6008c345bc4bc982757601b](https://github.com/InukaAsith/TwinDesk/commit/119b10d75846fab7f6008c345bc4bc982757601b), sagasm | Skipped: Windows/Linux. Full KVM capture-state regression tests for the Windows tree. |
| [328dd6ce615f0847d6fd7dc09242410f34a27cf1](https://github.com/InukaAsith/TwinDesk/commit/328dd6ce615f0847d6fd7dc09242410f34a27cf1), sagasm | Skipped: Windows/Linux. Full KVM capture state after a desktop switch; only `windows/kvm.js`. |
| [6fc9d9f2ea79eeefe32f94e5becbe39c4a2edc0a](https://github.com/InukaAsith/TwinDesk/commit/6fc9d9f2ea79eeefe32f94e5becbe39c4a2edc0a), Yallah Habibi | Skipped: Windows/Linux. The Windows shell menu test; `shared/test/shellmenu-classic.js` serves that host. |
| [44f525080d9c9bd8898e86653ab08141cbfc46e5](https://github.com/InukaAsith/TwinDesk/commit/44f525080d9c9bd8898e86653ab08141cbfc46e5), Yallah Habibi | Skipped: Windows/Linux. Windows shell menu removal bookkeeping; only `windows/shellmenu.js`. |

December 15, 2026. Fork base `ffdab699897c5a85bb1a9445f2354a37d967b377`.
Upstream main was [`3f1671592f6dd94fff7ad9b9904aca481a447766`](https://github.com/InukaAsith/TwinDesk/commit/3f1671592f6dd94fff7ad9b9904aca481a447766), compared from [`178adf4190e2e6fcb4da6e4e6e8835c9efb0b17f`](https://github.com/InukaAsith/TwinDesk/commit/178adf4190e2e6fcb4da6e4e6e8835c9efb0b17f) (17 commits: 1 ported, 14 skipped as Windows/Linux, 2 skipped as release).
DuoDesk main was [`50125ca0c4f73ab3253e739dd8a6ec9cf1a8444b`](https://github.com/0xCodez/DuoDesk/commit/50125ca0c4f73ab3253e739dd8a6ec9cf1a8444b), compared from [`00850e7810a2279273d7cf768721d6ae0e521bdc`](https://github.com/0xCodez/DuoDesk/commit/00850e7810a2279273d7cf768721d6ae0e521bdc) (2 commits, both skipped).

| Upstream commit and author | Fork disposition |
| --- | --- |
| [d3904ee55c06d01a6307570f992c53bfa3ec0843](https://github.com/InukaAsith/TwinDesk/commit/d3904ee55c06d01a6307570f992c53bfa3ec0843), Ricardo Ortega Magaña, [#466](https://github.com/InukaAsith/TwinDesk/issues/466) | Skipped: Windows/Linux. Login & UAC and Phone unlock are host pages, and the fork retired those hosts: it has no `shared/ui-fullkvm.js`. Its `shared/ui-fullkvm.js` hunk only drops that page's `for: ['computer']` and its `shared/ui-kinds.js` hunk only adds `fullkvm` to `TV_PAGES`, so no page the fork has changes. Included by its merge `40800b66`. |
| [a1d655d0e2eddee6c345d11564535d8b3a264209](https://github.com/InukaAsith/TwinDesk/commit/a1d655d0e2eddee6c345d11564535d8b3a264209), Terry, [#499](https://github.com/InukaAsith/TwinDesk/issues/499) | Skipped: Windows/Linux. Linux Setup and log read an older Fix helper. |
| [c1a000844073bb480f292913ee735bf70ff837bc](https://github.com/InukaAsith/TwinDesk/commit/c1a000844073bb480f292913ee735bf70ff837bc), Ricardo Ortega Magaña | Skipped: Windows/Linux. Linux clipboard pictures on Electron 44. |
| [2057d1c14ec46298c0127a9215a5ee57389abc3a](https://github.com/InukaAsith/TwinDesk/commit/2057d1c14ec46298c0127a9215a5ee57389abc3a), Ricardo Ortega Magaña | Skipped: Windows/Linux. Linux KDE clipboard text through Klipper. |
| [e4141e672258568b772b9d1f9dcfac32803f4fbe](https://github.com/InukaAsith/TwinDesk/commit/e4141e672258568b772b9d1f9dcfac32803f4fbe), Ricardo Ortega Magaña, [#505](https://github.com/InukaAsith/TwinDesk/pull/505) | Skipped: Windows/Linux. Linux KDE clipboard pictures through X11. |
| [619e40f7346ee95a839e7226b8bfd49369af850f](https://github.com/InukaAsith/TwinDesk/commit/619e40f7346ee95a839e7226b8bfd49369af850f), Ricardo Ortega Magaña, [#505](https://github.com/InukaAsith/TwinDesk/pull/505) | Skipped: Windows/Linux. Linux KDE clipboard pictures in one request instead of INCR pieces. |
| [9c7c4f4ba537aef862920367576afbbb5a236804](https://github.com/InukaAsith/TwinDesk/commit/9c7c4f4ba537aef862920367576afbbb5a236804), [@InukaAsith](https://github.com/InukaAsith) | Ported and adapted. When TwinDesk or another app has expired on the device, an Expired card heads the page: one Refresh all signs every app again with the saved session (this device's or another's of the same Apple ID), or an Apple ID and password typed there for that run only, and a desktop notification says it once per expiry and opens the page. `shared/iossign.js` gains `revive`, `_expired` (as `view.expired`) and `_sayExpired`; `shared/iossign-host.js` gains `showExpired`; `shared/ui-ios-sign.js` the card; both Mac renderers pass `t` and `open: () => goTab('iossign')`. Kept the fork signer's contract: the card is Apple ID mode only and developer mode is untouched; `revive` reuses the fork's `_ready`, binding and `_all` (every app only with `anyIpa`, TwinDesk always) and its cached-IPA paths; a saved session comes from `_saved()` and a typed password is never stored; `_udid()`'s remembered device is used only when nothing is bound, and an explicit binding is never replaced by it. The 16 strings are in all eight shared catalogs, zh-TW included, with Hebrew from upstream. Skipped the `linux/main.js`, `linux/mesh/main.js`, `windows/main.js` and `windows/mesh/main.js` one-liners (retired hosts). |
| [40800b66aefad007f958d45a50edac6791d0f205](https://github.com/InukaAsith/TwinDesk/commit/40800b66aefad007f958d45a50edac6791d0f205), [@InukaAsith](https://github.com/InukaAsith), [#500](https://github.com/InukaAsith/TwinDesk/pull/500) | Skipped: Windows/Linux. Merge of `d3904ee5` (Login & UAC whatever device is in session). |
| [ab628f068be0bd16af510200920128a7efe524f2](https://github.com/InukaAsith/TwinDesk/commit/ab628f068be0bd16af510200920128a7efe524f2), [@InukaAsith](https://github.com/InukaAsith), [#503](https://github.com/InukaAsith/TwinDesk/pull/503) | Skipped: Windows/Linux. Merge of `a1d655d0` (Linux Fix helper). |
| [921949afef0090672ed81d5a9b3eaa8aa35ac771](https://github.com/InukaAsith/TwinDesk/commit/921949afef0090672ed81d5a9b3eaa8aa35ac771), [@InukaAsith](https://github.com/InukaAsith), [#505](https://github.com/InukaAsith/TwinDesk/pull/505) | Skipped: Windows/Linux. Merge of the Linux KDE clipboard changes (`2057d1c1`, `e4141e67`, `619e40f7`). |
| [212f5cbf013aebd6fb1a0317eb29fe7f2e400441](https://github.com/InukaAsith/TwinDesk/commit/212f5cbf013aebd6fb1a0317eb29fe7f2e400441), [@InukaAsith](https://github.com/InukaAsith), [#505](https://github.com/InukaAsith/TwinDesk/pull/505) | Skipped: Windows/Linux. Linux KDE X11 clipboard picture timeout. |
| [d1a132ee42d8af334ab29b29e5b8042c15b0f107](https://github.com/InukaAsith/TwinDesk/commit/d1a132ee42d8af334ab29b29e5b8042c15b0f107), [@InukaAsith](https://github.com/InukaAsith), [#509](https://github.com/InukaAsith/TwinDesk/pull/509) | Skipped: Windows/Linux. Linux firewalld zone. |
| [c1517c3503f0a911133fb03fb6f1200855dc6c02](https://github.com/InukaAsith/TwinDesk/commit/c1517c3503f0a911133fb03fb6f1200855dc6c02), [@InukaAsith](https://github.com/InukaAsith), [#510](https://github.com/InukaAsith/TwinDesk/pull/510) | Skipped: Windows/Linux. Linux Full KVM AppImage install. |
| [90f90b10acc7308ff175618311bb89fd509dcfcf](https://github.com/InukaAsith/TwinDesk/commit/90f90b10acc7308ff175618311bb89fd509dcfcf), [@InukaAsith](https://github.com/InukaAsith), [#507](https://github.com/InukaAsith/TwinDesk/pull/507) | Skipped: Windows/Linux. Windows and Linux file-drop progress. |
| [c54c3e76ff298d2184204bea34d52f1cb069faa0](https://github.com/InukaAsith/TwinDesk/commit/c54c3e76ff298d2184204bea34d52f1cb069faa0), [@InukaAsith](https://github.com/InukaAsith), [#508](https://github.com/InukaAsith/TwinDesk/pull/508) | Skipped: Windows/Linux. Linux Wayland input access. |
| [b6a0ee332b744a401ef68a98d9f3c3f6833ef261](https://github.com/InukaAsith/TwinDesk/commit/b6a0ee332b744a401ef68a98d9f3c3f6833ef261), [@InukaAsith](https://github.com/InukaAsith) | Skipped: release. The 3.3.5 version and changelog are not ported (Rule 4); the fork keeps its own build number and changelog. |
| [3f1671592f6dd94fff7ad9b9904aca481a447766](https://github.com/InukaAsith/TwinDesk/commit/3f1671592f6dd94fff7ad9b9904aca481a447766), [@InukaAsith](https://github.com/InukaAsith) | Skipped: release. Upstream README and AltStore source for 3.3.5; the fork keeps its own README and release feed (Rule 4). |

### DuoDesk

| Upstream commit and author | Fork disposition |
| --- | --- |
| [53d0b5a04edb00a7dd009fd42e07e4c444a69ef0](https://github.com/0xCodez/DuoDesk/commit/53d0b5a04edb00a7dd009fd42e07e4c444a69ef0), [@0xCodez](https://github.com/0xCodez) | Skipped. Adds `vercel.json` so Vercel stops deploying the repository root on every push. The fork has no Vercel deployment, and hosting configuration is not part of its product (Rule 4). |
| [50125ca0c4f73ab3253e739dd8a6ec9cf1a8444b](https://github.com/0xCodez/DuoDesk/commit/50125ca0c4f73ab3253e739dd8a6ec9cf1a8444b), [@0xCodez](https://github.com/0xCodez) | Skipped. Replaces the README screenshots and hero image with pictures of the real DuoDesk app. The fork keeps its own README and product identity (Rules 1 and 4). |

The zh-TW catalog was added to the fork later on the same day (`f74a3287`, `a995a921`, recorded for `a758c50b` and `2c769aa0`), so rows above that say the fork does not have zh-TW describe the state at the time that port ran.

December 15, 2026. Fork base `b13b68a7` (the Photos viewer keyboard lane). Upstream main was `3f167159` and DuoDesk main was `50125ca0`; the coordinator fetched both remotes for this comparison.

| Upstream commit and author | Fork disposition |
| --- | --- |
| [9d822f252b769f1bc2c5bdd4dc37de078480b550](https://github.com/InukaAsith/TwinDesk/commit/9d822f252b769f1bc2c5bdd4dc37de078480b550), [@InukaAsith](https://github.com/InukaAsith) | Adapted the Photos viewer keyboard zoom and, scoped to Photos, the viewer menu style: Ctrl/Cmd with `+`/`=`/`-`/`0` steps the shown photo by the fork's 1.25 step inside its 1 to 4 clamp and returns to fit, never for a video, while a right-click menu or a text field owns the key, and a handled key is prevented from also zooming the page. Ported as `6a024ede` on `b13b68a7`. The menu style is adapted too, as `252b193a`: the same look scoped to `.hub-viewer-menu` in `shared/phonehub.css`, on a fixed layer above the viewer (21, not upstream's 1000, so a newer modal stays on top) with size caps and scrolling items for a small window. Messages: the `.hub-menu` look for the Actions menu only, as `.msg-actions-menu` (`shared/ui-messages.js`, `shared/phonehub.css`), with a named menu, arrow/Home/End keys, Escape and Tab return, outside and focus dismissal, both-axis clamping, and actions that recheck their conversation, phone and read permission; Photos' right-click menu is unchanged. The rest of the commit (Share screen, unlock pages, sidebar separators, Messages/Calls refinements) stays out of this port; the fork's own versions win (Rule 3). DuoDesk at `50125ca0` has no viewer zoom, so TwinDesk is the source for this area (Rule 1). |

December 17, 2026. Fork base `f8f9f93f`. Fetched `upstream` and `duodesk`. Upstream main is still [`3f167159`](https://github.com/InukaAsith/TwinDesk/commit/3f1671592f6dd94fff7ad9b9904aca481a447766). DuoDesk main is still [`50125ca0`](https://github.com/0xCodez/DuoDesk/commit/50125ca0c4f73ab3253e739dd8a6ec9cf1a8444b). No new commits on either. The recorded skips stay skipped.

Rechecked the December 12 and December 13 notes that Multi-device pair, audio, and keyboard calls answer 404. `mac/mesh/main.js` assigns `localApi.actions.layout` and `localApi.actions.control`, and its send calls `fileSend.send`. Those routes are wired. The journey row that said Multi-device send answers null was corrected the same day.

## December 27, 2026

Audited InukaAsith/TwinDesk `3f167159..88eeca24` (583 commits including 162 merges) against fork base `dd5bb804`. The branch was then rebased onto fork `2d75fb36` after the cleanup landed. DuoDesk remained at `50125ca0`.

Sanity-checked the earlier `5d84c307..3f167159` history against the December ledger, including `70dc4ece`, `c02de0d4`, `d065fe61`, `64dcaebf`, `a42e8ddb`, `902af2f4` and `9c7c4f4b`. No additional critical supported-platform fix stood out. This was a history and candidate review, with code comparisons for selected fixes.

The fork keeps Direct Finder sharing, URL handling, Google Messages for Web, the embedded network, identity, signing and build numbers unchanged.

### Ported / adapted

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`01913cf1`](https://github.com/InukaAsith/TwinDesk/commit/01913cf1304a21607f5819233ac1c51fe725ad8a) sandikodev | Adapted. Ignore expected child exits during quit while keeping crash reports. |
| [`022650a7`](https://github.com/InukaAsith/TwinDesk/commit/022650a7f398af53fcadaed47f1d6ce192a57671) sandikodev | Adapted. Ignore expected child exits during quit while keeping crash reports. |
| [`63274053`](https://github.com/InukaAsith/TwinDesk/commit/632740536d9c7f35841021bce130ca10f1a993c4) Inuka Asith | Adapted. Ignore expected child exits during quit while keeping crash reports. |
| [`15daeec5`](https://github.com/InukaAsith/TwinDesk/commit/15daeec56b51b472c7d71c177700bd8100acd268) sandikodev | Adapted. Skip a redundant Android permission request when already granted. Keep manual consent. |
| [`576f890e`](https://github.com/InukaAsith/TwinDesk/commit/576f890eae8388b6fb388c624a78afc17a8f7a28) Inuka Asith | Adapted. Avoid opening the Drive upload stream after request cancellation during certificate pinning. |
| [`6bc0a366`](https://github.com/InukaAsith/TwinDesk/commit/6bc0a366cdf6ae31afdfb41806e94513a2e02ffa) Inuka Asith | Adapted. Preserve joiners in filenames and distinguish unknown playback time from a known start. Skip Linux. |
| [`43ac806a`](https://github.com/InukaAsith/TwinDesk/commit/43ac806adc4cdb517ab2ff406f9f95a50ef5ea2a) Rudy Celekli | Adapted. Invalidate Chromium history on SQLite WAL changes and clean up the copied database sidecars. |
| [`5c71d1e1`](https://github.com/InukaAsith/TwinDesk/commit/5c71d1e1c16846e0ce0bd3a478019baca5ac9725) Inuka Asith | Adapted. Invalidate Chromium history on SQLite WAL changes and clean up the copied database sidecars. |
| [`6a38a194`](https://github.com/InukaAsith/TwinDesk/commit/6a38a1948ad93e2f5acdc1bcf95ec3e727848f67) Rudy Celekli | Adapted. Clear stale video offsets near the start, preserving unrelated parameters and unknown positions. |
| [`3569f902`](https://github.com/InukaAsith/TwinDesk/commit/3569f902ba5f272d5a93d0761e6efad7892a5748) Rudy Celekli | Adapted. Retain speaker volume before playback and respect an explicitly empty route. |
| [`85f534df`](https://github.com/InukaAsith/TwinDesk/commit/85f534dfcf2e2a05cf0c901c0b98fab54cb543e7) Inuka Asith | Adapted. Retain speaker volume before playback and respect an explicitly empty route. |
| [`d498529f`](https://github.com/InukaAsith/TwinDesk/commit/d498529f714a11d2bfed7db98445dbeac351897c) Inuka Asith | Adapted. Protect cross-queue iOS Link and Peer values with Locked, including fork session and network fields. Omit ANCS UI. |
| [`84443e3e`](https://github.com/InukaAsith/TwinDesk/commit/84443e3e5668a1c6fdaf466008ee05b079aa0ed2) Nabeel CA | Adapted. Follow actual IME visibility for the Android viewer keyboard button, including floating keyboards. Keep the older inset fallback. |
| [`dbfdb7e3`](https://github.com/InukaAsith/TwinDesk/commit/dbfdb7e3bf7f571916720f0296118f668e110cce) Inuka Asith | Adapted. Follow actual IME visibility for the Android viewer keyboard button, including floating keyboards. Keep the older inset fallback. |
| [`e82a7246`](https://github.com/InukaAsith/TwinDesk/commit/e82a7246534244ba7c2200f1e2d8decaaf3d5039) m2kyungmin | Adapted. Start the Direct and Mesh silence interval at cursor crossing, including on an idle link. |
| [`0325f771`](https://github.com/InukaAsith/TwinDesk/commit/0325f771a7970a26432114edfd21762afb726174) Inuka Asith | Adapted. Start the Direct and Mesh silence interval at cursor crossing, including on an idle link. |
| [`b3b5cdd2`](https://github.com/InukaAsith/TwinDesk/commit/b3b5cdd2257e102bd9675fc1c1de85e98e246729) m2kyungmin | Adapted. Measure silence with a monotonic clock. Use changes to lastRx as evidence of activity. |
| [`a5b167d6`](https://github.com/InukaAsith/TwinDesk/commit/a5b167d64dc39459de0a0838f6747f9328485e56) Inuka Asith | Adapted. Measure silence with a monotonic clock. Use changes to lastRx as evidence of activity. |
| [`494d163a`](https://github.com/InukaAsith/TwinDesk/commit/494d163a5dc060c339847582cd7dc60070d2ba40) nullifyr | Adapted. Preserve fractional Mac wheel steps at 1× and discard carry between driving sessions. |
| [`740a1adf`](https://github.com/InukaAsith/TwinDesk/commit/740a1adf8a4ccf5faca2624fbc0f18e56b65faa6) nullifyr | Adapted. Preserve fractional Mac wheel steps at 1× and discard carry between driving sessions. |
| [`6e9065bf`](https://github.com/InukaAsith/TwinDesk/commit/6e9065bf2bc967ba3fb440e9427429b3f8a46aa7) Inuka Asith | Adapted. Preserve fractional Mac wheel steps at 1× and discard carry between driving sessions. |
| [`d919f222`](https://github.com/InukaAsith/TwinDesk/commit/d919f2220cf264146f46f0e3ef0f8717e314b8e2) berce | Adapted. Keep the Mac media watcher subscribable after activation. Retain the fork’s guarded any-app call pause and resume. |
| [`b59ee712`](https://github.com/InukaAsith/TwinDesk/commit/b59ee71272827f0914d5fcd864cc27d40169d537) Inuka Asith | Adapted. Keep the Mac media watcher subscribable after activation. Retain the fork’s guarded any-app call pause and resume. |
| [`02c0afa5`](https://github.com/InukaAsith/TwinDesk/commit/02c0afa5c28d5c4dba7b433c4f6f461bff17c523) Inuka Asith | Adapted. Stack Overview actions and facts by card width in the Mac shell. |
| [`e8e15be3`](https://github.com/InukaAsith/TwinDesk/commit/e8e15be34440d220e0511689f1e4e5ee7ecac378) Inuka Asith | Adapted. Distinguish remote Caps Lock tap and hold when it switches input sources. Cancel the hold on release-all. |
| [`0648d477`](https://github.com/InukaAsith/TwinDesk/commit/0648d477e9216527d3e4269a2e3ceaf329f57e11) Inuka Asith | Adapted. Show effective file receivers. Report unanswered Drop neighbors per live socket after a grace period without guessing their settings. Use existing locales. |
| [`6598df2b`](https://github.com/InukaAsith/TwinDesk/commit/6598df2bc1ef078623dae59ef9ba8d1261db5233) Inuka Asith | Adapted. Wait for both Mesh endpoints to agree on the surviving socket before testing Disconnect. |
| [`cb88ca9a`](https://github.com/InukaAsith/TwinDesk/commit/cb88ca9a1a461ece08cc41abf452861b467fb3b9) Inuka Asith | Adapted. Add the iOS background clipboard Shortcut with session-bound sends and an iPhone Back Tap test showing the shortcut result. |

### Deferred / Skipped with reason

- Deferred `88eeca24` (Android unlock) for separate PIN, wake and virtual-display review. Deferred `1190f554` and the full iPhone ANCS stack because the new pairing completion path requires Bluetooth bonding.
- Deferred `d3cc90d1` (`2cb79618`, `20c7cc61`, `514e7382`) and `9afc7cea` (`02a843c2`, `5f896828`). Thunderbolt discovery and resume, and macOS scroll capture across two taps, need physical validation alongside the fork’s network and native input paths.
- Skipped `c67a4361`, `6139aba4` (`d599fd69`) and `c8dbdcdf` (`75ff19a0`). The fork already uses live LAN discovery and per-device cursor state, and has no matching SMS link parser.
- Deferred Plugins and Automations, Phone hop and bridge, new pairing and sync paths, and broader media and TV integrations. They change permission, transport or ownership rules.
- Skipped Aether and its iPad Home layout (`1b9cf46d`) to preserve the fork’s adaptive panes. Deferred new locale packs including Arabic RTL, French and Indonesian for separate translation and layout checks.
- Skipped Windows/Linux host changes and upstream distribution work, including the update banner (`fe9a774e`), AltStore, release notes, versions and README downloads.

<details>
<summary>Individual decisions and author credits for the remaining 555 commits</summary>

**Deferred unpaired QR file transport pending consent review.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`b2b81170`](https://github.com/InukaAsith/TwinDesk/commit/b2b81170751277be74f3c0ada3c9f38d99a346aa) Inuka Asith | Deferred |

**Skipped upstream onboarding, navigation and Home changes tied to a different shell.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`42fb211d`](https://github.com/InukaAsith/TwinDesk/commit/42fb211d9de18cb7942ac976636fdd9141b5e294) Inuka Asith | Skipped |
| [`10043439`](https://github.com/InukaAsith/TwinDesk/commit/100434394f6740c200fc1f88b385e0f10cad5e7e) Inuka Asith | Skipped |
| [`b516a9f6`](https://github.com/InukaAsith/TwinDesk/commit/b516a9f643536569179d0e6845d8f012a0cc476a) Inuka Asith | Skipped |
| [`1b607552`](https://github.com/InukaAsith/TwinDesk/commit/1b60755296a49b2596fc92b63f2d715a59fd7287) Inuka Asith | Skipped |
| [`ae9d9747`](https://github.com/InukaAsith/TwinDesk/commit/ae9d9747152677d07ab02827c84e3d6d75bc8573) Inuka Asith | Skipped |
| [`09622123`](https://github.com/InukaAsith/TwinDesk/commit/09622123844702c995e0077140172a62314e5a05) Inuka Asith | Skipped |
| [`b292955b`](https://github.com/InukaAsith/TwinDesk/commit/b292955bc62bc93767811b488db8a406404852a2) Inuka Asith | Skipped |
| [`9963fed1`](https://github.com/InukaAsith/TwinDesk/commit/9963fed139f1551cabdc42421560a58b99ae92c6) Inuka Asith | Skipped |
| [`b492fe35`](https://github.com/InukaAsith/TwinDesk/commit/b492fe35db29873ad40c784429932ecf2718d174) Inuka Asith | Skipped |
| [`0b9f724e`](https://github.com/InukaAsith/TwinDesk/commit/0b9f724e653ff7abdb3c3951b40ebf89d6ad923b) Inuka Asith | Skipped |
| [`792dce60`](https://github.com/InukaAsith/TwinDesk/commit/792dce60c12197809064d6e058d4bfc1d1ef1dd8) Inuka Asith | Skipped |
| [`6814ebe2`](https://github.com/InukaAsith/TwinDesk/commit/6814ebe27ff1e346eee9e08ba98e983278ca069b) Inuka Asith | Skipped |
| [`b68d4779`](https://github.com/InukaAsith/TwinDesk/commit/b68d4779dc0ea1c8753b2004d6d55fa938aeac88) Inuka Asith | Skipped |
| [`3401a051`](https://github.com/InukaAsith/TwinDesk/commit/3401a051b5e7c1c076926fed28da5fcd71ca07f1) Inuka Asith | Skipped |
| [`b75c7e40`](https://github.com/InukaAsith/TwinDesk/commit/b75c7e4074d5a687397ef6296f44dfb064568d19) Inuka Asith | Skipped |
| [`cf13e35b`](https://github.com/InukaAsith/TwinDesk/commit/cf13e35bab9861ecb22bb3446239cef7f76c2a1a) Inuka Asith | Skipped |
| [`520dff00`](https://github.com/InukaAsith/TwinDesk/commit/520dff00a8a55b01eea9525233612459c153d804) Inuka Asith | Skipped |
| [`3ab6491b`](https://github.com/InukaAsith/TwinDesk/commit/3ab6491bcbc44bfcf588589d5a2d71dde09c7a30) Inuka Asith | Skipped |
| [`1ca99d97`](https://github.com/InukaAsith/TwinDesk/commit/1ca99d97b1942f3acc50a93ce306af3279cd3bcd) Inuka Asith | Skipped |
| [`4c1e962f`](https://github.com/InukaAsith/TwinDesk/commit/4c1e962f69df19a1b5052b2228a35872414460f1) Inuka Asith | Skipped |
| [`dc33ae41`](https://github.com/InukaAsith/TwinDesk/commit/dc33ae41f59745a15a09730893fe0d5e82148d57) Inuka Asith | Skipped |
| [`72e922e3`](https://github.com/InukaAsith/TwinDesk/commit/72e922e3f09664d789041cd916c17a8df62cc11d) Inuka Asith | Skipped |
| [`b2150861`](https://github.com/InukaAsith/TwinDesk/commit/b215086161cef5a020b19fbb93fae63c06ea7da4) Inuka Asith | Skipped |
| [`421100dc`](https://github.com/InukaAsith/TwinDesk/commit/421100dcdfc0e81b7a09f910fd221370e05c0c57) Inuka Asith | Skipped |
| [`b9ad9b63`](https://github.com/InukaAsith/TwinDesk/commit/b9ad9b63d21b6282d84ddb73c43707fbe5390edc) berce | Skipped |
| [`b11247b4`](https://github.com/InukaAsith/TwinDesk/commit/b11247b4dce85a6945d258fa994dff3af2861b35) Inuka Asith | Skipped |
| [`9b772e15`](https://github.com/InukaAsith/TwinDesk/commit/9b772e1504260378f9f38e08421485c772ade2fb) Inuka Asith | Skipped |

**Deferred computer app launching and control pending permission design.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`62f25272`](https://github.com/InukaAsith/TwinDesk/commit/62f252721768472f6d99af9155c4a6d941deaa1d) Inuka Asith | Deferred |
| [`0795bc71`](https://github.com/InukaAsith/TwinDesk/commit/0795bc71b686f7f2cb34586be12d3f3f730e6ccd) Inuka Asith | Deferred |
| [`1ce2f719`](https://github.com/InukaAsith/TwinDesk/commit/1ce2f7199958de5ba461d6c2d0c43e2f7db8a3f9) Inuka Asith | Deferred |
| [`260ee076`](https://github.com/InukaAsith/TwinDesk/commit/260ee0763c9a3180d002d3c3e58bf53be5219afb) Inuka Asith | Deferred |
| [`b98d509d`](https://github.com/InukaAsith/TwinDesk/commit/b98d509d5c64df354af13f199e8eb543b5a8172c) Inuka Asith | Deferred |

**skipped: Windows/Linux Num Lock restoration. Mac has no Num Lock and the return change targets retired hosts.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`6269a2e5`](https://github.com/InukaAsith/TwinDesk/commit/6269a2e5526a05e331b0d1d6de1982cc7180513d) Velesey | skipped: Windows/Linux |
| [`4a366167`](https://github.com/InukaAsith/TwinDesk/commit/4a366167cfe3577fb1d92f0fecc6d2dea8a3cb92) Inuka Asith | skipped: Windows/Linux |

**skipped: Windows/Linux**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`34704117`](https://github.com/InukaAsith/TwinDesk/commit/347041172bbe291ddb7e2121b8e3875709fabc71) sandikodev | skipped: Windows/Linux |
| [`c7ddd511`](https://github.com/InukaAsith/TwinDesk/commit/c7ddd5114fd08322aebab578a077d4d54a4fd95b) sandikodev | skipped: Windows/Linux |
| [`85ea6dc3`](https://github.com/InukaAsith/TwinDesk/commit/85ea6dc39e13569fe5795b9bc7dbae232374dfb4) Inuka Asith | skipped: Windows/Linux |
| [`15c096d2`](https://github.com/InukaAsith/TwinDesk/commit/15c096d2a37d8078c69dbb718b568d65302a6c52) sandikodev | skipped: Windows/Linux |
| [`2168551a`](https://github.com/InukaAsith/TwinDesk/commit/2168551a479702fc66b6b962181d631d70cc21a2) sandikodev | skipped: Windows/Linux |
| [`813ec123`](https://github.com/InukaAsith/TwinDesk/commit/813ec123963edd00fe0af577555dd5b74efae2da) Inuka Asith | skipped: Windows/Linux |
| [`1e769924`](https://github.com/InukaAsith/TwinDesk/commit/1e769924553733b72b335058afdaf74e4858e0e0) sandikodev | skipped: Windows/Linux |
| [`a122fdb0`](https://github.com/InukaAsith/TwinDesk/commit/a122fdb0dbc3ad6eebe7f8f1a9462e24e82848af) sandikodev | skipped: Windows/Linux |
| [`3c12aff4`](https://github.com/InukaAsith/TwinDesk/commit/3c12aff4cd94d1f3ebf4c9c97c33e714eedf21c4) Inuka Asith | skipped: Windows/Linux |
| [`029313f8`](https://github.com/InukaAsith/TwinDesk/commit/029313f8c2258baaeb65bb505bf0fd5eab736695) sandikodev | skipped: Windows/Linux |
| [`8a0b9a30`](https://github.com/InukaAsith/TwinDesk/commit/8a0b9a305bd2c6ce9bc45f064ac8613d956921e0) sandikodev | skipped: Windows/Linux |
| [`770335c8`](https://github.com/InukaAsith/TwinDesk/commit/770335c8764297744f395ecd2ff81c33d30c036a) Inuka Asith | skipped: Windows/Linux |
| [`b9a4575d`](https://github.com/InukaAsith/TwinDesk/commit/b9a4575d444bc0d4adc2f44567fa7f7ab6a039c8) Oedoeyy | skipped: Windows/Linux |
| [`f86ac969`](https://github.com/InukaAsith/TwinDesk/commit/f86ac96951207edcfb6b4eae89dcdc07f44bbfb9) Inuka Asith | skipped: Windows/Linux |
| [`de742fed`](https://github.com/InukaAsith/TwinDesk/commit/de742fed42c5641508cb786d8b7a59ccebcdfc09) sandikodev | skipped: Windows/Linux |
| [`95f43fce`](https://github.com/InukaAsith/TwinDesk/commit/95f43fcebf89d134d63bd83a5f6cc555a060d428) sandikodev | skipped: Windows/Linux |
| [`304c52f0`](https://github.com/InukaAsith/TwinDesk/commit/304c52f092c48357f7aa71f714becf5b12eed328) sandikodev | skipped: Windows/Linux |
| [`51d45b9d`](https://github.com/InukaAsith/TwinDesk/commit/51d45b9d78a16efac032a392b13333b85db48c54) Inuka Asith | skipped: Windows/Linux |
| [`d69362ff`](https://github.com/InukaAsith/TwinDesk/commit/d69362ffb5099df50a4c09129a4086bba14813e6) sandikodev | skipped: Windows/Linux |
| [`bfa6937d`](https://github.com/InukaAsith/TwinDesk/commit/bfa6937de08c988163518998a4de6969d1074ca3) sandikodev | skipped: Windows/Linux |
| [`433d7e3e`](https://github.com/InukaAsith/TwinDesk/commit/433d7e3ed48b42f828f38a9291aa431cf61e73ba) Inuka Asith | skipped: Windows/Linux |
| [`5e516e32`](https://github.com/InukaAsith/TwinDesk/commit/5e516e323b49d529d3702a1129882b79755a3c73) Inuka Asith | skipped: Windows/Linux |
| [`b4241a76`](https://github.com/InukaAsith/TwinDesk/commit/b4241a76234436bf6fc5e52e7c535b3197d459a8) Inuka Asith | skipped: Windows/Linux |
| [`17076216`](https://github.com/InukaAsith/TwinDesk/commit/17076216fab59eb192f0de4e770e3f05cf6b8d90) Ricardo Ortega Magaña | skipped: Windows/Linux |
| [`9e531cd9`](https://github.com/InukaAsith/TwinDesk/commit/9e531cd9537538ceb51a67ebd4e84ac2d73ef6d4) Inuka Asith | skipped: Windows/Linux |
| [`5df8d1a6`](https://github.com/InukaAsith/TwinDesk/commit/5df8d1a6111a0be7007214911340ddbb396cc903) shishir-katakam | skipped: Windows/Linux |
| [`d92ea861`](https://github.com/InukaAsith/TwinDesk/commit/d92ea86185d35f53587b59e50b20c969d97c9003) Inuka Asith | skipped: Windows/Linux |
| [`ace59183`](https://github.com/InukaAsith/TwinDesk/commit/ace59183c0a0e91c7ae0526a3641fbae05883d42) DavidGao520 | skipped: Windows/Linux |
| [`5b211ba6`](https://github.com/InukaAsith/TwinDesk/commit/5b211ba60717846c0c424018b3e0595ee4e402fa) Inuka Asith | skipped: Windows/Linux |
| [`b4762447`](https://github.com/InukaAsith/TwinDesk/commit/b47624473ee1c0aa70d2745ce673cf67f189327b) Inuka Asith | skipped: Windows/Linux |
| [`dfa05a43`](https://github.com/InukaAsith/TwinDesk/commit/dfa05a43a559d3e672fa6939ab1fa991989587ef) Inuka Asith | skipped: Windows/Linux |
| [`6b898a60`](https://github.com/InukaAsith/TwinDesk/commit/6b898a609aedd7dec0698d1d8cb943b2bd8c242b) Inuka Asith | skipped: Windows/Linux |
| [`896b3fd0`](https://github.com/InukaAsith/TwinDesk/commit/896b3fd0b26977e6f6f30afb92e77444aaebea43) Inuka Asith | skipped: Windows/Linux |
| [`cb765dfe`](https://github.com/InukaAsith/TwinDesk/commit/cb765dfe1eff9e6c01d264903f4f7a018007025c) Inuka Asith | skipped: Windows/Linux |
| [`98f99033`](https://github.com/InukaAsith/TwinDesk/commit/98f99033c0635e7b38b712092d8c2e3453e424ec) Inuka Asith | skipped: Windows/Linux |
| [`450b5d1b`](https://github.com/InukaAsith/TwinDesk/commit/450b5d1b98ce4cbc5429dab1603fa494456d0450) Ricardo Ortega Magaña | skipped: Windows/Linux |
| [`27fc4056`](https://github.com/InukaAsith/TwinDesk/commit/27fc40569f926ad7de9632cda7005da569412209) WangWeiLi | skipped: Windows/Linux |
| [`bd0a1b6e`](https://github.com/InukaAsith/TwinDesk/commit/bd0a1b6ed3dab9fc7b1ae11a8bc8c154671e069e) Inuka Asith | skipped: Windows/Linux |
| [`76f81e52`](https://github.com/InukaAsith/TwinDesk/commit/76f81e52d3f56b844f5386c59c02a0c04b352f04) Rishabh Sharma | skipped: Windows/Linux |
| [`ad919770`](https://github.com/InukaAsith/TwinDesk/commit/ad919770dd9e2cc380c77020644749282db22467) Inuka Asith | skipped: Windows/Linux |
| [`614537c9`](https://github.com/InukaAsith/TwinDesk/commit/614537c9e1d0be4bd1a3510afb884d3720b58d5b) Oedoeyy | skipped: Windows/Linux |
| [`fefda1e2`](https://github.com/InukaAsith/TwinDesk/commit/fefda1e21ca90d9fc80fe248f52c4801c51bba98) Inuka Asith | skipped: Windows/Linux |
| [`66662ff7`](https://github.com/InukaAsith/TwinDesk/commit/66662ff7469be75d8c7a4b63a73f59651cfadcb2) Rishabh Sharma | skipped: Windows/Linux |
| [`6b89255e`](https://github.com/InukaAsith/TwinDesk/commit/6b89255ea53cb4cd6cfe3dcba0945d1c4d0b4921) Inuka Asith | skipped: Windows/Linux |
| [`47bade73`](https://github.com/InukaAsith/TwinDesk/commit/47bade739e663eb37f7989814ac85d80ac601a25) Alamgir Sardar | skipped: Windows/Linux |
| [`a4eefeab`](https://github.com/InukaAsith/TwinDesk/commit/a4eefeab011201b2df03c5eb35b65fa291f9d4b0) Inuka Asith | skipped: Windows/Linux |
| [`9ecdc8ff`](https://github.com/InukaAsith/TwinDesk/commit/9ecdc8ffa5d6f4ac74cbe7e879a8b97a30a6314d) WangWeiLi | skipped: Windows/Linux |
| [`4ba77a04`](https://github.com/InukaAsith/TwinDesk/commit/4ba77a0464cba2728bbb3890be539ac4f6029c4b) WangWeiLi | skipped: Windows/Linux |
| [`d0c48219`](https://github.com/InukaAsith/TwinDesk/commit/d0c482197caee916c153c5d75b16e4251f4645de) WangWeiLi | skipped: Windows/Linux |
| [`562dd4c1`](https://github.com/InukaAsith/TwinDesk/commit/562dd4c1f81fbdd287e1648c7820e595691d4ec7) WangWeiLi | skipped: Windows/Linux |
| [`129f7ff0`](https://github.com/InukaAsith/TwinDesk/commit/129f7ff0233bb98abd7e6f705e8c1e1b80475dbc) WangWeiLi | skipped: Windows/Linux |
| [`e23a8719`](https://github.com/InukaAsith/TwinDesk/commit/e23a87199bac00abbdb38e3b63d4ff5d8e1f4d6f) WangWeiLi | skipped: Windows/Linux |
| [`fccfc6c0`](https://github.com/InukaAsith/TwinDesk/commit/fccfc6c0a50758a721b4b398a5864eceed4fd06e) WangWeiLi | skipped: Windows/Linux |
| [`467421da`](https://github.com/InukaAsith/TwinDesk/commit/467421daa6af6bcff638aaf261dc2967215567f2) WangWeiLi | skipped: Windows/Linux |
| [`12644036`](https://github.com/InukaAsith/TwinDesk/commit/126440360668b3067453a73fcd4a3eca54d13599) WangWeiLi | skipped: Windows/Linux |
| [`cfdc187d`](https://github.com/InukaAsith/TwinDesk/commit/cfdc187dd9bcf4afc8fd8016bb21894c8b020dea) Inuka Asith | skipped: Windows/Linux |
| [`b7929f1d`](https://github.com/InukaAsith/TwinDesk/commit/b7929f1d4f05b0dee536eb633aaa77f4af28c3fa) DavidGao520 | skipped: Windows/Linux |
| [`5600ae09`](https://github.com/InukaAsith/TwinDesk/commit/5600ae092fddd368c789d89b606b8918288663a0) Inuka Asith | skipped: Windows/Linux |
| [`fa482657`](https://github.com/InukaAsith/TwinDesk/commit/fa4826573e04b0d6b4e2529c2e6c2e9df70c635a) Alamgir Sardar | skipped: Windows/Linux |
| [`5e6a2b8f`](https://github.com/InukaAsith/TwinDesk/commit/5e6a2b8f7b175d41251beb8b7038b162375e847a) Alamgir Sardar | skipped: Windows/Linux |
| [`b6858f59`](https://github.com/InukaAsith/TwinDesk/commit/b6858f598a402f5250e3b2001acc6bab9e1bb3ca) Inuka Asith | skipped: Windows/Linux |
| [`b89c81f7`](https://github.com/InukaAsith/TwinDesk/commit/b89c81f7ae73f257aa6134945f0d5d65d31ab0b1) Alamgir Sardar | skipped: Windows/Linux |
| [`e9a799dc`](https://github.com/InukaAsith/TwinDesk/commit/e9a799dcb84822dc08182fb4e8f88fa32894da56) Inuka Asith | skipped: Windows/Linux |
| [`91e38571`](https://github.com/InukaAsith/TwinDesk/commit/91e385714e1f51d53b0e4117ba42328f55a6b2d8) WangWeiLi | skipped: Windows/Linux |
| [`48b028e1`](https://github.com/InukaAsith/TwinDesk/commit/48b028e1eef5e1bfa47e9f8ec9744ae6638fe4ee) WangWeiLi | skipped: Windows/Linux |
| [`f082953f`](https://github.com/InukaAsith/TwinDesk/commit/f082953f64fa12a9a666561f02594dc92126b606) WangWeiLi | skipped: Windows/Linux |
| [`d1f262a6`](https://github.com/InukaAsith/TwinDesk/commit/d1f262a63d611e9b70437293940f47ad2db46283) Inuka Asith | skipped: Windows/Linux |
| [`44a9a905`](https://github.com/InukaAsith/TwinDesk/commit/44a9a90588a32200026c3f5ecdd9a310ba83d0dc) Inuka Asith | skipped: Windows/Linux |
| [`b3319d78`](https://github.com/InukaAsith/TwinDesk/commit/b3319d78078734423beb69a0c512f005c09a4945) Inuka Asith | skipped: Windows/Linux |
| [`9094f407`](https://github.com/InukaAsith/TwinDesk/commit/9094f407442a2dadbff05d2835448b95ede5a4a5) Inuka Asith | skipped: Windows/Linux |
| [`1e61d792`](https://github.com/InukaAsith/TwinDesk/commit/1e61d79217adb4f99f51cf7f5c95734f310a215d) Nabeel CA | skipped: Windows/Linux |
| [`72cdee12`](https://github.com/InukaAsith/TwinDesk/commit/72cdee12b301f394c4be33d72ed6c7243f1e38ac) Inuka Asith | skipped: Windows/Linux |
| [`fbb9f1c8`](https://github.com/InukaAsith/TwinDesk/commit/fbb9f1c83a5cf87ffa6313061c9c2447b33888ea) Ricardo Ortega Magaña | skipped: Windows/Linux |
| [`6fc4f952`](https://github.com/InukaAsith/TwinDesk/commit/6fc4f9529f7c840d060b76e47c360aadf252d6eb) Inuka Asith | skipped: Windows/Linux |
| [`e360d8d1`](https://github.com/InukaAsith/TwinDesk/commit/e360d8d17636f4aa61832c5de0691e0a762bc9a9) icariantk | skipped: Windows/Linux |
| [`9ed7b988`](https://github.com/InukaAsith/TwinDesk/commit/9ed7b9881655ce62c0c4b3549f5055862df7a89e) Inuka Asith | skipped: Windows/Linux |
| [`9b309eaf`](https://github.com/InukaAsith/TwinDesk/commit/9b309eafb13bf0a167a937058d35172578d8e044) icariantk | skipped: Windows/Linux |
| [`0c421e41`](https://github.com/InukaAsith/TwinDesk/commit/0c421e41178e1eace8e4bce224fbeae23f50d975) Inuka Asith | skipped: Windows/Linux |
| [`9745fa71`](https://github.com/InukaAsith/TwinDesk/commit/9745fa71dbdbd4a9c5319a79ef1cce323aa2f345) WangWeiLi | skipped: Windows/Linux |
| [`f40179e3`](https://github.com/InukaAsith/TwinDesk/commit/f40179e3f7323498dd830138ae2561f105ae3ae4) Inuka Asith | skipped: Windows/Linux |
| [`9bd22304`](https://github.com/InukaAsith/TwinDesk/commit/9bd22304c8a71cbb726c907b18be1efef796987f) WangWeiLi | skipped: Windows/Linux |
| [`d010017a`](https://github.com/InukaAsith/TwinDesk/commit/d010017adace5859e0c2ff3d412e61061200d81e) Inuka Asith | skipped: Windows/Linux |
| [`b0dd054b`](https://github.com/InukaAsith/TwinDesk/commit/b0dd054b219395c4323487ecdecbc01d147ad95b) WangWeiLi | skipped: Windows/Linux |
| [`bcfe1782`](https://github.com/InukaAsith/TwinDesk/commit/bcfe178291692450309b9cd55549597e66d16edb) Inuka Asith | skipped: Windows/Linux |
| [`a16fb7e0`](https://github.com/InukaAsith/TwinDesk/commit/a16fb7e07538e07ec917afe4c0141d49bb2299a6) Inuka Asith | skipped: Windows/Linux |
| [`d3782f2a`](https://github.com/InukaAsith/TwinDesk/commit/d3782f2af86b9240fbe62b5c8a37786a2f210ac9) Inuka Asith | skipped: Windows/Linux |
| [`b67dd559`](https://github.com/InukaAsith/TwinDesk/commit/b67dd5595b97c9db7d83747bf75b80df861f507c) Inuka Asith | skipped: Windows/Linux |
| [`989c9873`](https://github.com/InukaAsith/TwinDesk/commit/989c9873c17678c84efb9dfdf5ee3176d0319f79) Inuka Asith | skipped: Windows/Linux |

**Deferred notification listener and capsule changes pending reconciliation with Android consent and sensitive notification handling.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`b5de2f2f`](https://github.com/InukaAsith/TwinDesk/commit/b5de2f2ff286944b445045604a47ea49c7f94100) sandikodev | Deferred |
| [`bee4a1ec`](https://github.com/InukaAsith/TwinDesk/commit/bee4a1ec2b94d90b2eeab20a0dc319ffb96159f4) sandikodev | Deferred |
| [`3d9535a0`](https://github.com/InukaAsith/TwinDesk/commit/3d9535a055a3c177aad49f8caed1ebff629ba8a6) Inuka Asith | Deferred |
| [`319ae353`](https://github.com/InukaAsith/TwinDesk/commit/319ae3530f6d5e1a74d6561f15d29b17307caad5) Inuka Asith | Deferred |

**Skipped remote automatic permission requests. Took only the already-granted guard in 15daeec5.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`ba89ccec`](https://github.com/InukaAsith/TwinDesk/commit/ba89ccec5fa25c42e4a7e22e70bd59ad304acfe0) sandikodev | Skipped |
| [`c1f7c4fc`](https://github.com/InukaAsith/TwinDesk/commit/c1f7c4fcc075639fa004465ed8ef184a4734faf1) sandikodev | Skipped |
| [`fae62a25`](https://github.com/InukaAsith/TwinDesk/commit/fae62a2537bbd4a03ff650cbc18a45f6f94711af) Inuka Asith | Skipped |

**Skipped changes to the absent androidfull module.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`15bf9f10`](https://github.com/InukaAsith/TwinDesk/commit/15bf9f107296ed85824129c430fa49b765f6d609) sandikodev | Skipped |
| [`91358928`](https://github.com/InukaAsith/TwinDesk/commit/91358928b4a57e2328f43de758e55851c9baa0a5) sandikodev | Skipped |
| [`96ca4a76`](https://github.com/InukaAsith/TwinDesk/commit/96ca4a7624c2d8f8283d794cd57c01a7b8e15d0e) Inuka Asith | Skipped |

**Deferred Mac input capture changes. Separate HID and session taps, gesture suppression and keyboard handling need native input and physical-device validation.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`135adb88`](https://github.com/InukaAsith/TwinDesk/commit/135adb88fab274e50ba8de3cb6e94675f01d51a3) Pengusto | Deferred |
| [`31615471`](https://github.com/InukaAsith/TwinDesk/commit/3161547187206b50e3886cb3c4e0903eeb416627) Pengusto | Deferred |
| [`afb1b4f9`](https://github.com/InukaAsith/TwinDesk/commit/afb1b4f96ebe7dffead87a220ff68cc350680fe2) Pengusto | Deferred |
| [`80670a7b`](https://github.com/InukaAsith/TwinDesk/commit/80670a7b5bcf098a9d6b06643f399cbdaf8f530f) Pengusto | Deferred |
| [`aff78510`](https://github.com/InukaAsith/TwinDesk/commit/aff78510238e00f10d1e49c0308bcb70585a7f77) Inuka Asith | Deferred |
| [`5daa8fd6`](https://github.com/InukaAsith/TwinDesk/commit/5daa8fd60bf4498d28398cb35c7928bfcafe8c0a) Alex Hughes | Deferred |
| [`697712a3`](https://github.com/InukaAsith/TwinDesk/commit/697712a366672ece91f65528e661e3cdb3aa6e99) Inuka Asith | Deferred |
| [`c5746c46`](https://github.com/InukaAsith/TwinDesk/commit/c5746c4694766c7a1635710c5c8d8e744f01a0a0) Inuka Asith | Deferred |
| [`6d5505a1`](https://github.com/InukaAsith/TwinDesk/commit/6d5505a153680a1216ed07e48a108f3585e6cd62) Rishabh Sharma | Deferred |
| [`d8701a49`](https://github.com/InukaAsith/TwinDesk/commit/d8701a4928a932988e198801528911de9c323a6f) Inuka Asith | Deferred |
| [`02a843c2`](https://github.com/InukaAsith/TwinDesk/commit/02a843c2f86c552d73486a3572adb10f5fadd91e) nullifyr | Deferred |
| [`5f896828`](https://github.com/InukaAsith/TwinDesk/commit/5f89682803c813b92c9110d39f86c6cf0053d951) nullifyr | Deferred |
| [`9afc7cea`](https://github.com/InukaAsith/TwinDesk/commit/9afc7cea96456c36dc0e2c605caf423209214cd1) Inuka Asith | Deferred |

**Deferred monitor anchoring and map persistence changes pending portal migration tests.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`be03fc98`](https://github.com/InukaAsith/TwinDesk/commit/be03fc98820f46341c86e364e6e739af461161f1) Ricardo Ortega Magaña | Deferred |
| [`834ced22`](https://github.com/InukaAsith/TwinDesk/commit/834ced22d0ee1116fdf4ffdac9f7ae8f7b2eae1d) Inuka Asith | Deferred |
| [`4718688b`](https://github.com/InukaAsith/TwinDesk/commit/4718688b7a66f05aa09e9903beeabbde8d21994d) Pengusto | Deferred |
| [`47f50c26`](https://github.com/InukaAsith/TwinDesk/commit/47f50c26d51bc1c93e5f1dc6b5a556572a6d571a) Pengusto | Deferred |
| [`82d988e9`](https://github.com/InukaAsith/TwinDesk/commit/82d988e95af7fa7aa122675d3ed957e9ce3a6c68) Inuka Asith | Deferred |
| [`96932d7f`](https://github.com/InukaAsith/TwinDesk/commit/96932d7fbfe29c52d0a5ab5ceb6f88ed669e46ae) Pengusto | Deferred |
| [`2ca4e232`](https://github.com/InukaAsith/TwinDesk/commit/2ca4e2327be1d686932325935160d7a888ce2767) Inuka Asith | Deferred |
| [`9dcf427a`](https://github.com/InukaAsith/TwinDesk/commit/9dcf427ae57bd7c37821a38043b97cbd73e329d1) Inuka Asith | Deferred |

**Deferred locale packs and associated catalog changes, including Arabic RTL, French, Indonesian, Italian, Sinhala, Polish and Ukrainian. Punjabi already ships. Keep fork translations and validate each new locale separately.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`3a9e5c3b`](https://github.com/InukaAsith/TwinDesk/commit/3a9e5c3b6471f0ac48753dcf2ace9c69ec8a2b1e) Claude | Deferred |
| [`6241b873`](https://github.com/InukaAsith/TwinDesk/commit/6241b873404e44aa000c008483119e88f07be4d6) Inuka Asith | Deferred |
| [`b05beb1b`](https://github.com/InukaAsith/TwinDesk/commit/b05beb1b746d020305661f610c6020c38db39e61) Yallah Habibi | Deferred |
| [`a3994f4e`](https://github.com/InukaAsith/TwinDesk/commit/a3994f4ec1fd16d8b69d1ee3cec19f36dfb747c9) Yallah Habibi | Deferred |
| [`960a2e04`](https://github.com/InukaAsith/TwinDesk/commit/960a2e04dbb17c54c01d3a7821375bce00f2810d) Yallah Habibi | Deferred |
| [`c3f1d4db`](https://github.com/InukaAsith/TwinDesk/commit/c3f1d4dbeb6cfd61381e4740af483ccf59f81e6e) Yallah Habibi | Deferred |
| [`df332747`](https://github.com/InukaAsith/TwinDesk/commit/df332747e4ebf9beb67e8e179945747e41a90bbf) Yallah Habibi | Deferred |
| [`804f1e5b`](https://github.com/InukaAsith/TwinDesk/commit/804f1e5b0609753f264e9a52c8ac842d793d45fa) Yallah Habibi | Deferred |
| [`6b6a262a`](https://github.com/InukaAsith/TwinDesk/commit/6b6a262a1538280b298de634194fcfbf5ac91c50) Yallah Habibi | Deferred |
| [`049321cb`](https://github.com/InukaAsith/TwinDesk/commit/049321cb957b15936dadd505477aeeeb09769bcd) Yallah Habibi | Deferred |
| [`a51a8685`](https://github.com/InukaAsith/TwinDesk/commit/a51a86859c4b2474b06884ee725d82413420322f) Yallah Habibi | Deferred |
| [`8a73fb45`](https://github.com/InukaAsith/TwinDesk/commit/8a73fb4532dc9f9789a558bda00c31a942a5071b) Yallah Habibi | Deferred |
| [`82a948c2`](https://github.com/InukaAsith/TwinDesk/commit/82a948c228beda2d2dea547b4b2aef3857dd6fca) Yallah Habibi | Deferred |
| [`fb99f39c`](https://github.com/InukaAsith/TwinDesk/commit/fb99f39c9351e457a740578932ea89139b18beb1) Yallah Habibi | Deferred |
| [`2fd34f01`](https://github.com/InukaAsith/TwinDesk/commit/2fd34f018a05f85792ba4d351925c4de7e2aab76) Yallah Habibi | Deferred |
| [`ba707ac4`](https://github.com/InukaAsith/TwinDesk/commit/ba707ac4cb7868d066e10aac18018748ea68ba77) Yallah Habibi | Deferred |
| [`9754182a`](https://github.com/InukaAsith/TwinDesk/commit/9754182a7886a96de23f91de84c3db8f41c75118) Yallah Habibi | Deferred |
| [`b16c24c2`](https://github.com/InukaAsith/TwinDesk/commit/b16c24c2cefc3ac31235a65bb4e386da48de0269) Yallah Habibi | Deferred |
| [`9e22f2c9`](https://github.com/InukaAsith/TwinDesk/commit/9e22f2c903292235883be0d5e75948d931fe5088) Yallah Habibi | Deferred |
| [`023faf72`](https://github.com/InukaAsith/TwinDesk/commit/023faf72df77569ce3c573da66735bde1ea685c6) Yallah Habibi | Deferred |
| [`08ee010a`](https://github.com/InukaAsith/TwinDesk/commit/08ee010ae712f958b39bde725e480de6cbb17090) Yallah Habibi | Deferred |
| [`fce8ffd7`](https://github.com/InukaAsith/TwinDesk/commit/fce8ffd77568fdfea932a84578429056f5c7cc04) Yallah Habibi | Deferred |
| [`c86c67b6`](https://github.com/InukaAsith/TwinDesk/commit/c86c67b6fa558db998da26dde798755eaab3a7b6) Yallah Habibi | Deferred |
| [`b81c5e0f`](https://github.com/InukaAsith/TwinDesk/commit/b81c5e0f83b041471712bc54badde2ff39f9b8a8) Yallah Habibi | Deferred |
| [`6ba459d7`](https://github.com/InukaAsith/TwinDesk/commit/6ba459d7f9d31e8725505d849aacec535c397409) Yallah Habibi | Deferred |
| [`a526b346`](https://github.com/InukaAsith/TwinDesk/commit/a526b346aab3821197a5e0bc84fe0be5a438d3b6) Yallah Habibi | Deferred |
| [`6e327a86`](https://github.com/InukaAsith/TwinDesk/commit/6e327a8667a3c98f6fb7f795ebe45cae18687638) Yallah Habibi | Deferred |
| [`e51187e3`](https://github.com/InukaAsith/TwinDesk/commit/e51187e32d0128d45932b7b569e0d4f136be2e39) Yallah Habibi | Deferred |
| [`0c206d7c`](https://github.com/InukaAsith/TwinDesk/commit/0c206d7c1f700a1425e25399927ed4cdd3faecf4) Yallah Habibi | Deferred |
| [`60d3f53d`](https://github.com/InukaAsith/TwinDesk/commit/60d3f53de13fe5d4a78ac30bac59d7a1e9fe4ba3) Yallah Habibi | Deferred |
| [`52c778c2`](https://github.com/InukaAsith/TwinDesk/commit/52c778c21c0e6ef818f683c3b3a75dadbab73c40) Yallah Habibi | Deferred |
| [`10027bd7`](https://github.com/InukaAsith/TwinDesk/commit/10027bd77d7c190c3c892ddcc02e9ae48983d508) Inuka Asith | Deferred |
| [`44f9abbc`](https://github.com/InukaAsith/TwinDesk/commit/44f9abbc7fc8a4c14737204f99812d6a1a05bc66) Inuka Asith | Deferred |
| [`a8e102ce`](https://github.com/InukaAsith/TwinDesk/commit/a8e102ce3b01babe83ce2cb4eac91ddc7f234d8c) albanobattistella | Deferred |
| [`b20a294c`](https://github.com/InukaAsith/TwinDesk/commit/b20a294cc5be5ad6351d9cf5477f63ed106edec4) albanobattistella | Deferred |
| [`778a54c2`](https://github.com/InukaAsith/TwinDesk/commit/778a54c27f6193bcf96ce8406a079215ab313de3) Inuka Asith | Deferred |
| [`f75ef5ce`](https://github.com/InukaAsith/TwinDesk/commit/f75ef5ce87d5e4db64b61899709239e560f1ce9c) Inuka Asith | Deferred |
| [`c7be2dd2`](https://github.com/InukaAsith/TwinDesk/commit/c7be2dd24b8afe2d22f0bcda219f590a50cca0a3) Inuka Asith | Deferred |
| [`daede679`](https://github.com/InukaAsith/TwinDesk/commit/daede6798230f88304d486eb3f54810110c3fb25) Inuka Asith | Deferred |
| [`02f88847`](https://github.com/InukaAsith/TwinDesk/commit/02f88847fdcb378ec5af5d669721053643b418d2) Inuka Asith | Deferred |
| [`fba3de9d`](https://github.com/InukaAsith/TwinDesk/commit/fba3de9d5abe82614e2c50da016e1233d4d0ee4e) Inuka Asith | Deferred |
| [`611a0edd`](https://github.com/InukaAsith/TwinDesk/commit/611a0edd71c6f0402a6506d475605a8278feeb87) Inuka Asith | Deferred |
| [`2b30d30f`](https://github.com/InukaAsith/TwinDesk/commit/2b30d30f5dbceaed128b25f07d3391bc4a36207e) albanobattistella | Deferred |
| [`e5b53a5d`](https://github.com/InukaAsith/TwinDesk/commit/e5b53a5d3be177dcbb2745653bb10f933fc48062) Inuka Asith | Deferred |
| [`ba8dfd6b`](https://github.com/InukaAsith/TwinDesk/commit/ba8dfd6b41482b9d3285f7f9a6f1a060e6169272) Inuka Asith | Deferred |
| [`8e98003f`](https://github.com/InukaAsith/TwinDesk/commit/8e98003f54e13e06a496106f5529d3283c23a624) Inuka Asith | Deferred |
| [`03b42c0d`](https://github.com/InukaAsith/TwinDesk/commit/03b42c0dcf02fd9bb987485295ff228ef1e72113) Inuka Asith | Deferred |
| [`5856ccf1`](https://github.com/InukaAsith/TwinDesk/commit/5856ccf1a6a355ebbaf60acc944eb43e122732bc) Voron | Deferred |
| [`1a67a7b8`](https://github.com/InukaAsith/TwinDesk/commit/1a67a7b85999b54836a4d9ff13c49468bb1193da) Voron | Deferred |
| [`38370d16`](https://github.com/InukaAsith/TwinDesk/commit/38370d16295286840f6b4b30880d1d86dfd238c5) Voron | Deferred |
| [`59838440`](https://github.com/InukaAsith/TwinDesk/commit/598384405ed392b85ed327645714ead485add9eb) Voron | Deferred |
| [`f172ae38`](https://github.com/InukaAsith/TwinDesk/commit/f172ae3805d263ea16d6e22947c73de288f5dad0) Voron | Deferred |
| [`8241ab53`](https://github.com/InukaAsith/TwinDesk/commit/8241ab532e84a63650ec9fc9ff876a164365fbda) Voron | Deferred |
| [`206d4406`](https://github.com/InukaAsith/TwinDesk/commit/206d44065f7c8bad70f2a85716d509a03137ff1f) Voron | Deferred |
| [`1308b1ef`](https://github.com/InukaAsith/TwinDesk/commit/1308b1ef592294e7c41308b9548139ac57fef80c) Voron | Deferred |
| [`a8b4e65f`](https://github.com/InukaAsith/TwinDesk/commit/a8b4e65fc4223c745ff5b66a8038873072f8b459) Voron | Deferred |
| [`ad93e82a`](https://github.com/InukaAsith/TwinDesk/commit/ad93e82a1d5a0780db69248e9e3d59478e85e953) Voron | Deferred |
| [`761f26cf`](https://github.com/InukaAsith/TwinDesk/commit/761f26cfa15cefcf3c0c418623c82d0cab50c67f) Voron | Deferred |
| [`1550e4ef`](https://github.com/InukaAsith/TwinDesk/commit/1550e4efba2d20fe68bf5063d643fa270fa3a72f) Voron | Deferred |
| [`e8c4757d`](https://github.com/InukaAsith/TwinDesk/commit/e8c4757d44b6d663816a87c0e1ec65d2aedc5c1b) Voron | Deferred |
| [`79e772f3`](https://github.com/InukaAsith/TwinDesk/commit/79e772f339079d52062f1b45d81d573e0eb8377e) Voron | Deferred |
| [`60da9a40`](https://github.com/InukaAsith/TwinDesk/commit/60da9a40213ee83630ab99be1a50bef54a342860) Voron | Deferred |
| [`cf2513b5`](https://github.com/InukaAsith/TwinDesk/commit/cf2513b5e7d1640fc9495ee1648811e2d9d82b19) Voron | Deferred |
| [`d6b5da54`](https://github.com/InukaAsith/TwinDesk/commit/d6b5da547021e64febdefa9efd099cc42613083d) Voron | Deferred |
| [`b15e9a39`](https://github.com/InukaAsith/TwinDesk/commit/b15e9a391d3497e3b3b026dc3a07b5f0afb1d5e2) Voron | Deferred |
| [`37fb2237`](https://github.com/InukaAsith/TwinDesk/commit/37fb2237cb77432d3eb1a0600e7c6e797e711552) Voron | Deferred |
| [`c5f507c9`](https://github.com/InukaAsith/TwinDesk/commit/c5f507c9d92f6e78b5fea94269ab32a8f254c6eb) Voron | Deferred |
| [`827be55f`](https://github.com/InukaAsith/TwinDesk/commit/827be55f8ae5baf0cb49bd6a147c0f7d63484d06) Voron | Deferred |
| [`9411b9c1`](https://github.com/InukaAsith/TwinDesk/commit/9411b9c1e42ca6ea05cee80a6751a0042af0fab1) Voron | Deferred |
| [`557c7367`](https://github.com/InukaAsith/TwinDesk/commit/557c73678998b65c0b89374afb4983b20a4dc468) Voron | Deferred |
| [`29bee3c9`](https://github.com/InukaAsith/TwinDesk/commit/29bee3c99d52ffb55ca11e747f8c9bba3a2ce114) Voron | Deferred |
| [`6bfca4bf`](https://github.com/InukaAsith/TwinDesk/commit/6bfca4bf08c566b97d84fd215d74c881ad3bbf92) Voron | Deferred |
| [`e270d543`](https://github.com/InukaAsith/TwinDesk/commit/e270d543eaa247c42d96db61a60fad815f3d47b7) Voron | Deferred |
| [`1cf8138d`](https://github.com/InukaAsith/TwinDesk/commit/1cf8138d1696d275f5d0baee22827fe509746f5b) Voron | Deferred |
| [`978d6d7a`](https://github.com/InukaAsith/TwinDesk/commit/978d6d7a7b81deda20e989f2f34ba27c6aad780c) Voron | Deferred |
| [`e2198c38`](https://github.com/InukaAsith/TwinDesk/commit/e2198c388b51f00f03cceee8e65bef19c94547f8) Voron | Deferred |
| [`3050553d`](https://github.com/InukaAsith/TwinDesk/commit/3050553da54a980d2f472737b7af13d6058fbc92) Voron | Deferred |
| [`f43bc91c`](https://github.com/InukaAsith/TwinDesk/commit/f43bc91c2d9ec7e2e66c67d602fdb5f1b12fe07c) Voron | Deferred |
| [`7bfb7b27`](https://github.com/InukaAsith/TwinDesk/commit/7bfb7b27de336f81375c60ec0063046f1991e621) Voron | Deferred |
| [`eb2d3582`](https://github.com/InukaAsith/TwinDesk/commit/eb2d35825cc047fcdf2e1bd1c65557651bb256be) Voron | Deferred |
| [`1eea3b82`](https://github.com/InukaAsith/TwinDesk/commit/1eea3b82a6e991ff2f4c19ccc79864ccb64ce25b) Voron | Deferred |
| [`0cdd8914`](https://github.com/InukaAsith/TwinDesk/commit/0cdd8914bed61f7caa1aab88700a477e80ba66f9) Voron | Deferred |
| [`b8a5f2e1`](https://github.com/InukaAsith/TwinDesk/commit/b8a5f2e1f01c40610e7af8b4e9bb06e454b4542c) Voron | Deferred |
| [`57a16472`](https://github.com/InukaAsith/TwinDesk/commit/57a16472c3a5505cb1ec3bfc59618fa758d9479a) Voron | Deferred |
| [`ea07bbc3`](https://github.com/InukaAsith/TwinDesk/commit/ea07bbc3f62f91ce899cc47f2a7b88565da74b3b) Voron | Deferred |
| [`4e8887ad`](https://github.com/InukaAsith/TwinDesk/commit/4e8887ad9a61d6b227b312f3a1f8feb70926fa3e) Voron | Deferred |
| [`98302b3b`](https://github.com/InukaAsith/TwinDesk/commit/98302b3bb0a9cf356c46290829a66296c2e43194) Voron | Deferred |
| [`fd78b92c`](https://github.com/InukaAsith/TwinDesk/commit/fd78b92c4d05aa4ef0662710491366f2114b71f9) Voron | Deferred |
| [`0906a85a`](https://github.com/InukaAsith/TwinDesk/commit/0906a85a5b63575dcacf70b0a8310601cd9f8c82) Voron | Deferred |
| [`f4ac5286`](https://github.com/InukaAsith/TwinDesk/commit/f4ac5286747ef12d1357300309bfbdb7550c271e) Inuka Asith | Deferred |
| [`10849000`](https://github.com/InukaAsith/TwinDesk/commit/108490007d9b4d687a3691212736dce34ba192bc) Inuka Asith | Deferred |
| [`0f0eece0`](https://github.com/InukaAsith/TwinDesk/commit/0f0eece0652c586fb77cad1636cddd250748adae) Inuka Asith | Deferred |
| [`762c1b11`](https://github.com/InukaAsith/TwinDesk/commit/762c1b11520fbb8f32827d5bfa3ff0e937c30a30) Inuka Asith | Deferred |
| [`7921abd9`](https://github.com/InukaAsith/TwinDesk/commit/7921abd931e6262c41f0c30f2f6e6f16190a5dea) Inuka Asith | Deferred |
| [`da0b4249`](https://github.com/InukaAsith/TwinDesk/commit/da0b424909d7a5ea3acc209c4b89e7d6ddeb9c61) Inuka Asith | Deferred |
| [`5d17e1fb`](https://github.com/InukaAsith/TwinDesk/commit/5d17e1fb6beea9a9718c39ffadbbed47eaaa7881) sitharapunchihewa | Deferred |
| [`2da4060e`](https://github.com/InukaAsith/TwinDesk/commit/2da4060e024b249ff31e76d093aace7982b26b6b) Inuka Asith | Deferred |
| [`4c803b34`](https://github.com/InukaAsith/TwinDesk/commit/4c803b341c01642be3424af07a94828c48afc946) Oedoeyy | Deferred |
| [`0a5d4dcd`](https://github.com/InukaAsith/TwinDesk/commit/0a5d4dcd4e176656b958f324e9bae61c64deec0d) Inuka Asith | Deferred |
| [`f5bbae77`](https://github.com/InukaAsith/TwinDesk/commit/f5bbae777c29fe5bf7cb2ebeddac89122bcd535e) Inuka Asith | Deferred |
| [`8d8292ba`](https://github.com/InukaAsith/TwinDesk/commit/8d8292ba4ed3901d2b8e61ccf11d1d4d0d1cdb94) Inuka Asith | Deferred |
| [`f17755a8`](https://github.com/InukaAsith/TwinDesk/commit/f17755a839b13c6a3e021c3e2351ba1b96804c17) Inuka Asith | Deferred |
| [`ffa2195e`](https://github.com/InukaAsith/TwinDesk/commit/ffa2195e8825abb03f293fd0af820f5009e5b52a) vv7r | Deferred |
| [`9eaa864e`](https://github.com/InukaAsith/TwinDesk/commit/9eaa864e36b0b2128c435fa6715831115bcf9ef4) Inuka Asith | Deferred |
| [`89003fce`](https://github.com/InukaAsith/TwinDesk/commit/89003fce8b2ac59cf23022887df53ea4d9061262) vv7r | Deferred |
| [`8feb898a`](https://github.com/InukaAsith/TwinDesk/commit/8feb898a6085447d9a5f69f732d2a625423346ba) Inuka Asith | Deferred |
| [`6b3e987d`](https://github.com/InukaAsith/TwinDesk/commit/6b3e987d2e6a0feca4d7ed6c7945e493be9a94eb) Inuka Asith | Deferred |
| [`1ad373ee`](https://github.com/InukaAsith/TwinDesk/commit/1ad373ee4738ca7808aafa7d61bc55d777f9ed25) Inuka Asith | Deferred |
| [`865b0fcb`](https://github.com/InukaAsith/TwinDesk/commit/865b0fcbc604110905d5b47f50f3b2f0c647b4ed) hasanmostafa0103 | Deferred |
| [`533b9ff1`](https://github.com/InukaAsith/TwinDesk/commit/533b9ff1efd05e13d5a6c732821f7777f83a4ff9) hasanmostafa0103 | Deferred |
| [`386612c5`](https://github.com/InukaAsith/TwinDesk/commit/386612c5fb32896e7dd4a219c69c1f06bc1ffe6b) hasanmostafa0103 | Deferred |
| [`6f4b439e`](https://github.com/InukaAsith/TwinDesk/commit/6f4b439e51e2a620f1206c2c62467ae23e6adf15) hasanmostafa0103 | Deferred |
| [`12e0cc7d`](https://github.com/InukaAsith/TwinDesk/commit/12e0cc7d43720c061e683528601f85ecb2b77b4e) Inuka Asith | Deferred |

**Skipped upstream history integration. Source changes evaluated separately.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`ffb03e0c`](https://github.com/InukaAsith/TwinDesk/commit/ffb03e0c378ed5d6f33de448e80214b352d9228b) Inuka Asith | Skipped |
| [`d69fc476`](https://github.com/InukaAsith/TwinDesk/commit/d69fc4763ac34d48870de3091333a090a8ec097e) Inuka Asith | Skipped |
| [`d1bb4f04`](https://github.com/InukaAsith/TwinDesk/commit/d1bb4f040c05fdae478bea9451f5202c8f32b777) Inuka Asith | Skipped |
| [`0f8fa4d6`](https://github.com/InukaAsith/TwinDesk/commit/0f8fa4d69b6e5eb871d0778279310449f7235391) Inuka Asith | Skipped |
| [`5a3e04ed`](https://github.com/InukaAsith/TwinDesk/commit/5a3e04ed1349007b1cea1c1d6f05bb6348a363d2) Inuka Asith | Skipped |
| [`381fc509`](https://github.com/InukaAsith/TwinDesk/commit/381fc50989da9d8a21dee77295405ce36bacc8eb) Inuka Asith | Skipped |
| [`17fbda5b`](https://github.com/InukaAsith/TwinDesk/commit/17fbda5b9d096989ce51a2ced741ad4fd0250d43) Inuka Asith | Skipped |
| [`7035784c`](https://github.com/InukaAsith/TwinDesk/commit/7035784c50d8f4614464edf4de4146219e8f8e21) Inuka Asith | Skipped |
| [`97e82b5a`](https://github.com/InukaAsith/TwinDesk/commit/97e82b5af56a40e701212520720e506c796903b4) Inuka Asith | Skipped |

**Deferred automatic microphone following pending consent review.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`860de847`](https://github.com/InukaAsith/TwinDesk/commit/860de8472a7daef5ced0aef2997024f74d1caba6) Alex Hughes | Deferred |
| [`b41ef27f`](https://github.com/InukaAsith/TwinDesk/commit/b41ef27f78731aaee63934f06acce22da62f7784) Inuka Asith | Deferred |

**Deferred keyboard presets requiring a new settings model.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`011d5be1`](https://github.com/InukaAsith/TwinDesk/commit/011d5be15c9cac5574be4af5dc05c2edaf63fee1) polang233 | Deferred |
| [`3c7134a0`](https://github.com/InukaAsith/TwinDesk/commit/3c7134a00368979b08c861c7ceddd1a11e952dd2) polang233 | Deferred |
| [`13240d5f`](https://github.com/InukaAsith/TwinDesk/commit/13240d5f9e23b3b4eff53801737b85936a03d9c0) polang233 | Deferred |
| [`20cebe1d`](https://github.com/InukaAsith/TwinDesk/commit/20cebe1dcdc0af74ab1633a9a6a9657e8c8e0f5e) polang233 | Deferred |
| [`d37bc36e`](https://github.com/InukaAsith/TwinDesk/commit/d37bc36ec6ea1c4359fe0bfd42c0f15b551623d4) polang233 | Deferred |
| [`451d865e`](https://github.com/InukaAsith/TwinDesk/commit/451d865ef4c8fc493f686793059c437bf8c4a2e5) Inuka Asith | Deferred |
| [`18f8e319`](https://github.com/InukaAsith/TwinDesk/commit/18f8e3198b373c7c8740b8f4664c79b6ae9cd3f4) Inuka Asith | Deferred |

**Deferred phone gestures, pointer and dead-key changes coupled to upstream input routing and helper commands.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`96a1b0a6`](https://github.com/InukaAsith/TwinDesk/commit/96a1b0a645c91f59595f26b32c3b003e276ae81d) lbonini94 | Deferred |
| [`aa93567e`](https://github.com/InukaAsith/TwinDesk/commit/aa93567e602b6269728f1e237d7eb6ac085821eb) lbonini94 | Deferred |
| [`8920fd4a`](https://github.com/InukaAsith/TwinDesk/commit/8920fd4a3e7a3e63333b3cee77d95dbfdae39f7a) lbonini94 | Deferred |

**Skipped installer that re-enables Accessibility. Keep fork install and consent behavior.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`3fa24284`](https://github.com/InukaAsith/TwinDesk/commit/3fa242847dcdef87a0fb598edc8f1788713a4ab9) lbonini94 | Skipped |

**Deferred connection admission, reverse dialing and Bluetooth reconnect policy changes to protect existing session ownership.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`23f2a65f`](https://github.com/InukaAsith/TwinDesk/commit/23f2a65ff153e39bbf6a2cf969b19df26cad8083) lbonini94 | Deferred |
| [`26c82376`](https://github.com/InukaAsith/TwinDesk/commit/26c82376fdf63b5e29a726dc0f5f6c84b7fdd794) lbonini94 | Deferred |
| [`704eb71d`](https://github.com/InukaAsith/TwinDesk/commit/704eb71df8d1148fdb72ae5bd107855c94e68b12) lbonini94 | Deferred |
| [`17274231`](https://github.com/InukaAsith/TwinDesk/commit/172742313c2707c0b6acb46134016ae5eb9889d3) lbonini94 | Deferred |
| [`c41e82b0`](https://github.com/InukaAsith/TwinDesk/commit/c41e82b0f891168a71c9cf492ae2da0410d45715) Inuka Asith | Deferred |
| [`2d720ba1`](https://github.com/InukaAsith/TwinDesk/commit/2d720ba1bf6c5db4a44cde3979f0ba0dd5dd95fe) Inuka Asith | Deferred |
| [`6059fdb9`](https://github.com/InukaAsith/TwinDesk/commit/6059fdb98b625b32b70b17a5c01c20354b456169) Inuka Asith | Deferred |
| [`b4fecdb6`](https://github.com/InukaAsith/TwinDesk/commit/b4fecdb6836b416b7debe15f0a8867cbecac5534) Inuka Asith | Deferred |
| [`e1eca419`](https://github.com/InukaAsith/TwinDesk/commit/e1eca41910b740dc72994ce6e312d94222a82251) Inuka Asith | Deferred |
| [`78f633c9`](https://github.com/InukaAsith/TwinDesk/commit/78f633c9f0571e4c638147a385323f6b83b59e4b) berce | Deferred |
| [`2106b971`](https://github.com/InukaAsith/TwinDesk/commit/2106b971db72ae346ce458be3481235d69e7ff35) Inuka Asith | Deferred |

**Deferred phone window, launcher and work-profile behavior pending real-device lifecycle checks.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`ef06ccc5`](https://github.com/InukaAsith/TwinDesk/commit/ef06ccc5ac0d080875e48e289e974e3918f1b039) atharva9167j | Deferred |
| [`fa2be703`](https://github.com/InukaAsith/TwinDesk/commit/fa2be70323f7de5ceb7533c3d054fa219d0b50ed) Inuka Asith | Deferred |
| [`90a771fe`](https://github.com/InukaAsith/TwinDesk/commit/90a771fe6d8e0334dada9eed35507f6e593c2982) Inuka Asith | Deferred |
| [`8b0330f6`](https://github.com/InukaAsith/TwinDesk/commit/8b0330f6f9a2cc37161b17c59a94cad137c51aaa) Inuka Asith | Deferred |
| [`ba76d2f1`](https://github.com/InukaAsith/TwinDesk/commit/ba76d2f1c3956d5a30f4a44203edd75d86675bf9) Inuka Asith | Deferred |
| [`0cb42620`](https://github.com/InukaAsith/TwinDesk/commit/0cb42620523965b2eaa8a8b4ee0e88f3b973dc3d) Inuka Asith | Deferred |
| [`de399165`](https://github.com/InukaAsith/TwinDesk/commit/de3991659439e9693cf6294b8e44ec496163a793) Inuka Asith | Deferred |
| [`218f5b01`](https://github.com/InukaAsith/TwinDesk/commit/218f5b018af77b24ee0f7fc85edc7db2ec69dc8d) Inuka Asith | Deferred |

**Skipped Android launcher changes reverted upstream in f0700d1d.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`df9a5b42`](https://github.com/InukaAsith/TwinDesk/commit/df9a5b42ef36bfccdbeaa95ae64b8547325f32e6) Kalpesh Virupaksh Kurbetti | Skipped |
| [`420ae058`](https://github.com/InukaAsith/TwinDesk/commit/420ae0589f61805382ed50fea7cc85950d76e049) Inuka Asith | Skipped |
| [`63ebfb23`](https://github.com/InukaAsith/TwinDesk/commit/63ebfb2359ba5e1113fff0e64ddaf3001ac1a404) Inuka Asith | Skipped |
| [`59ed979e`](https://github.com/InukaAsith/TwinDesk/commit/59ed979e17919fa6f78c2f857ca38d1b6e6aed72) Inuka Asith | Skipped |
| [`f0700d1d`](https://github.com/InukaAsith/TwinDesk/commit/f0700d1d4f5428add2e40d0a86344e54b28ce73e) Inuka Asith | Skipped |

**Skipped mixed Windows/Linux and unrelated server, microphone and OTP changes requiring separate review.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`6d6f78bb`](https://github.com/InukaAsith/TwinDesk/commit/6d6f78bbe24d04ada5255c0cbf3be463b0f32b42) Inuka Asith | Skipped |

**Deferred Plugins, Automations, themes and their APIs. New execution and permission model.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`4a20d0ac`](https://github.com/InukaAsith/TwinDesk/commit/4a20d0ac6aeac98d092bac58958ce9f507aed427) Inuka Asith | Deferred |
| [`20c4a568`](https://github.com/InukaAsith/TwinDesk/commit/20c4a5682f67a753ef7bfeb3439f284a600d4683) Inuka Asith | Deferred |
| [`49d2ae7a`](https://github.com/InukaAsith/TwinDesk/commit/49d2ae7a62984c0879d124c85c6d2fadbe2ee322) Inuka Asith | Deferred |
| [`349f2e9b`](https://github.com/InukaAsith/TwinDesk/commit/349f2e9b29bd388cc04a9668c64196a2b010671b) Inuka Asith | Deferred |
| [`8228a9b0`](https://github.com/InukaAsith/TwinDesk/commit/8228a9b01cf140ee6d2a4a04f42c069a625deddf) Inuka Asith | Deferred |
| [`f825bd7d`](https://github.com/InukaAsith/TwinDesk/commit/f825bd7d4669f114334e6ca7151c34e06e280dac) Inuka Asith | Deferred |
| [`b6e5548f`](https://github.com/InukaAsith/TwinDesk/commit/b6e5548fdfcdeb728d3ad11933c8bc70dd8ddecc) Inuka Asith | Deferred |
| [`29dfe92d`](https://github.com/InukaAsith/TwinDesk/commit/29dfe92db4ecbaf720c5122ca9eba3b5c7420037) Inuka Asith | Deferred |
| [`7b83965a`](https://github.com/InukaAsith/TwinDesk/commit/7b83965a3f7f84437f49f7eb3ac567b0c2edcff1) Inuka Asith | Deferred |
| [`1874c023`](https://github.com/InukaAsith/TwinDesk/commit/1874c023b2149761cfbbb861f566211b6e5dec84) Inuka Asith | Deferred |
| [`c2bca2df`](https://github.com/InukaAsith/TwinDesk/commit/c2bca2df8af69159b7af2fe59ef9a50088c9eb97) Inuka Asith | Deferred |
| [`e8c20c10`](https://github.com/InukaAsith/TwinDesk/commit/e8c20c101024b3ebaee63625fc36393dfeb21750) Inuka Asith | Deferred |
| [`d51b43b3`](https://github.com/InukaAsith/TwinDesk/commit/d51b43b34ed0427f7287c433adbce597019c32a2) Inuka Asith | Deferred |
| [`4cb81df9`](https://github.com/InukaAsith/TwinDesk/commit/4cb81df911c3d8a04740149ed1c8595bc6a9f5ec) Inuka Asith | Deferred |
| [`a99ed27f`](https://github.com/InukaAsith/TwinDesk/commit/a99ed27ff43678585e905bd1091301a672fd6876) Inuka Asith | Deferred |
| [`0ba24b5a`](https://github.com/InukaAsith/TwinDesk/commit/0ba24b5a13546affcd375643b304fdd030d5c2d6) Inuka Asith | Deferred |
| [`138dcea2`](https://github.com/InukaAsith/TwinDesk/commit/138dcea27d355cc3473dad37851108dca4b19e83) Inuka Asith | Deferred |
| [`22a2ba52`](https://github.com/InukaAsith/TwinDesk/commit/22a2ba5258404208a152dc8a23e09ed673a4f76e) Inuka Asith | Deferred |
| [`f8793a9a`](https://github.com/InukaAsith/TwinDesk/commit/f8793a9a978f64e7ed6f88553cf627d38ebb3a5d) Inuka Asith | Deferred |
| [`a9f57010`](https://github.com/InukaAsith/TwinDesk/commit/a9f570102019e22e8860a3465e5f9dfd50bae85f) Inuka Asith | Deferred |
| [`2615df38`](https://github.com/InukaAsith/TwinDesk/commit/2615df389cbd14c88a06f753f44f4af0409b5ae8) Inuka Asith | Deferred |
| [`e3295447`](https://github.com/InukaAsith/TwinDesk/commit/e329544741347bda39096f6d4bb766ac98099dd9) Inuka Asith | Deferred |
| [`92a12b4c`](https://github.com/InukaAsith/TwinDesk/commit/92a12b4c7ed2235f970a80fe6a3fe4b8199dc661) Inuka Asith | Deferred |
| [`a16347eb`](https://github.com/InukaAsith/TwinDesk/commit/a16347eb2a62e3cbb529c7690b8ef6f2139ea7d5) Inuka Asith | Deferred |
| [`5a4cdcbc`](https://github.com/InukaAsith/TwinDesk/commit/5a4cdcbcacf0244d2668e0b77da5c2aa959acbd5) Inuka Asith | Deferred |
| [`13bb9231`](https://github.com/InukaAsith/TwinDesk/commit/13bb92312729edd59a3e0f85851190514347777b) Inuka Asith | Deferred |
| [`5d7cf4ac`](https://github.com/InukaAsith/TwinDesk/commit/5d7cf4ac5ed4ac7271fa9eef50bbd84bf82875dc) Inuka Asith | Deferred |
| [`85cfa899`](https://github.com/InukaAsith/TwinDesk/commit/85cfa89997ebe0552256d3b0a941434853505c2b) Inuka Asith | Deferred |
| [`d6395d77`](https://github.com/InukaAsith/TwinDesk/commit/d6395d7770129eda825ed7cb61b9841653ba875f) Inuka Asith | Deferred |
| [`02caef28`](https://github.com/InukaAsith/TwinDesk/commit/02caef28dfac096de35675ba595901a382d2592e) Ricardo Ortega Magaña | Deferred |
| [`639d289f`](https://github.com/InukaAsith/TwinDesk/commit/639d289f18acfaa77e62ff2a83617f20d4c828f2) Inuka Asith | Deferred |
| [`5abff03c`](https://github.com/InukaAsith/TwinDesk/commit/5abff03c74207fc8a51a73b94ea18debb1cb1547) Ricardo Ortega Magaña | Deferred |
| [`9dc51aa1`](https://github.com/InukaAsith/TwinDesk/commit/9dc51aa1adaacec6a1fe00cabf1135c341580bd6) Inuka Asith | Deferred |
| [`21860c85`](https://github.com/InukaAsith/TwinDesk/commit/21860c85c29d2a895ed9a7b15c6d58cef0bd1195) Ricardo Ortega Magaña | Deferred |
| [`a6c41020`](https://github.com/InukaAsith/TwinDesk/commit/a6c41020b498eb050e906bed892bc860c971e04a) Ricardo Ortega Magaña | Deferred |
| [`5a52a298`](https://github.com/InukaAsith/TwinDesk/commit/5a52a298e9524f358acb821f66dd917c118f69c6) Inuka Asith | Deferred |
| [`8085c15b`](https://github.com/InukaAsith/TwinDesk/commit/8085c15bbdda526ab33dc08e7efa9eaf1b831765) Inuka Asith | Deferred |
| [`22f3f218`](https://github.com/InukaAsith/TwinDesk/commit/22f3f21830d5697ea92704b85549f8febcdfe392) Inuka Asith | Deferred |
| [`63e255d5`](https://github.com/InukaAsith/TwinDesk/commit/63e255d51983f3757a3bdecc5ab55aab216df5fc) Inuka Asith | Deferred |
| [`b99d043d`](https://github.com/InukaAsith/TwinDesk/commit/b99d043d61313d829155ec745816d26922f9c595) Inuka Asith | Deferred |
| [`2c138667`](https://github.com/InukaAsith/TwinDesk/commit/2c1386677564a3b45f12ab5f38bf2c7c20b7614f) Inuka Asith | Deferred |
| [`d1993e83`](https://github.com/InukaAsith/TwinDesk/commit/d1993e83d3e3094356ad4130fa029ac369973d0b) Inuka Asith | Deferred |
| [`30fac0c6`](https://github.com/InukaAsith/TwinDesk/commit/30fac0c6c6163fe475327373274386725511ac95) Inuka Asith | Deferred |
| [`168764b5`](https://github.com/InukaAsith/TwinDesk/commit/168764b5a97820907aa112e286962967fa0f1f3d) Inuka Asith | Deferred |
| [`9af95916`](https://github.com/InukaAsith/TwinDesk/commit/9af95916fd450145bd5a6e87a1c888027294ad20) Inuka Asith | Deferred |
| [`377f01ba`](https://github.com/InukaAsith/TwinDesk/commit/377f01ba175471732d3e549a7debfafa835ad637) Inuka Asith | Deferred |
| [`73403525`](https://github.com/InukaAsith/TwinDesk/commit/7340352572e435014ecf70bcdbd6f447b5cc3def) Inuka Asith | Deferred |
| [`a5d05b6e`](https://github.com/InukaAsith/TwinDesk/commit/a5d05b6ef18ca7d9d836da7a516abc9d58947fba) Rudy Celekli | Deferred |
| [`82d29510`](https://github.com/InukaAsith/TwinDesk/commit/82d29510602c80b72faa0054827fb5711633f7b2) Inuka Asith | Deferred |
| [`be1fde14`](https://github.com/InukaAsith/TwinDesk/commit/be1fde14deb6bd2ac8d9efd47cb01eef719b9539) Inuka Asith | Deferred |
| [`c96bc188`](https://github.com/InukaAsith/TwinDesk/commit/c96bc18825077a7166c421e708cbcc1f548961a9) Inuka Asith | Deferred |
| [`cabc3311`](https://github.com/InukaAsith/TwinDesk/commit/cabc3311432192066f25df042a832e32a34647c0) Inuka Asith | Deferred |
| [`42464eda`](https://github.com/InukaAsith/TwinDesk/commit/42464edac6da038c6f9bd99852c74868dee1c308) Inuka Asith | Deferred |
| [`fbbbeac4`](https://github.com/InukaAsith/TwinDesk/commit/fbbbeac4b6408f4d894865f429c702931ea11592) Inuka Asith | Deferred |
| [`926f63e7`](https://github.com/InukaAsith/TwinDesk/commit/926f63e7f0c81e05613260c508efa2f4c34493e9) Inuka Asith | Deferred |
| [`ea579ec6`](https://github.com/InukaAsith/TwinDesk/commit/ea579ec6db8477f3f1276484643fbfd08684c2fd) Ricardo Ortega Magaña | Deferred |
| [`02d4bd7b`](https://github.com/InukaAsith/TwinDesk/commit/02d4bd7bdfefc7813ca8c87aeb8f031510e84685) Inuka Asith | Deferred |
| [`7182148a`](https://github.com/InukaAsith/TwinDesk/commit/7182148a4ef3b4a8e4aa921f4fede9ab6aa9ad40) Inuka Asith | Deferred |
| [`a535d83f`](https://github.com/InukaAsith/TwinDesk/commit/a535d83f56fc7ffab261c7ea025ba0f592a9a5f6) icariantk | Deferred |
| [`d7d7506d`](https://github.com/InukaAsith/TwinDesk/commit/d7d7506df2d376a98c246fa935fb4e2db3ffe6e1) Inuka Asith | Deferred |
| [`85f04741`](https://github.com/InukaAsith/TwinDesk/commit/85f047415e3e09a64b325201eca6604cc9802619) Ricardo Ortega Magaña | Deferred |
| [`57096998`](https://github.com/InukaAsith/TwinDesk/commit/57096998b9b1214309ae2869ba9ce814ceb4dee7) Inuka Asith | Deferred |

**Skipped upstream release, store, hosting, branding and build material. The fork owns distribution and signing.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`22a44ce8`](https://github.com/InukaAsith/TwinDesk/commit/22a44ce88bb4d00f1327beba2955a61da0fc4f50) Inuka Asith | Skipped |
| [`cb491fe2`](https://github.com/InukaAsith/TwinDesk/commit/cb491fe222c3ff3fb92a1deb116ea336c27a7ce3) Inuka Asith | Skipped |
| [`64ec6c00`](https://github.com/InukaAsith/TwinDesk/commit/64ec6c0082d300793800050d48fe9db14fee7d22) Inuka Asith | Skipped |
| [`0ab7dca5`](https://github.com/InukaAsith/TwinDesk/commit/0ab7dca5335094134372b5fa9ff0b7f8afd2771d) Inuka Asith | Skipped |
| [`bf7906eb`](https://github.com/InukaAsith/TwinDesk/commit/bf7906eb1c158a5dc2de52a218463a22c4212716) Inuka Asith | Skipped |
| [`e084b3a1`](https://github.com/InukaAsith/TwinDesk/commit/e084b3a192c31ec621eec9d273a58edba0b7e0df) Inuka Asith | Skipped |
| [`f60f5af5`](https://github.com/InukaAsith/TwinDesk/commit/f60f5af5c2232191ec1361dcd35b7dc29061cc6e) Inuka Asith | Skipped |
| [`8a29eaed`](https://github.com/InukaAsith/TwinDesk/commit/8a29eaedcbef3577fb2ae04881e9bfbf5be06d94) Inuka Asith | Skipped |
| [`13f9ee14`](https://github.com/InukaAsith/TwinDesk/commit/13f9ee14e228cb1b25f59db5c4e65f43ab5cd68f) Inuka Asith | Skipped |
| [`f90fa54f`](https://github.com/InukaAsith/TwinDesk/commit/f90fa54fb026b0e03c59eda6a0977ffb7cda1776) Inuka Asith | Skipped |
| [`5a69b898`](https://github.com/InukaAsith/TwinDesk/commit/5a69b898b59375ee1ab2acbf206e799b9be47531) Inuka Asith | Skipped |
| [`81092f30`](https://github.com/InukaAsith/TwinDesk/commit/81092f30808e238733d654fd8d432e2a63cc91b1) Inuka Asith | Skipped |
| [`1b21757d`](https://github.com/InukaAsith/TwinDesk/commit/1b21757dff5ea1775f29609cc5f910ed157a6c26) Inuka Asith | Skipped |
| [`96c4ae7f`](https://github.com/InukaAsith/TwinDesk/commit/96c4ae7fbaf205d0381654e255994e4b215bc499) Inuka Asith | Skipped |
| [`abba56a8`](https://github.com/InukaAsith/TwinDesk/commit/abba56a8b38ee7d0abb0c3a3b93d95d325be1ce4) Inuka Asith | Skipped |
| [`d5f685a2`](https://github.com/InukaAsith/TwinDesk/commit/d5f685a2d7ae746781fee58d1f0b87c3ed83ca99) Inuka Asith | Skipped |
| [`f367f75a`](https://github.com/InukaAsith/TwinDesk/commit/f367f75a17f96fa795a1983e40f7d15a626121a4) Inuka Asith | Skipped |
| [`632116c9`](https://github.com/InukaAsith/TwinDesk/commit/632116c9c56e9f9af1278743f2dc26cdb31117a0) Inuka Asith | Skipped |
| [`bbcd18b3`](https://github.com/InukaAsith/TwinDesk/commit/bbcd18b3a48d9dd2c68d0dc45e26a63e6d5c19ed) Inuka Asith | Skipped |
| [`dea5482e`](https://github.com/InukaAsith/TwinDesk/commit/dea5482eb8068f431a339725dd81262f6e98f0bb) Inuka Asith | Skipped |
| [`db6f657f`](https://github.com/InukaAsith/TwinDesk/commit/db6f657f029535ae57dd9f9a950774337e035643) Inuka Asith | Skipped |
| [`b83f7220`](https://github.com/InukaAsith/TwinDesk/commit/b83f72203755ea246ef79c91eb5dfbaa5643f89c) Inuka Asith | Skipped |
| [`0fa47834`](https://github.com/InukaAsith/TwinDesk/commit/0fa47834c9feb540bf7332896aa3882c1ac7b679) Inuka Asith | Skipped |
| [`b5f6e51c`](https://github.com/InukaAsith/TwinDesk/commit/b5f6e51c2feb4cbc9b358986593105caf5814740) Inuka Asith | Skipped |
| [`dd23d7eb`](https://github.com/InukaAsith/TwinDesk/commit/dd23d7ebf7c3cf1dc2be170088d773b3bbb7302e) Inuka Asith | Skipped |
| [`1de46739`](https://github.com/InukaAsith/TwinDesk/commit/1de467398501cd4cb78d555647232281733c7720) Inuka Asith | Skipped |
| [`fbdf37f5`](https://github.com/InukaAsith/TwinDesk/commit/fbdf37f5d6c9478da1ee2eb9abc784a4fec8645e) Inuka Asith | Skipped |
| [`f7a79840`](https://github.com/InukaAsith/TwinDesk/commit/f7a79840b24fba8024eaf7bbfca7973beab5c05a) Inuka Asith | Skipped |
| [`27492d05`](https://github.com/InukaAsith/TwinDesk/commit/27492d0583a38b92307ae8773aaeff859aaac4f0) Inuka Asith | Skipped |
| [`1e788130`](https://github.com/InukaAsith/TwinDesk/commit/1e788130d74e344bbc33e95156ede53bd92b72c2) Inuka Asith | Skipped |
| [`fbc4412f`](https://github.com/InukaAsith/TwinDesk/commit/fbc4412f3b9f05fae52ff349c16a43fb54091a2e) Inuka Asith | Skipped |
| [`9837dbb3`](https://github.com/InukaAsith/TwinDesk/commit/9837dbb337387a111ece80eef2d885224147e32b) Inuka Asith | Skipped |
| [`d8386fbf`](https://github.com/InukaAsith/TwinDesk/commit/d8386fbf12a3679be5a772218a0a453d0ae93480) Inuka Asith | Skipped |
| [`ebca376e`](https://github.com/InukaAsith/TwinDesk/commit/ebca376e412f5af849615a7f110723d36dfef553) Inuka Asith | Skipped |
| [`24d0b31e`](https://github.com/InukaAsith/TwinDesk/commit/24d0b31ea218f5e0289c9ee166943cb5a9ffb8ea) Inuka Asith | Skipped |
| [`eff1e7a0`](https://github.com/InukaAsith/TwinDesk/commit/eff1e7a0bd42c4a76ccdecf3c7a40ec64d721a3e) Inuka Asith | Skipped |
| [`3f6b844a`](https://github.com/InukaAsith/TwinDesk/commit/3f6b844aaec8bad0f7236978fa5ee665d84524d9) Inuka Asith | Skipped |
| [`8c69c45f`](https://github.com/InukaAsith/TwinDesk/commit/8c69c45ff7f87f3147ac6108c3273d8e90dc6f47) Inuka Asith | Skipped |
| [`1ef8b844`](https://github.com/InukaAsith/TwinDesk/commit/1ef8b84460f45224f7f1ddb8c4ae2feffb40d526) Inuka Asith | Skipped |
| [`33c4da2b`](https://github.com/InukaAsith/TwinDesk/commit/33c4da2bd487faf4f4a7a01339aa7ba05f536399) Inuka Asith | Skipped |
| [`02d50ac6`](https://github.com/InukaAsith/TwinDesk/commit/02d50ac683dc7dd4310832dc5168b982d50ebec0) Inuka Asith | Skipped |
| [`4f30da91`](https://github.com/InukaAsith/TwinDesk/commit/4f30da91847224d7995e7dd447960c31cd461377) Inuka Asith | Skipped |
| [`aed2de6c`](https://github.com/InukaAsith/TwinDesk/commit/aed2de6ca27f4ff82f2585d6f446603d636ef7af) Inuka Asith | Skipped |
| [`da4754c9`](https://github.com/InukaAsith/TwinDesk/commit/da4754c9e9cc232581d2d53a7ee06a1ccd493995) Inuka Asith | Skipped |
| [`2fd9fc3a`](https://github.com/InukaAsith/TwinDesk/commit/2fd9fc3aaa65c6c905fbf73c54ed65dab8bc536a) Inuka Asith | Skipped |
| [`f8eb7821`](https://github.com/InukaAsith/TwinDesk/commit/f8eb78214ff691fc3c5306b96bd1f0857992d2ca) Inuka Asith | Skipped |
| [`fe9a774e`](https://github.com/InukaAsith/TwinDesk/commit/fe9a774e9f92f8f2ff67957eebc2b22149aaf1f3) Inuka Asith | Skipped |

**Deferred screen capture exclusions pending sharing policy review.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`0bf80731`](https://github.com/InukaAsith/TwinDesk/commit/0bf80731badcc81421ab0575836162736acc4ac6) Inuka Asith | Deferred |

**Deferred proximity lock, contacts and focus integrations requiring new permissions or trust decisions.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`e6e7da3c`](https://github.com/InukaAsith/TwinDesk/commit/e6e7da3caae016c67ba9d76c245a0c38459d69ed) Inuka Asith | Deferred |
| [`26975ee0`](https://github.com/InukaAsith/TwinDesk/commit/26975ee099602b983dbc42bf8a42863424af17a4) Inuka Asith | Deferred |
| [`0d9cc0f2`](https://github.com/InukaAsith/TwinDesk/commit/0d9cc0f26b1ff9e5d06af5b1b7d10f9f93863343) Inuka Asith | Deferred |
| [`10a87ea4`](https://github.com/InukaAsith/TwinDesk/commit/10a87ea48ff2a4e09ab8ae94cc44a4116251aad5) Inuka Asith | Deferred |
| [`2bee3665`](https://github.com/InukaAsith/TwinDesk/commit/2bee366566ceb5ff3c9cd64b8444bdd147b307a2) Inuka Asith | Deferred |
| [`53632028`](https://github.com/InukaAsith/TwinDesk/commit/5363202815628eaeb0882a3ef48a8e269dfe73ee) Inuka Asith | Deferred |
| [`0fcb4a49`](https://github.com/InukaAsith/TwinDesk/commit/0fcb4a49a43ff959f8bd983d1aae1d25fd5fdee9) Inuka Asith | Deferred |
| [`ba7a693a`](https://github.com/InukaAsith/TwinDesk/commit/ba7a693a79232aea446a72e853bd46c3cef47e4e) Inuka Asith | Deferred |
| [`660b981e`](https://github.com/InukaAsith/TwinDesk/commit/660b981efc4cb2e850e541ddeadac24aad560ed3) Inuka Asith | Deferred |
| [`8112a8ce`](https://github.com/InukaAsith/TwinDesk/commit/8112a8cebf38bc29f1a98919af1bf836a7a84527) Inuka Asith | Deferred |
| [`568b8a32`](https://github.com/InukaAsith/TwinDesk/commit/568b8a32a42d4b41c36c7f1b76783d1c893511d0) Inuka Asith | Deferred |
| [`38a320d7`](https://github.com/InukaAsith/TwinDesk/commit/38a320d787cada9df86c3c9c5a31c3dc5db71495) Inuka Asith | Deferred |

**Deferred widgets, deck and media surfaces tied to upstream UI.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`27e89b31`](https://github.com/InukaAsith/TwinDesk/commit/27e89b31f3fbfc1731100c8b6edff2a9153e32a4) Inuka Asith | Deferred |
| [`bebc4f0b`](https://github.com/InukaAsith/TwinDesk/commit/bebc4f0bdc0bdc81277263f66a2e67129deb7ed4) Inuka Asith | Deferred |
| [`baba889f`](https://github.com/InukaAsith/TwinDesk/commit/baba889fc6c6d738caaf69687e248f0d5f393791) Inuka Asith | Deferred |
| [`825c7c40`](https://github.com/InukaAsith/TwinDesk/commit/825c7c402b829001d73d8a78bc573c667a484082) Inuka Asith | Deferred |
| [`2e2f6f39`](https://github.com/InukaAsith/TwinDesk/commit/2e2f6f39d4ec694bdc62112d6019084004273732) Inuka Asith | Deferred |
| [`de3a5642`](https://github.com/InukaAsith/TwinDesk/commit/de3a56428feb3f775dd3ad3888b48d387a3a8084) Inuka Asith | Deferred |
| [`4fc82aa8`](https://github.com/InukaAsith/TwinDesk/commit/4fc82aa8e3aa41428295bed3a7cee38f472d10b7) Inuka Asith | Deferred |
| [`f8ee9624`](https://github.com/InukaAsith/TwinDesk/commit/f8ee96245cc325b465923cfd7e5a6cd50b41cf3a) Inuka Asith | Deferred |
| [`9cc19da7`](https://github.com/InukaAsith/TwinDesk/commit/9cc19da7ba8054dcfcb77b1053b3ad4969d0d7f3) Inuka Asith | Deferred |

**Deferred Drive sync, resume and queue changes. The fork has different transfer, backup and folder sync lifecycles.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`4557376f`](https://github.com/InukaAsith/TwinDesk/commit/4557376fce708454d2e88f3b190536bf4ba0973f) Inuka Asith | Deferred |
| [`6b5a2ca7`](https://github.com/InukaAsith/TwinDesk/commit/6b5a2ca70f996598d06deb1af04c6abdeefe7e90) Inuka Asith | Deferred |
| [`fc0eb0d6`](https://github.com/InukaAsith/TwinDesk/commit/fc0eb0d6ce19e5f213a8bdb5dded10bcbfc6ffa5) Inuka Asith | Deferred |
| [`ee309642`](https://github.com/InukaAsith/TwinDesk/commit/ee309642fa41288c42cd71509dc4bfe4c480ed55) Inuka Asith | Deferred |
| [`846d18b6`](https://github.com/InukaAsith/TwinDesk/commit/846d18b6a9c7e75785f55190bd9967d62421733b) Inuka Asith | Deferred |
| [`fee644b1`](https://github.com/InukaAsith/TwinDesk/commit/fee644b1b01db5b0b43dd7650b8cc7fb39feb3ba) Inuka Asith | Deferred |
| [`f605814a`](https://github.com/InukaAsith/TwinDesk/commit/f605814ac5b18dbde90e193de13be03aa6325e6b) Inuka Asith | Deferred |
| [`aaf5af6e`](https://github.com/InukaAsith/TwinDesk/commit/aaf5af6eab6892645e6528e43ccd85ec835a154c) Inuka Asith | Deferred |
| [`3d3192db`](https://github.com/InukaAsith/TwinDesk/commit/3d3192dbd1109dc683fff276f42c9e9c61cd2da6) Inuka Asith | Deferred |
| [`e47a7bfc`](https://github.com/InukaAsith/TwinDesk/commit/e47a7bfc2cfebc42af06fc22159ee480b8659620) Inuka Asith | Deferred |
| [`144cb5e9`](https://github.com/InukaAsith/TwinDesk/commit/144cb5e90911a1779fd5608dc19833b1cd65c77e) Inuka Asith | Deferred |
| [`689c88fb`](https://github.com/InukaAsith/TwinDesk/commit/689c88fb8822eb82a833e99ef842b463799ac807) Inuka Asith | Deferred |
| [`ff606ce8`](https://github.com/InukaAsith/TwinDesk/commit/ff606ce8e6315e58d03b062115199734eaee5f30) Inuka Asith | Deferred |
| [`c4909a80`](https://github.com/InukaAsith/TwinDesk/commit/c4909a80be67a08d0010c48bf583515818f6db83) Inuka Asith | Deferred |
| [`a56a4767`](https://github.com/InukaAsith/TwinDesk/commit/a56a47675bb4d4a207cf5026c041319c9204b813) Inuka Asith | Deferred |
| [`f081b693`](https://github.com/InukaAsith/TwinDesk/commit/f081b6934f2953cac4afd5f66fddc16519807715) Inuka Asith | Deferred |
| [`905f795f`](https://github.com/InukaAsith/TwinDesk/commit/905f795fde310aef767d601d1ef5f5bff71b2561) Inuka Asith | Deferred |
| [`58953a45`](https://github.com/InukaAsith/TwinDesk/commit/58953a453739e664c43bceae37cecfa84f34af4c) Inuka Asith | Deferred |
| [`8edd041a`](https://github.com/InukaAsith/TwinDesk/commit/8edd041aed669042efd1da544e5832f7bc838e26) Inuka Asith | Deferred |

**Skipped fixtures for changes outside this port.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`0216c0b5`](https://github.com/InukaAsith/TwinDesk/commit/0216c0b5495540c5346cec09a1fd21ff30327e43) Inuka Asith | Skipped |
| [`3bc1b655`](https://github.com/InukaAsith/TwinDesk/commit/3bc1b655f844665cf48587bcfaac96959f0acdc4) Inuka Asith | Skipped |
| [`b304adce`](https://github.com/InukaAsith/TwinDesk/commit/b304adce7fdf2accd6f7e4e2885e2adf37137d1a) Inuka Asith | Skipped |

**Skipped duplicate Mesh disconnect handling. Fork already tests disconnect holds.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`e791fd85`](https://github.com/InukaAsith/TwinDesk/commit/e791fd85fc15bd9d330e7f2b34c8e3923a286a84) Suryaprakash | Skipped |
| [`484f7550`](https://github.com/InukaAsith/TwinDesk/commit/484f7550970e2434dd34167535b59aeac009809b) Inuka Asith | Skipped |

**Skipped redundant multipart handling. Fork tracks nextIndexPart.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`b0dfd6f7`](https://github.com/InukaAsith/TwinDesk/commit/b0dfd6f718d0c1331d9e9867f8b496a361ca6e13) lvhaojie456 | Skipped |
| [`789e0339`](https://github.com/InukaAsith/TwinDesk/commit/789e03393ec094ca7b422cc620a733c065555180) lvhaojie456 | Skipped |
| [`2ba02d4b`](https://github.com/InukaAsith/TwinDesk/commit/2ba02d4bbb22e79721ce710f96e5454582e92e42) Inuka Asith | Skipped |

**Deferred Extend and display lifecycle changes pending hardware validation.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`2f97e574`](https://github.com/InukaAsith/TwinDesk/commit/2f97e574f9edb8b5ec25362eba5c7b464f2a11a8) BalderSKY | Deferred |
| [`01d9da15`](https://github.com/InukaAsith/TwinDesk/commit/01d9da1584a521988dc3d41c99f2d76d66aba36e) Inuka Asith | Deferred |
| [`03f080d4`](https://github.com/InukaAsith/TwinDesk/commit/03f080d4eb3247dc66163d089aedfdaea2ea09f6) Inuka Asith | Deferred |
| [`a261d686`](https://github.com/InukaAsith/TwinDesk/commit/a261d6867d1f3fbc220dd25983d1330e1d1f3929) Inuka Asith | Deferred |
| [`eb0cfac1`](https://github.com/InukaAsith/TwinDesk/commit/eb0cfac1e6e95e45d48e26842719ded68514e94c) Inuka Asith | Deferred |

**Skipped upstream Arrivals and ZIP changes. Matching modules absent.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`c19e04bd`](https://github.com/InukaAsith/TwinDesk/commit/c19e04bd23b9bc6043a51861061af141698d9e1e) Rudy Celekli | Skipped |
| [`7f4b5448`](https://github.com/InukaAsith/TwinDesk/commit/7f4b54485620093203483da5003114adb4c1a842) Inuka Asith | Skipped |
| [`53bba6fe`](https://github.com/InukaAsith/TwinDesk/commit/53bba6fe33fd20c8875f72c04bff17c2a722251b) Rudy Celekli | Skipped |
| [`5109160f`](https://github.com/InukaAsith/TwinDesk/commit/5109160f4ed74a14b1a5f994f7077a49ea358602) Inuka Asith | Skipped |

**Skipped duplicate start-time handling covered by 6bc0a366 and 6a38a194. Remaining Windows changes excluded.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`1ae22b87`](https://github.com/InukaAsith/TwinDesk/commit/1ae22b87082c517d3432bbb8cdd57f1009669ac8) Inuka Asith | Skipped |
| [`c932df60`](https://github.com/InukaAsith/TwinDesk/commit/c932df6029730c934a6f8c0e806339de95c663ea) Inuka Asith | Skipped |

**Deferred changes to notification dismissal semantics.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`7fee0260`](https://github.com/InukaAsith/TwinDesk/commit/7fee0260ee7c79ee09ad617f4b3b204c43c956e5) Inuka Asith | Deferred |

**Skipped feed search and fixtures tied to upstream rendering APIs absent here.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`92a1d218`](https://github.com/InukaAsith/TwinDesk/commit/92a1d2189ea856b67fab98d1a75f4155fe26a48c) Inuka Asith | Skipped |
| [`8623c4dd`](https://github.com/InukaAsith/TwinDesk/commit/8623c4dd2325e2665c40a52c859f92829a26167f) Inuka Asith | Skipped |
| [`19edb9b5`](https://github.com/InukaAsith/TwinDesk/commit/19edb9b56cf3fa9c8849a03e18daf1ab56bee810) berce | Skipped |
| [`721c681e`](https://github.com/InukaAsith/TwinDesk/commit/721c681ef5ba4f9e463f29e9b996d7ae0e63fa74) Inuka Asith | Skipped |
| [`898d8caf`](https://github.com/InukaAsith/TwinDesk/commit/898d8caf876dd39bdbfa7bd90957a3c31236160b) Inuka Asith | Skipped |

**Skipped discovery change. No matching Discovery.free peer state.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`3fe556d2`](https://github.com/InukaAsith/TwinDesk/commit/3fe556d2501069861d273084beb64ccbb3866334) Inuka Asith | Skipped |

**Deferred combined sound buffer and sign-in changes to a separate review.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`6f80beaa`](https://github.com/InukaAsith/TwinDesk/commit/6f80beaa06102a0c1eddb98cfcfed1f69d15b89a) Inuka Asith | Deferred |

**Skipped upstream mixer redesign. The receiver volume fix is independent.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`0b2bc2d9`](https://github.com/InukaAsith/TwinDesk/commit/0b2bc2d9124ee5a490c3886b74d9b15d2ef1ed93) Inuka Asith | Skipped |

**Skipped Aether and upstream layout changes, including iPad Home. Preserve fork adaptive panes and visual identity.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`6809b409`](https://github.com/InukaAsith/TwinDesk/commit/6809b409efe980346317233702af2daad229e297) Inuka Asith | Skipped |
| [`d5f55bad`](https://github.com/InukaAsith/TwinDesk/commit/d5f55bad7394b794853e58b15b6cef7cd06e389c) Inuka Asith | Skipped |
| [`77662284`](https://github.com/InukaAsith/TwinDesk/commit/7766228486b674b28642a5a299bdb0bc94035c81) Inuka Asith | Skipped |
| [`673dcdc4`](https://github.com/InukaAsith/TwinDesk/commit/673dcdc4521233c9b7f8cc23cb6ffb25de7f288d) Inuka Asith | Skipped |
| [`d37095e9`](https://github.com/InukaAsith/TwinDesk/commit/d37095e916bb9ad5401adaeb170c11f6af20c634) Inuka Asith | Skipped |
| [`e8aec428`](https://github.com/InukaAsith/TwinDesk/commit/e8aec428f56b3dea6034e382a47535cd9af6f7c0) Inuka Asith | Skipped |
| [`98251c72`](https://github.com/InukaAsith/TwinDesk/commit/98251c72092bb720ef7cf3ef7b5746b7547ca22b) Inuka Asith | Skipped |
| [`2dfda739`](https://github.com/InukaAsith/TwinDesk/commit/2dfda739af8c56e52c24f6a1362eacbc514f3f1e) Inuka Asith | Skipped |
| [`1b9cf46d`](https://github.com/InukaAsith/TwinDesk/commit/1b9cf46d66855920d1e7dea07e6a05a2e6d2055b) Inuka Asith | Skipped |
| [`3f62e960`](https://github.com/InukaAsith/TwinDesk/commit/3f62e960d8a88211fb2864e6a04ccb9a517e8627) Inuka Asith | Skipped |
| [`9c9bfcdc`](https://github.com/InukaAsith/TwinDesk/commit/9c9bfcdc56a5c11d2b44fcebfc1f5f58db328335) Inuka Asith | Skipped |
| [`0a158903`](https://github.com/InukaAsith/TwinDesk/commit/0a15890353bfd654f25f2c3b173ddeebb8f7f174) Inuka Asith | Skipped |
| [`03d3f87e`](https://github.com/InukaAsith/TwinDesk/commit/03d3f87e8b9da153d975c6ee94c5e5bff5c81d96) Inuka Asith | Skipped |
| [`aba6b50a`](https://github.com/InukaAsith/TwinDesk/commit/aba6b50aa5a3ce14c4e285f315c509d4369b4592) Inuka Asith | Skipped |
| [`b234de65`](https://github.com/InukaAsith/TwinDesk/commit/b234de65623156aab3b67b9bdf9ab558f5d75ac6) Inuka Asith | Skipped |
| [`859b29eb`](https://github.com/InukaAsith/TwinDesk/commit/859b29eba1e6a07a6e97b3c69c7cf6731a35e689) Inuka Asith | Skipped |
| [`617c34b9`](https://github.com/InukaAsith/TwinDesk/commit/617c34b9aeb982a3359e004c67c2c5f65287e043) Inuka Asith | Skipped |
| [`445e9758`](https://github.com/InukaAsith/TwinDesk/commit/445e9758fa7c3532a11b89bd563d6dae7c9e722a) Inuka Asith | Skipped |

**Skipped redundant nonfinite duration guard. Mac already checks isfinite.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`a2059425`](https://github.com/InukaAsith/TwinDesk/commit/a20594259ebf996a58b58975098cc93e6280174c) berce | Skipped |
| [`fe5ec491`](https://github.com/InukaAsith/TwinDesk/commit/fe5ec491d55ac0f0867b669cd5df549ba7600094) Inuka Asith | Skipped |

**Skipped cross-profile browser fallback to avoid picking another profile’s URL for the same title.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`bd0e7898`](https://github.com/InukaAsith/TwinDesk/commit/bd0e789811bc0e6560fbf56438040b9b4b0762fd) Rudy Celekli | Skipped |
| [`79ab50ff`](https://github.com/InukaAsith/TwinDesk/commit/79ab50ff74064c7d86632c6bbea631005348e041) Inuka Asith | Skipped |

**Deferred TV control and reconnect changes requiring Accessibility and ADB validation.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`03e68845`](https://github.com/InukaAsith/TwinDesk/commit/03e68845191b29a90a0cec2073c596ff1f49c8da) Vaibhav Gupta | Deferred |
| [`838da6d3`](https://github.com/InukaAsith/TwinDesk/commit/838da6d33cc72028ec21ac9c56a5fdd995b3fe75) Vaibhav Gupta | Deferred |
| [`9230ea81`](https://github.com/InukaAsith/TwinDesk/commit/9230ea813cb3c8a0f687e3d13b65613ef25146e8) Vaibhav Gupta | Deferred |
| [`c4b68a7d`](https://github.com/InukaAsith/TwinDesk/commit/c4b68a7df900e193e10c11372941da5a5b044c7b) Inuka Asith | Deferred |
| [`c7c4ed94`](https://github.com/InukaAsith/TwinDesk/commit/c7c4ed94f8c2ffc650b3a2ef8f1bd6aa57c8fb85) Vaibhav Gupta | Deferred |
| [`684c16c3`](https://github.com/InukaAsith/TwinDesk/commit/684c16c30f7a09bf96df756ca36a1a2d492d458f) Inuka Asith | Deferred |

**Skipped standalone documentation and advisory copy outside the fixes.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`60f01d6f`](https://github.com/InukaAsith/TwinDesk/commit/60f01d6f43efe597bbc0442beba933a99c9110f9) m2kyungmin | Skipped |
| [`3773383c`](https://github.com/InukaAsith/TwinDesk/commit/3773383cfc7f8bc47f79eeac2e3392e88fe0a8d8) Inuka Asith | Skipped |
| [`ad9df68f`](https://github.com/InukaAsith/TwinDesk/commit/ad9df68fe355ed8e36db269d566d50f08aade329) m2kyungmin | Skipped |
| [`d345722c`](https://github.com/InukaAsith/TwinDesk/commit/d345722c4e9fe000354883a1fa9192aa107f0c22) Inuka Asith | Skipped |
| [`ec69ff30`](https://github.com/InukaAsith/TwinDesk/commit/ec69ff305143e6da67d23b1dcd765bc454089d15) Inuka Asith | Skipped |
| [`dd5dc3ef`](https://github.com/InukaAsith/TwinDesk/commit/dd5dc3ef6c5044bfaeee55f3d027cca0ed5a5b60) Inuka Asith | Skipped |
| [`01d9d930`](https://github.com/InukaAsith/TwinDesk/commit/01d9d930ece0ee03308be8b731d4f6c7dd782497) m2kyungmin | Skipped |
| [`0b20033c`](https://github.com/InukaAsith/TwinDesk/commit/0b20033cca973e990c8d8325f5c0a9bc4a17aff5) Inuka Asith | Skipped |

**Skipped aggregate batch merges. Evaluated constituent changes separately.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`696e62ee`](https://github.com/InukaAsith/TwinDesk/commit/696e62ee51bdcdb33ed080fc84bd7bc18c3b3be7) Inuka Asith | Skipped |
| [`70dc5d73`](https://github.com/InukaAsith/TwinDesk/commit/70dc5d73586ae6f2189ed3b6a0be4b20323f636c) Inuka Asith | Skipped |
| [`2713be39`](https://github.com/InukaAsith/TwinDesk/commit/2713be39f3ad97c769770992b60513f864a59ce3) Inuka Asith | Skipped |

**Deferred calls, audio and messaging expansion. Preserve Google Messages for Web and fork media ownership.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`bd87ac3c`](https://github.com/InukaAsith/TwinDesk/commit/bd87ac3c31eb85c7466b68b9a4378aeebf76cfb5) Inuka Asith | Deferred |
| [`1207fbf3`](https://github.com/InukaAsith/TwinDesk/commit/1207fbf3adc304c5b8f3bd1c76c02ed2335becd2) Inuka Asith | Deferred |

**Deferred iPhone ANCS, AMS and related UI. The pairing callback depends on the new Bluetooth bond flow.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`48db614a`](https://github.com/InukaAsith/TwinDesk/commit/48db614a1094cf6dec9953f50e05971f7b2f570a) Inuka Asith | Deferred |
| [`dd16026f`](https://github.com/InukaAsith/TwinDesk/commit/dd16026f70412aa95d435b753292371ad37e8cff) Inuka Asith | Deferred |
| [`5764c29f`](https://github.com/InukaAsith/TwinDesk/commit/5764c29fd1c99c456bc2b642a89c86ad91fec9ad) Inuka Asith | Deferred |
| [`1190f554`](https://github.com/InukaAsith/TwinDesk/commit/1190f5544b56e9e5f747b3c6d65915ddca72ed37) Inuka Asith | Deferred |
| [`626dcabf`](https://github.com/InukaAsith/TwinDesk/commit/626dcabf9bf4f997b4865745a004fa5fab4f5de0) Inuka Asith | Deferred |
| [`8f19ee6d`](https://github.com/InukaAsith/TwinDesk/commit/8f19ee6db4c797a0b631fbcbcd3e5eb2db3d49d1) Inuka Asith | Deferred |

**Skipped Cloudflare deployment change reverted upstream.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`ac78963e`](https://github.com/InukaAsith/TwinDesk/commit/ac78963e48cb146cd33541728c187dea47f1fc51) Inuka Asith | Skipped |
| [`e872c7b4`](https://github.com/InukaAsith/TwinDesk/commit/e872c7b4e769c5a4a8cac26f874fd15c4d87a701) Inuka Asith | Skipped |

**Skipped sms: parser fix. The fork has no corresponding shared/phonelinks.js module.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`75ff19a0`](https://github.com/InukaAsith/TwinDesk/commit/75ff19a08bdcda691e99fc5382c9971caaac3573) Rishabh Sharma | Skipped |
| [`c8dbdcdf`](https://github.com/InukaAsith/TwinDesk/commit/c8dbdcdf31a2631d06ef2600570dd42ad806a420) Inuka Asith | Skipped |

**Skipped redundant reconnect change. Mesh already uses the reconnecting device’s _linkedFor(id).**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`d599fd69`](https://github.com/InukaAsith/TwinDesk/commit/d599fd69cc320cee225e87bde5d701029ed56bd5) DavidGao520 | Skipped |
| [`c3ae8c6a`](https://github.com/InukaAsith/TwinDesk/commit/c3ae8c6a90e45a3efb642bff030eeaffaaaff5a6) DavidGao520 | Skipped |
| [`6139aba4`](https://github.com/InukaAsith/TwinDesk/commit/6139aba4b6a50578aa08cd86a596cb125b9d3885) Inuka Asith | Skipped |

**Deferred Phone hop and USB bridge. New transport and TURN routing require separate lifecycle review.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`613d40aa`](https://github.com/InukaAsith/TwinDesk/commit/613d40aae14c6766f87600a9b45178933cd23a99) Alamgir Sardar | Deferred |
| [`aa58d73c`](https://github.com/InukaAsith/TwinDesk/commit/aa58d73c7722216fb405a6f626278b2173b0febf) Alamgir Sardar | Deferred |
| [`1f84288d`](https://github.com/InukaAsith/TwinDesk/commit/1f84288d49ef1760f19bed1cb0103c6bcd2f174c) Inuka Asith | Deferred |

**Deferred Thunderbolt preference. Discovery, pinned resume and route upgrades need multi-interface hardware and handoff tests.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`2cb79618`](https://github.com/InukaAsith/TwinDesk/commit/2cb79618adfd5c71186d8329916f913f2780b165) nullifyr | Deferred |
| [`20c7cc61`](https://github.com/InukaAsith/TwinDesk/commit/20c7cc617757e43a8ba70172324267e423382471) nullifyr | Deferred |
| [`514e7382`](https://github.com/InukaAsith/TwinDesk/commit/514e738285a61302335b87e620e0deac7474a165) nullifyr | Deferred |
| [`d3cc90d1`](https://github.com/InukaAsith/TwinDesk/commit/d3cc90d16e9457bb61e436b986d61f50db109453) Inuka Asith | Deferred |

**Skipped stale LAN cache fix. Fork Mesh uses live discovery with Tailnet.pick and lacks the upstream peerLan cache.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`c67a4361`](https://github.com/InukaAsith/TwinDesk/commit/c67a436194a2b2b93f3d58b13edf808bc95ec785) Inuka Asith | Skipped |

**Deferred Android unlock. PIN handling, wake policy and virtual-display routing require separate permission and device review.**

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`88eeca24`](https://github.com/InukaAsith/TwinDesk/commit/88eeca24ff24b0b7106f40732fab925b903fb7bb) Inuka Asith | Deferred |

</details>

### Verification

The targeted Node, iOS fixture, Swift type, localization and Android unit checks passed. The Mac Direct and Mesh visual harness reported no problems for the German and English runs.

Device checks still needed before release include iPhone Shortcuts and Back Tap during reconnect and suspension, iPad Shortcuts layout, Android floating IME and granted permissions, remote Caps Lock and fractional scrolling across Direct and Mesh, live Drop and file permissions, and call audio with real players. A Shortcut result indicates local send acceptance. It cannot confirm the gesture or a remote receipt.

## December 27, 2026 · Native fixes through 922ad7f3

Compared InukaAsith/TwinDesk `88eeca24..922ad7f3` (46 commits, including 16 merges) with fork base `c153e69a967bb6751335e62e56a2f8a0987dfb58`. DuoDesk HEAD remained `50125ca0`. The fork keeps its existing pairing flows, app links and Finder Share Extension.

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`549c3b56`](https://github.com/InukaAsith/TwinDesk/commit/549c3b568512ac73ce9d5412b977046ff6510ac5) Rishabh Sharma | Skipped. No `shared/phonelinks.js` or SMS URL handler. SMS thread identifiers are not incoming links. |
| [`e11635eb`](https://github.com/InukaAsith/TwinDesk/commit/e11635eb3999fe2bc669900a88d39126ca37a3c8) Rishabh Sharma | Skipped. No `shared/vcard.js` or BDAY exporter in the fork. |
| [`66c95840`](https://github.com/InukaAsith/TwinDesk/commit/66c95840fdb49fa8031d86cc37f46c0f4a430da0) Rishabh Sharma | Ported BMP core-header dimensions and negative-width rejection with header fixtures. |
| [`1ac12705`](https://github.com/InukaAsith/TwinDesk/commit/1ac12705695610ea593bdcd2e1d046dfa56dba92) Rishabh Sharma | Skipped. No `shared/qrshare.js` or `qrshare-page.js` in the fork. Pairing QR codes have no file-size display. |
| [`f2568c9e`](https://github.com/InukaAsith/TwinDesk/commit/f2568c9ed8de4eec786218063493dde37793c4a6) Rishabh Sharma | Ported destination-first direction in shared, Android and iPhone/iPad search. Omitted ANCS navigation and unrelated catalogue edits. |
| [`fbf063e6`](https://github.com/InukaAsith/TwinDesk/commit/fbf063e6e8c9b66b89d142897737ec4da2319b5f) Rishabh Sharma | Adapted Mac sound forwarding and Android output updates with the follow-up below. Kept the fork’s per-peer mixer ownership, session checks and capture retries. |
| [`07624111`](https://github.com/InukaAsith/TwinDesk/commit/076241110a5a0e643d388f0954b4922a43b06aee) Inuka Asith | Skipped. Neither Mac overview creates upstream’s `iphoneConn` card or calls `UI.iphone.connect()`. The translation scope error has no call site here. |
| [`2e7531d9`](https://github.com/InukaAsith/TwinDesk/commit/2e7531d97e04afc04804914572dfefce8d14c5ad) Inuka Asith | Adapted sender-only suppression for matching Bluetooth defaults. Require a single route, positive Bluetooth evidence at both ends and no explicit selection or local mute. The optional `audio.outs.liveDefault` flag prevents older clients and stale settings lists from suppressing audio. Skipped unrelated guide, plugins and release notes. |
| [`8295af9f`](https://github.com/InukaAsith/TwinDesk/commit/8295af9ff8214492959d422ec431a5921b327b98) Inuka Asith | Adapted Direct and Mesh wireless lookup backoff, idle input-permission probes and Android service rebind after restart. Never disconnect a shared ADB transport or drop the fork’s input and clipboard session. Retry only with the listener grant, outside Companion approval and while the service is active. Omitted shell grants, codec changes and the OEM setup guide. GNOME skipped: Windows/Linux. |

<details>
<summary>Other commits in this range</summary>

| Upstream commit and author | Fork disposition |
| --- | --- |
| [`42d6e398`](https://github.com/InukaAsith/TwinDesk/commit/42d6e39889de6701a5ca1ec0dcf16fa5018d8f88) Rishabh Sharma | Skipped: Windows/Linux. give the full kvm deb its own package name. |
| [`674c8719`](https://github.com/InukaAsith/TwinDesk/commit/674c8719935c59b2daa25aa3914862c6f6752da3) Inuka Asith | Skipped: Windows/Linux. iPhone on Linux: pair over Bluetooth and get its notifications; answer its texts from Messages (Windows and Linux). |
| [`ae9e5529`](https://github.com/InukaAsith/TwinDesk/commit/ae9e5529574909850fa9f99b68e70c153fc6b139) Inuka Asith | Skipped: Windows/Linux. iPhone on Linux: Set up for its messages and contacts, with Tether's steps. |
| [`74e373c4`](https://github.com/InukaAsith/TwinDesk/commit/74e373c43cab71967a906b020a45135d596c10b2) Inuka Asith | Deferred outside this native bug-fix pass. Unlock an Android phone with Touch ID or Windows Hello. |
| [`f37bb52b`](https://github.com/InukaAsith/TwinDesk/commit/f37bb52b719b85ebd3704db0d2be04c3b76b55d4) Inuka Asith | Skipped merge. Individual decisions are recorded separately. Merge #752: Keep the message of an sms: link written with `&body=` (#752, @r1shabhsharma05). |
| [`f04736cf`](https://github.com/InukaAsith/TwinDesk/commit/f04736cf0464336540ed3226bcd4e0ecaa0cfc6a) Inuka Asith | Skipped: Windows/Linux. Merge #751: The Full KVM .deb has its own package name (#751, #663, @r1shabhsharma05). |
| [`3818daf0`](https://github.com/InukaAsith/TwinDesk/commit/3818daf0d7626c4370d2e239d8ad613f2d00fdbb) Inuka Asith | Skipped: Windows/Linux. Full KVM .deb: fpm's own --conflicts and --replaces, and both ways round (#751). |
| [`cc08b552`](https://github.com/InukaAsith/TwinDesk/commit/cc08b5528f85c42866140ee6680efc2bc4099c6f) amirwolf512k | Deferred outside this native bug-fix pass. Persian (fa) on every app, right to left. |
| [`91402289`](https://github.com/InukaAsith/TwinDesk/commit/91402289570441626e0817bd522ee5ef291f14f8) Inuka Asith | Skipped merge. Individual decisions are recorded separately. Merge #756: Keep an impossible birthday out of the vCard BDAY line (#756, #754, @r1shabhsharma05). |
| [`35adfecd`](https://github.com/InukaAsith/TwinDesk/commit/35adfecd2a85846137eb4346a4fb0f2729ede59a) Inuka Asith | Skipped merge. Individual decisions are recorded separately. Merge #757: Read a BMP core header picture size right (#757, #755, @r1shabhsharma05). |
| [`3e193279`](https://github.com/InukaAsith/TwinDesk/commit/3e193279a8fc3aaf0a2272fb0e5b0c5474e4b9ba) Inuka Asith | Skipped merge. Individual decisions are recorded separately. Merge #753: Persian (fa) on every app, right to left (#753, @amirwolf512k). |
| [`50ee6500`](https://github.com/InukaAsith/TwinDesk/commit/50ee6500121cc509982c255a325db5e3bd310e60) Inuka Asith | Skipped upstream release notes. Changelog and credits for #753, #756, #757. |
| [`0dd372d0`](https://github.com/InukaAsith/TwinDesk/commit/0dd372d0d0ca746fd706e12a4249093cf6dab515) Rishabh Sharma | Skipped: Windows/Linux. keep shared folder names usable on windows. |
| [`546613ee`](https://github.com/InukaAsith/TwinDesk/commit/546613eeddac1084fcaaebb13f38a5b8b67ec10a) Rishabh Sharma | Deferred outside this native bug-fix pass. add bluetooth setup guide beside the bluetooth switches. |
| [`3c3da532`](https://github.com/InukaAsith/TwinDesk/commit/3c3da532be2f70ca4ddfd9b90b36a6a719bc4530) Inuka Asith | Deferred outside this native bug-fix pass. Flick: files dragged over the edge are seen leaving and coming in, from phones too; drag out of Photos, Files and Phone Files. |
| [`5d8a2270`](https://github.com/InukaAsith/TwinDesk/commit/5d8a227087056fb364db94b7907fd793a85e9323) icariantk | Deferred outside this native bug-fix pass. The normal packages start again: a phone's unlock no longer needs the Full KVM folder. |
| [`daab4776`](https://github.com/InukaAsith/TwinDesk/commit/daab47768e6552e4c49ed9228028704d18da2d6b) Rishabh Sharma | Skipped merge. Individual decisions are recorded separately. Merge branch 'main' into fix/bluetooth-setup-guide. |
| [`b042e085`](https://github.com/InukaAsith/TwinDesk/commit/b042e085131294752d976c7a1d021f19dc5025d1) icariantk | Deferred outside this native bug-fix pass. Plugins can stream a song or a film to their own pages, and fill the screen with it. |
| [`64186990`](https://github.com/InukaAsith/TwinDesk/commit/641869908449cbe6d0f9350262bf2851997016f5) Inuka Asith | Deferred outside this native bug-fix pass. Plugins on Android and iPhone: a plugin's page on the phone, with the phone's own things, and questions answered there. |
| [`c2db818f`](https://github.com/InukaAsith/TwinDesk/commit/c2db818f46fff0190f0389f7bec944aa0b1932e8) Inuka Asith | Skipped merge. Individual decisions are recorded separately. Merge main. |
| [`ad2b2cc5`](https://github.com/InukaAsith/TwinDesk/commit/ad2b2cc54acd67ae34ddfc89a1bb86a5f1fe68bf) Inuka Asith | Deferred outside this native bug-fix pass. Core.kt: plugin pages back after the merge. |
| [`14751064`](https://github.com/InukaAsith/TwinDesk/commit/1475106449fdc16591d5a2fd7f16536ef7034572) Inuka Asith | Skipped merge. Individual decisions are recorded separately. Merge #772: Plugins on Android and iPhone (#772). |
| [`3b50cdf6`](https://github.com/InukaAsith/TwinDesk/commit/3b50cdf672540b911ee9929195cf76bb89d26844) Inuka Asith | Skipped: Windows/Linux. Merge #765: Keep shared folder names usable on Windows (#765, @r1shabhsharma05). |
| [`d4eb1fe6`](https://github.com/InukaAsith/TwinDesk/commit/d4eb1fe69d060e15f57ba7403bf6ee6dfa1f803e) Inuka Asith | Skipped merge. Individual decisions are recorded separately. Merge #766: QR share sizes round up a unit (#766, @r1shabhsharma05). |
| [`edd3e5db`](https://github.com/InukaAsith/TwinDesk/commit/edd3e5db2ebbb71c4cbe0fdd2180e12e9480d4e0) Inuka Asith | Skipped merge. Individual decisions are recorded separately. Merge #767: Search takes the device after 'to' as the destination (#767, @r1shabhsharma05). |
| [`5479511b`](https://github.com/InukaAsith/TwinDesk/commit/5479511b25d6339a0d24b1555ebb99725296af67) Inuka Asith | Skipped merge. Individual decisions are recorded separately. Merge #771: The normal packages start again (#771, @icariantk). |
| [`69b0d9c5`](https://github.com/InukaAsith/TwinDesk/commit/69b0d9c58d32e847455ca317b77e9495840845b8) Inuka Asith | Skipped merge. Individual decisions are recorded separately. Merge #770: A Bluetooth setup guide beside the Bluetooth switches (#770, @r1shabhsharma05). |
| [`dc3d5f92`](https://github.com/InukaAsith/TwinDesk/commit/dc3d5f920ddb3e8538d309c4bc4b4b0e92a0abae) Inuka Asith | Skipped merge. Individual decisions are recorded separately. Merge #769: No second copy of the sound on a headset both devices share (#769, @r1shabhsharma05). |
| [`5e10526c`](https://github.com/InukaAsith/TwinDesk/commit/5e10526c8a5c0b3990c8b01e3ca76e296f03020f) Inuka Asith | Skipped merge. Individual decisions are recorded separately. Merge #773: Plugins can stream a song or a film to their own pages (#773, @icariantk). |
| [`c42aad9f`](https://github.com/InukaAsith/TwinDesk/commit/c42aad9f535424610d5f3bcb4439151b0ea2b738) Inuka Asith | Deferred outside this native bug-fix pass. Connect an Android phone or tablet: a step-by-step popup like the iPhone's, on Mac, Windows and Linux. |
| [`1ede1a0c`](https://github.com/InukaAsith/TwinDesk/commit/1ede1a0c1f973300bd2401128becac2a1b487621) Vaibhav Gupta | Skipped: Windows/Linux. Show connection status in the Windows tray and expose TV ADB in Mouse settings. |
| [`afd25417`](https://github.com/InukaAsith/TwinDesk/commit/afd25417742e77aebea629c1c7dc3123162ab5bc) Inuka Asith | Deferred outside this native bug-fix pass. The Android and iPhone connection popups in all 17 languages. |
| [`9731c90c`](https://github.com/InukaAsith/TwinDesk/commit/9731c90c6d8f678ed689e01390e60e245ed61c9f) Inuka Asith | Deferred outside this native bug-fix pass. The popups' step numbers on the right side in right-to-left languages. |
| [`97b568e0`](https://github.com/InukaAsith/TwinDesk/commit/97b568e0f6a12a8c5a8f67167bf013ecedc11150) Inuka Asith | Skipped: Windows/Linux. Merge #775: Windows: a green tray dot while something is connected; TV control through ADB in Mouse settings (#775, @vaibhav011286). |
| [`c131fbec`](https://github.com/InukaAsith/TwinDesk/commit/c131fbec6acbc0208b709625f023d47e6483c00e) Inuka Asith | Skipped upstream release notes. Changelog and credits for #775. |
| [`c2d6f6a9`](https://github.com/InukaAsith/TwinDesk/commit/c2d6f6a942b181ad945a1da87edfeb4e9551d89f) Inuka Asith | Deferred outside this native bug-fix pass. Android popup: the two choices are Basic (No ADB, Accessibility) and Advanced (ADB). |
| [`922ad7f3`](https://github.com/InukaAsith/TwinDesk/commit/922ad7f398a32d2cad590aa6e9e5dc78bef535f2) Inuka Asith | Deferred outside this native bug-fix pass. Flick has its own page on the phones and the computers, choose which plugins show on a phone, Android Files tile, fewer waits on iPhone. |

</details>

### Host and device checks

The host checks cover the Mac Direct and Mesh polling cadence, route changes and mute exceptions, search ordering and generated catalogue parity, and BMP dimensions. Android host renders cover light and dark Connection, pairing, Settings and Appearance at compact, Fold and expanded widths.

After merge, check frame timing at 120 Hz, slow draw commands, Fold continuity, QR and address pairing, disconnect and reconnection, a shared Bluetooth headset switching back to the phone speaker, and listener recovery with the grant present and revoked. No change to the release version.

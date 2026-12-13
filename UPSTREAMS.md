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
4. **Skip what isn't ours.** Leave out upstream changelog hunks, release banners, version bumps, update channels, and signing or store settings. The fork keeps its own build number in `ios/ForkBuild.xcconfig`.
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


December 3, 2026. Fork base `047c86b812e49ca427cf5020a13f0d1658ee0f72`.

| Upstream commit and author | Fork disposition |
| --- | --- |
| [f58c8824c3456669e39047a1128b63763e3d6273](https://github.com/InukaAsith/TwinDesk/commit/f58c8824c3456669e39047a1128b63763e3d6273), [@InukaAsith](https://github.com/InukaAsith) | Ported the Deck widgets, dashboard appearance, mobile page shortcuts and Android Settings sections. Android keeps its fold layout and safe insets, and iOS keeps its hinge behavior. Windows and Linux Multi-device now wait for the accepted and matching live selection before opening a computer shortcut, as Mac already did. Build tokens require Electron's OS-backed encryption. Widget responses stay with the requesting control window or Deck connection. Omitted README and changelog changes. |


### DuoDesk v2.5.0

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

Open upstream pull requests #423 and #424 were not merged upstream and were not taken.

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

December 10, 2026. Fork base `a97317b23a0baffb46ad390b936efa7d91ccc121`.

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

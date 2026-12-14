# TwinDesk 168 rollout precheck snapshot (read-only)

- Worktree: `~/orca/tmp/t3-rollout-precheck`, branch `t3-rollout-precheck`
- Base: `local/release-168-integrated` @ `c29b69c91c35a72ba59a476c4e3b06e6230c3e80`
- Written: 2026-12-14, on the build Mac (macOS 27.2.1, build 26B131), adb `37.0.3-16887417`
- Checklist source: lane B2's `ios-headless-install-developer.md` @ `77af854a` (§11 go/no-go)
- Strictly read-only: `devicectl list`/`lockState`, `adb` state reads, profile plist decoding,
  IPA sha and `--verify`, `security find-identity`. No install, sign, build, device write, or push.

**GO/NO-GO here means:** every read-only precondition for installing the 168 IPA (iOS) or the
168 APK (Galaxy) holds. A NO-GO names the one condition that fails; nothing else is assumed.

## Records compared against

| Item | Record | Source |
|---|---|---|
| iOS 168 IPA | 12,746,282 bytes, sha256 `b4bf9898caa718eff70b26a7924b85e66fb8f5a86a8e9399730fe0d5e09d95f4`, stamp `version=3.3.4` | B2 §10 |
| Galaxy 168 APK | `~/orca/workspaces/twindesk-168/rollback-168/galaxy/twindesk-android-full-100168.apk`, 45,046,768 bytes, sha256 `11aaf61a18aaad92c20eb5cacac2b767909f7952ef88b3cecbe8022acc56f2c3`, versionCode `100168` | 171 rollout receipt |
| Mac 168 app | `~/orca/workspaces/twindesk-168/rollback-168/mac/TwinDesk Fork.app`, `CDHash=609ab476495feaff401601bc0d8a8eb0f239c8d3`, bundled APK `11aaf61a…f2c3` (100168) | 171 rollout receipt |

## Summary

| Device | Paired / reachable | Unlocked (if queryable) | Developer Mode | Profiles | Artifact sha | Verdict |
|---|---|---|---|---|---|---|
| iPhone Duo | paired, `localNetwork`, tunnel `disconnected` (usable) | **no** — `passcodeRequired: true` | on (`mode:1`) | app/share/broadcast expire 2026-12-19T12:15:08–10Z | IPA matches record, build 168 verifies | **NO-GO now** (locked); GO once unlocked |
| MJ iPad | paired, `localNetwork`, tunnel `connected` | **no** — `passcodeRequired: true` | on (`mode:1`) | same three, same expiry | IPA matches record, build 168 verifies | **NO-GO now** (locked); GO once unlocked |
| Galaxy | adb state `device` on both transports | no — `mWakefulness=Dozing`, keyguard showing | Developer options on (`1`) | n/a (Android) | installed `f2ae6a5a…` (100169) ≠ 168 record `11aaf61a…` (100168) | **NO-GO for 168** (169 installed; downgrade) |
| Mac (host) | n/a (the signing host) | n/a | n/a | valid to 2026-12-19 | identity, profiles and IPA all present and valid | **GO** |

## iOS: iPhone Duo and MJ iPad

`xcrun devicectl list devices` (physical rows):

```
iPhone Duo  00008160-00191C692EA80036  paired  localNetwork  disconnected  iPhone (iPhone19,4)  iOS 24C65
MJ iPad     00008142-0016603C1A80C01C  paired  localNetwork  connected     iPad Pro 13-inch (M5) (iPad17,3)
```

`developerModeStatus` is `{"enabled":{"mode":1}}` for both. `devicectl device info lockState`:

```
iPhone Duo   deviceIdentifier 514B8CD6-ECAE-5561-B0A5-1E6F341BEA73  passcodeRequired: true  unlockedSinceBoot: true
MJ iPad      deviceIdentifier 790FC972-F060-51C1-BADA-CCD8CE0CA9A2  passcodeRequired: true  unlockedSinceBoot: true
```

Both devices reported a passcode requirement at query time, so neither is confirmed unlocked
(checklist item 1). No screen input or tap was sent; the owner unlocks them.

TwinDesk profiles (`security cms -D` + `plutil`, application-identifier `5H4D7574Z4.io.github.alexfoxtm.twindesk.ios*`):

```
2026-12-19T12:15:08Z  …ios.broadcast
2026-12-19T12:15:09Z  …ios.share
2026-12-19T12:15:10Z  …ios
```

The 3-day renewal window opens 2026-12-16 ~12:15 UTC; before then the install needs no Xcode or
Apple session. Pinned identity is present: `80F731EE19E02914C4634D57E8F7B1ADDDD63FD2 "Apple Development: masterjey@gmail.com (86RNYWFF97)"`.

Stored IPA `~/Library/Application Support/io.github.alexfoxtm.twindesk/ios-developer/TwinDesk.ipa`:
12,746,282 bytes, sha256 `b4bf9898…d95f4` (matches the record), stamp `version=3.3.4`,
`node mac/ios-developer-sign.js --verify <IPA> --expect-build 168` → `{"bundleId":"io.github.alexfoxtm.twindesk.ios","version":"3.3.4"}`, exit 0.
No profile-renewal lock.

## Galaxy (SM-F976U, Android 17)

`adb devices -l` lists `192.168.4.222:5555  device` and the wireless transport
`adb-RFGL81PHQ2H-….…  device`, both `product:q8qsqw model:SM_F976U`; authorized and reachable.
`ro.build.display.id` `CP2A.260605.016.F976USQS4AZK5`. `settings get global development_settings_enabled` → `1`.
Installed `io.github.alexfoxtm.twindesk.android`: `versionCode=100169`, `versionName=3.3.4`,
`lastUpdateTime=2026-12-13 15:29:24`; its `base.apk` streams to sha256
`f2ae6a5a74866d726b0c6f327f1ab09b2ade49b499579612cd1597aff182741c`, the same bytes as the Mac's
bundled 100169 APK. The 168 record APK is `11aaf61a…f2c3` (100168), so the phone is one build ahead
and a 168 install would be a downgrade (the installed package is non-debuggable, `flags=0x0`).
Screen at query: `mWakefulness=Dozing`, `isKeyguardShowing=true`.

## Mac (host)

macOS 27.2.1 (26B131). `/Applications/TwinDesk Fork.app` is `3.3.4` (169), `CDHash=73c6d3c2…`,
`Apple Development: masterjey@gmail.com (86RNYWFF97)`, team `5H4D7574Z4`; bundled APK `f2ae6a5a…` (100169).
The 168 app is kept at `~/orca/workspaces/twindesk-168/rollback-168/mac/TwinDesk Fork.app`
(`CDHash=609ab476…`). `paired.json` exists. The signing identity, all three profiles and the stored
IPA are valid, so the Mac can sign and install today without entering Xcode before
2026-12-16 ~12:15 UTC.

## Not checked

- Installed iOS app build on each device (no `devicectl apps` query this round).
- On-device certificate trust (only appears at first launch after install).
- Wi-Fi/USB stability during a transfer (a read-only listing cannot prove it).

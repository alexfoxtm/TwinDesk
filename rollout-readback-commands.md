# Rollout build readback commands (release 168 lane, verified 2026-12-14)

Read-only. No installs, no screen input, no state changes. Each command below was run once as-is (plus a grep filter where noted) and its real output is quoted.

## Mac — installed app + running process

App path on the owner Mac is `TwinDesk Fork.app` (not `TwinDesk.app`).

```sh
defaults read "/Applications/TwinDesk Fork.app/Contents/Info.plist" CFBundleShortVersionString
defaults read "/Applications/TwinDesk Fork.app/Contents/Info.plist" CFBundleVersion
pgrep -x TwinDesk
ps -p "$(pgrep -x TwinDesk | head -1)" -o pid,comm,etime
```

Verified output:

```text
3.3.4
169
568
  PID COMM             ELAPSED
  568 /Applications/Tw   13:31
```

Readback: Mac installed build is **3.3.4 (169)**, running as pid **568**.

## Galaxy — Android versionCode

Two adb transports point at the same Galaxy (SM_F976U), so `-s` is required.

```sh
adb -s 192.168.4.222:5555 shell dumpsys package io.github.alexfoxtm.twindesk.android
```

Filtered with `grep -i -E "versionCode|versionName|package:"` for the report line. Verified output:

```text
    versionCode=100169 minSdk=29 targetSdk=36
    versionName=3.3.4
```

Readback: Galaxy installed build is **3.3.4 (versionCode 100169)**.
Package line confirmed via `pm list packages`: `package:io.github.alexfoxtm.twindesk.android`.

## iPhone Duo — physical, locked or not

`devicectl device info apps` is read-only and works whether the device is locked or not. The "installed build X by name" signal is the app row: `TwinDesk <bundle-id> <shortVersion> <build>` — a row present with build `168` means installed build 168 by name; no such row means not installed.

Duo UDID: `00008160-00191C692EA80036` (physical iPhone, available/paired).

```sh
xcrun devicectl device info apps --device 00008160-00191C692EA80036
```

Filtered with `grep -i -B2 -A6 -E "twindesk|duodesk|alexfoxtm"`. Verified output row:

```text
TwinDesk     io.github.alexfoxtm.twindesk.ios   3.3.4     168
```

Readback: Duo installed build is **3.3.4 (168)** by name.

## MJ iPad — physical, locked or not

Same rule: the app row is the install signal; works locked or not.

MJ iPad UDID: `00008142-0016603C1A80C01C` (iPad Pro 13-inch M5, available/paired).

```sh
xcrun devicectl device info apps --device 00008142-0016603C1A80C01C
```

Filtered identically. Verified output row:

```text
TwinDesk     io.github.alexfoxtm.twindesk.ios   3.3.4     168
```

Readback: MJ iPad installed build is **3.3.4 (168)** by name.

## Summary

| Device | Command key | Verified build |
|---|---|---|
| Mac | `defaults read …/TwinDesk Fork.app/… CFBundle{ShortVersionString,Version}` + `pgrep -x TwinDesk` | 3.3.4 (169), pid 568 |
| Galaxy | `adb -s 192.168.4.222:5555 shell dumpsys package io.github.alexfoxtm.twindesk.android` | 3.3.4 (100169) |
| iPhone Duo | `devicectl device info apps --device 00008160-00191C692EA80036` | 3.3.4 (168) |
| MJ iPad | `devicectl device info apps --device 00008142-0016603C1A80C01C` | 3.3.4 (168) |

Matches last reported: Mac 169, Galaxy 100169, Duo/iPad 168.

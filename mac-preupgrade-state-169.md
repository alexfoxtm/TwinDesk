# Mac pre-upgrade state — TwinDesk Fork 3.3.4 (169)

Captured 2026-12-14 ~06:45 UTC-adjacent local time, BEFORE the next rollout installs over
`/Applications/TwinDesk Fork.app`. Read-only queries only; no secret file contents were read
(structure = top-level JSON keys only). A later readback after the upgrade can re-run the
commands in § Commands and diff against the values below to prove user data survived.

## Installed app

| Field | Value |
|---|---|
| Path | `/Applications/TwinDesk Fork.app` |
| `CFBundleShortVersionString` | `3.3.4` |
| `CFBundleVersion` | `169` |
| `CFBundleIdentifier` | `io.github.alexfoxtm.twindesk` |
| `Info.plist` mtime/size/inode | Dec 13 15:20:43 2026 / 3931 bytes / inode 357429434 |
| CDHash (sha256) | `73c6d3c26dec963359e010aa7c824406b38dffef` |
| Authority | `Apple Development: masterjey@gmail.com (86RNYWFF97)` |
| TeamIdentifier | `5H4D7574Z4` |
| Signed Time | Dec 13, 2026 at 3:20:52 PM |
| `spctl -a` | `rejected` (expected: Apple Development signature, exit 3) |

## Running processes (main pid)

Main process pid **`568`** (`/Applications/TwinDesk Fork.app/Contents/MacOS/TwinDesk`,
`SingletonLock -> Mac-Studio.local-568`). Helpers observed: `macshare-helper-multi` (974),
`twindesk-network` (1012), `twindesk-ios-control watch` (1030), `macshare-calls` (1166),
`twindesk-gmessages` (1171), `twindesk-gmessages-transport` (1187).

## userData directory

Path: `~/Library/Application Support/io.github.alexfoxtm.twindesk`

| File | inode | size | mtime | structure (top-level keys only) |
|---|---|---|---|---|
| `paired.json` | 205120441 | 486 | Nov 25 10:19:00 2026 | list len=2 |
| `settings.json` | 367826393 | 25319 | Dec 14 06:22:35 2026 | dict, 47 keys incl. app/clipboard/drive/phone/pairAsk |
| `phone-return.json` | 205098627 | 46 | Nov 25 10:12:13 2026 | dict `['id']` |
| `multi.json` | 367826394 | 1307 | Dec 14 06:22:35 2026 | dict `['imported','layout','layoutDisplays','mesh','on']` |
| `paired-mesh.json` | 367852520 | 1092 | Dec 14 06:30:30 2026 | list len=4 |
| `phone-return-mesh.json` | 238004628 | 72 | Dec 6 07:13:12 2026 | list len=1 |
| `local-api.json` | 367852408 | 120 | Dec 14 06:30:30 2026 | dict `['key','port','url']` |
| `outbox.json` | 367852571 | 81 | Dec 14 06:30:30 2026 | dict `['entries','last']` |

**Already missing:** `hosts.json` and `mesh.json` do not exist in userData (mesh state lives in
`multi.json` / `paired-mesh.json` / `phone-return-mesh.json` instead).

## Bundled Galaxy APK (inside installed Mac app)

- Path: `Contents/Resources/app/mac/vendor/twindesk-android-full.apk`
- `versionCode='100169'`, `versionName='3.3.4'`, package `io.github.alexfoxtm.twindesk.android`
- sha256 `f2ae6a5a74866d726b0c6f327f1ab09b2ade49b499579612cd1597aff182741c`
- size 45088888, mtime Dec 13 15:20:42 2026, inode 357429160

## Kept rollback artifacts (`~/orca/workspaces/twindesk-168`)

| Artifact | Path | Value |
|---|---|---|
| Mac 168 app | `rollback-168/mac/TwinDesk Fork.app` | build `168`, CDHash `609ab476495feaff401601bc0d8a8eb0f239c8d3`, team `5H4D7574Z4`, signed Dec 13 10:25:28 AM |
| Galaxy 100168 APK | `rollback-168/galaxy/twindesk-android-full-100168.apk` | sha256 `11aaf61a18aaad92c20eb5cacac2b767909f7952ef88b3cecbe8022acc56f2c3`, size 45046768 |
| iOS 168 product | `products-168/TwinDesk.app` | `io.github.alexfoxtm.twindesk.ios` 3.3.4 (168), CDHash `c0b70d54c485f87eb3307af60f0cdf6e629ce868`, team `5H4D7574Z4` |
| 170 IPA | `artifacts/TwinDesk-170-ee986136.ipa` | sha256 `fcdf38ac4fc13f4ccc6c073a8c310068d1bd77a55aa18b52fcf8da8e158ec6dd`, size 12850474 |

## Commands (reproducible readback)

```sh
APP="/Applications/TwinDesk Fork.app"
/usr/libexec/PlistBuddy -c "Print CFBundleShortVersionString" "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Print CFBundleVersion" "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Print CFBundleIdentifier" "$APP/Contents/Info.plist"
stat -f "%N mtime=%Sm size=%z inode=%i" "$APP/Contents/Info.plist"
codesign -d --verbose=4 "$APP" 2>&1 | grep -E '^(Identifier|CDHash|TeamIdentifier)|^Authority=Apple Development|Signed Time'
spctl -a -vv "$APP" 2>&1
pgrep -fl -i twindesk
UD="$HOME/Library/Application Support/io.github.alexfoxtm.twindesk"
for f in paired.json settings.json phone-return.json multi.json paired-mesh.json phone-return-mesh.json local-api.json outbox.json; do
  stat -f "%N inode=%i size=%z mtime=%Sm" "$UD/$f"
done
ls "$UD/hosts.json" "$UD/mesh.json" 2>&1  # expected: No such file
APK="$APP/Contents/Resources/app/mac/vendor/twindesk-android-full.apk"
shasum -a 256 "$APK"
~/Library/Android/sdk/build-tools/37.0.0/aapt dump badging "$APK" | head -1
K="$HOME/orca/workspaces/twindesk-168"
codesign -d --verbose=4 "$K/rollback-168/mac/TwinDesk Fork.app" 2>&1 | grep -E '^CDHash='
shasum -a 256 "$K/rollback-168/galaxy/twindesk-android-full-100168.apk"
codesign -d --verbose=4 "$K/products-168/TwinDesk.app" 2>&1 | grep -E '^CDHash='
shasum -a 256 "$K/artifacts/TwinDesk-170-ee986136.ipa"
```

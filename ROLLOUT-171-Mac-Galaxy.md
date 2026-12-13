# TwinDesk 171 rollout: Mac + Galaxy acceptance and rollback

Receipt for the next fork rollout. Written 2026-12-13 against the installed state
(Mac and Galaxy both on 169) and the 171 candidate checkout.

- **Candidate:** `local/twindesk-build-169` at
  `/Users/AleksandrSlobodanyuk/orca/tmp/twindesk-build-169`,
  HEAD `5e4cdc72025c5db0c058f1bd54a0d806134f7e6e` ("Stage local test candidate build 171").
  The folder name is stale: its `ios/ForkBuild.xcconfig` reads `CURRENT_PROJECT_VERSION = 171`.
- **Do not install from this receipt's worktree.** This worktree (`t3/b04e9d2a`) reads
  `CURRENT_PROJECT_VERSION = 168`, below the installed 169, so `mac/fork-install.sh`
  would stop at `require_newer_fork_build`.
- **Reviewed install route:** `mac/fork-install.sh` in the candidate checkout.
  It builds Android, then Mac, installs the Mac app (quit, archive, copy, verify, open,
  verify pid/build), then installs the phone APK in place with `adb install -r`.

Anything marked **verified** was read read-only while writing this. Anything marked
**confirm at install** cannot be known until the 171 artifacts exist.

## 0. Facts recorded at authoring (verified 2026-12-13)

| Item | Readback |
|---|---|
| Installed Mac app | `/Applications/TwinDesk Fork.app`, `3.3.4` (169), `io.github.alexfoxtm.twindesk` |
| Mac signature | `CDHash=73c6d3c26dec963359e010aa7c824406b38dffef`, `Apple Development: masterjey@gmail.com (86RNYWFF97)`, team `5H4D7574Z4` |
| Mac running pid | `34737` (`/Applications/TwinDesk Fork.app/Contents/MacOS/TwinDesk`) |
| Mac bundled APK | `Contents/Resources/app/mac/vendor/twindesk-android-full.apk`, sha256 `f2ae6a5a74866d726b0c6f327f1ab09b2ade49b499579612cd1597aff182741c`, versionCode `100169` |
| Mac data directory | `~/Library/Application Support/io.github.alexfoxtm.twindesk` (inode `171099826`, 22 MB; `paired.json` sha256 `abeb3c8e3fed4449bd7e33dd764eaa0959fdd8e5fe6ebe4463213e021a9c75df`) |
| Mac log | `~/Library/Logs/AlexfoxtmTwinDesk/TwinDesk.log`; start line is `---- TwinDesk 3.3.4 started (...)`, **no build number** |
| Galaxy | `192.168.4.222:5555`, SM-F976U (`q8qsqw`), Android 17, build `F976USQS4AZK5` |
| Galaxy installed app | `io.github.alexfoxtm.twindesk.android` versionCode `100169`, versionName `3.3.4`, `firstInstallTime=2026-11-10 17:02:34`, `lastUpdateTime=2026-12-13 15:29:24`, `dataDir=/data/user/0/io.github.alexfoxtm.twindesk.android`, pid `19673` |
| Galaxy installed APK | pulled with `adb pull` and hashed: `f2ae6a5a…182741c` (same bytes as the Mac's bundled APK) |
| Galaxy flags | `flags=0x0` (release, not debuggable), so `adb install -d` cannot downgrade it |
| iOS installed | MJ iPad `00008142-0016603C1A80C01C`: `io.github.alexfoxtm.twindesk.ios` `3.3.4` (168) |
| adb | `37.0.3-16887417`; an `emulator-5554` is also attached, so always pass `-s`/`--device` |

Saved rollback artifacts already on disk (all `codesign --verify --deep --strict` clean):

| Target | Path | Identity |
|---|---|---|
| Mac 168 app | `~/orca/workspaces/twindesk-168/rollback-168/mac/TwinDesk Fork.app` | `CDHash=609ab476495feaff401601bc0d8a8eb0f239c8d3`, bundled APK `11aaf61a18aaad92c20eb5cacac2b767909f7952ef88b3cecbe8022acc56f2c3` (100168) |
| Galaxy 100168 APK | `~/orca/workspaces/twindesk-168/rollback-168/galaxy/twindesk-android-full-100168.apk` | sha256 `11aaf61a…f2c3`, versionCode `100168`, versionName `3.3.4` |
| iOS 168 product | `~/orca/workspaces/twindesk-168/products-168/TwinDesk.app` | `io.github.alexfoxtm.twindesk.ios`, `3.3.4` (168), `CDHash=c0b70d54c485f87eb3307af60f0cdf6e629ce868`, team `5H4D7574Z4` |

No 169 copy is kept in the rollout folder yet; step 1 creates it. A spare 169 copy
already exists at
`~/Projects/mj/bobo-audio/twindesk-build/mac/dist/previous-before-5e4cdc72/TwinDesk Fork.app`
(same `CDHash=73c6d3c2…` as the installed app), but `mac/dist/` is gitignored build
output and can be overwritten, so do not rely on it alone.

## 1. Before: save the installed state

Use one durable folder; `mac/dist/` is gitignored and can be archived over.

```sh
KEEP="$HOME/orca/workspaces/twindesk-171"
mkdir -p "$KEEP/rollback-169/mac" "$KEEP/rollback-169/galaxy"
APP="/Applications/TwinDesk Fork.app"
S=192.168.4.222:5555
```

### Mac

```sh
plutil -extract CFBundleShortVersionString raw "$APP/Contents/Info.plist"
plutil -extract CFBundleVersion raw "$APP/Contents/Info.plist"
codesign -dvvv "$APP" 2>&1 | grep -E '^(Identifier|CDHash|TeamIdentifier)|^Authority=Apple Development'
shasum -a 256 "$APP/Contents/Resources/app/mac/vendor/twindesk-android-full.apk"
pgrep -f "$APP/Contents/MacOS/TwinDesk"
stat -f 'inode=%i' "$HOME/Library/Application Support/io.github.alexfoxtm.twindesk"
shasum -a 256 "$HOME/Library/Application Support/io.github.alexfoxtm.twindesk/paired.json"
ditto "$APP" "$KEEP/rollback-169/mac/TwinDesk Fork.app"
codesign --verify --deep --strict "$KEEP/rollback-169/mac/TwinDesk Fork.app"
```

Expected now: `3.3.4`, `169`, `CDHash=73c6d3c2…`, APK `f2ae6a5a…`, pid `34737`,
inode `171099826`, `paired.json` `abeb3c8e…`, and a clean signature check.
Record the pid and the inode in the rollout notes: step 2 compares against them.
`ditto`, not `cp`: it keeps the signature and the resource forks.

### Galaxy

```sh
adb -s $S shell dumpsys package io.github.alexfoxtm.twindesk.android \
  | grep -E 'versionCode=|versionName=|firstInstallTime|lastUpdateTime|dataDir='
adb -s $S shell pidof io.github.alexfoxtm.twindesk.android
adb -s $S pull "$(adb -s $S shell pm path io.github.alexfoxtm.twindesk.android \
  | sed -n 's/^package://p' | head -1)" "$KEEP/rollback-169/galaxy/base-100169.apk"
shasum -a 256 "$KEEP/rollback-169/galaxy/base-100169.apk"
```

Expected now: `versionCode=100169`, `firstInstallTime=2026-11-10 17:02:34`,
`dataDir=/data/user/0/io.github.alexfoxtm.twindesk.android`, pid `19673`,
APK `f2ae6a5a…`. The pull works: `base.apk` was pulled and hashed at authoring.

### iOS (rollback copy only)

No copy is needed; the 168 product is already saved (table above). Record again:

```sh
plutil -extract CFBundleVersion raw "$HOME/orca/workspaces/twindesk-168/products-168/TwinDesk.app/Info.plist"
codesign -dvvv "$HOME/orca/workspaces/twindesk-168/products-168/TwinDesk.app" 2>&1 | grep -E '^CDHash='
```

Expected: `168`, `CDHash=c0b70d54…`.

## 2. Install the Mac app and prove it

From the 171 candidate checkout (clean, so no `--allow-dirty`):

```sh
cd /Users/AleksandrSlobodanyuk/orca/tmp/twindesk-build-169
mac/fork-install.sh --dry-run --device 192.168.4.222:5555   # read the printed commands first
mac/fork-install.sh --device 192.168.4.222:5555
```

`--device` is required in practice: `emulator-5554` is also attached, and a bare adb
command fails with `adb: more than one device/emulator`.
The script installs the Mac app first and only then the phone, so a phone failure
leaves the Mac install in place.

Expected lines in the run (exact wording from `mac/fork-install.sh`):

- `commit 5e4cdc72 5e4cdc72… io.github.alexfoxtm.twindesk Stage local test candidate build 171`
- `android: assembleFullRelease -> twindesk-full-3.3.4-5e4cdc72-full.apk`
- `mac: signature ok`
- `mac: bundled apk matches <sha256>`
- `mac: moving installed app to …/mac/dist/previous-before-5e4cdc72/installed`
- `mac: installed signature ok`
- `mac: confirmed new main process (pid <new>, CFBundleVersion 171)`
- `phone: install -r on 192.168.4.222:5555`
- `phone: installed on 192.168.4.222:5555`
- `no warnings or errors since start` (Mac log)

It quits and reopens the app itself, and it fails if the old pid survives
(`--quit-timeout` defaults to 45 s, asked twice).

Manual readback after the run:

```sh
APP="/Applications/TwinDesk Fork.app"
plutil -extract CFBundleShortVersionString raw "$APP/Contents/Info.plist"   # 3.3.4
plutil -extract CFBundleVersion raw "$APP/Contents/Info.plist"              # 171
codesign --verify --deep --strict "$APP" && echo signature-ok
pgrep -f "$APP/Contents/MacOS/TwinDesk"                                     # one pid, not 34737
stat -f 'inode=%i' "$HOME/Library/Application Support/io.github.alexfoxtm.twindesk"  # 171099826
shasum -a 256 "$HOME/Library/Application Support/io.github.alexfoxtm.twindesk/paired.json"  # abeb3c8e…
grep 'started' "$HOME/Library/Logs/AlexfoxtmTwinDesk/TwinDesk.log" | tail -1
```

Acceptance: the pid changed, `CFBundleVersion` is `171`, the data directory inode and
`paired.json` hash are unchanged (same profile: `mac/store.js` fixes
`profileName = 'io.github.alexfoxtm.twindesk'`, and `MACSHARE_PROFILE` is unset), and the
last log start line has a new timestamp. The log line cannot prove the build; `plutil` does.
Do not confuse the older `Waypair TwinDesk` / `WaypairTwinDesk` folders with the live profile.

If the app must be restarted by hand:

```sh
osascript -e 'if application id "io.github.alexfoxtm.twindesk" is running then tell application id "io.github.alexfoxtm.twindesk" to quit'
open "/Applications/TwinDesk Fork.app"
```

## 3. Install the Galaxy app in place and prove it

Normally the same `fork-install.sh` run in step 2 does this with
`adb -s 192.168.4.222:5555 install -r <apk>`. To retry the phone only, after the Mac is
already 171 and the APK matches the one bundled in it:

```sh
mac/fork-install.sh --android-only --device 192.168.4.222:5555
```

(`--android-only` implies `--skip-android --skip-mac`, requires `--device`, and refuses
`--no-install`.) Manual equivalent of the in-place install:

```sh
adb -s $S install -r /Users/AleksandrSlobodanyuk/orca/tmp/twindesk-build-169/android/dist/twindesk-full-3.3.4-5e4cdc72-full.apk
```

Expected: `Success`. Then restart and read back:

```sh
adb -s $S shell dumpsys package io.github.alexfoxtm.twindesk.android \
  | grep -E 'versionCode=|versionName=|firstInstallTime|lastUpdateTime|dataDir='
adb -s $S shell am start -n io.github.alexfoxtm.twindesk.android/com.twindesk.android.MainActivity
adb -s $S shell pidof io.github.alexfoxtm.twindesk.android
adb -s $S logcat -b crash -d | grep io.github.alexfoxtm.twindesk.android
```

Acceptance: `versionCode=100171`, `versionName=3.3.4`, a new pid (install kills the old
one; `19673` will be gone), `firstInstallTime` still `2026-11-10 17:02:34`, the same
`dataDir`, and no crash-buffer line for the package. `install -r` keeps app data, so an
unchanged `firstInstallTime` plus the same `dataDir` is the no-wipe proof; the final proof
is manual: the Mac peer is still listed without entering a new pairing code.

**Confirm at install:** the 171 APK does not exist yet (the candidate's `android/dist/` is
empty), so its sha256, its `versionCode=100171` badging, and the new pid are unknown now.

## 4. Rollback

Roll back per device. The install script is not the rollback route: it refuses an older
build at `require_newer_fork_build`. Quit the app first and keep every copy; never `rm`.

### Mac (169, and 168 if a device must go back one more step)

```sh
osascript -e 'if application id "io.github.alexfoxtm.twindesk" is running then tell application id "io.github.alexfoxtm.twindesk" to quit'
# wait until this prints nothing before moving the app
pgrep -f "/Applications/TwinDesk Fork.app/Contents/MacOS/TwinDesk" || true
mkdir -p "$KEEP/failed-171/mac"
mv "/Applications/TwinDesk Fork.app" "$KEEP/failed-171/mac/TwinDesk Fork.app"
ditto "$KEEP/rollback-169/mac/TwinDesk Fork.app" "/Applications/TwinDesk Fork.app"
codesign --verify --deep --strict "/Applications/TwinDesk Fork.app"
open "/Applications/TwinDesk Fork.app"
plutil -extract CFBundleVersion raw "/Applications/TwinDesk Fork.app/Contents/Info.plist"   # 169
pgrep -f "/Applications/TwinDesk Fork.app/Contents/MacOS/TwinDesk"
shasum -a 256 "$HOME/Library/Application Support/io.github.alexfoxtm.twindesk/paired.json"   # still abeb3c8e…
```

For 168, use `~/orca/workspaces/twindesk-168/rollback-168/mac/TwinDesk Fork.app` and
expect `CFBundleVersion 168` and `CDHash=609ab476…`. The data directory is untouched by
a rollback, so the pairing survives; confirm the hash above and that the app still lists
its peers.

A second automatic copy of the 169 app is made by the install at
`<candidate>/mac/dist/previous-before-5e4cdc72/installed/TwinDesk Fork.app`. Treat it as
a spare only: `mac/dist/` is gitignored and can be overwritten.

### Galaxy

Kept artifact: `~/orca/workspaces/twindesk-168/rollback-168/galaxy/twindesk-android-full-100168.apk`
(sha256 `11aaf61a…f2c3`, versionCode `100168`).

In place is expected to fail, because the app is release (`flags=0x0`):

```sh
adb -s $S install -r ~/orca/workspaces/twindesk-168/rollback-168/galaxy/twindesk-android-full-100168.apk
# expected: Failure [INSTALL_FAILED_VERSION_DOWNGRADE]
adb -s $S install -r -d ~/orca/workspaces/twindesk-168/rollback-168/galaxy/twindesk-android-full-100168.apk
# expected to fail too: -d is for debuggable packages only
```

The working rollback wipes app data; say so before doing it:

```sh
adb -s $S uninstall io.github.alexfoxtm.twindesk.android
adb -s $S install ~/orca/workspaces/twindesk-168/rollback-168/galaxy/twindesk-android-full-100168.apk
adb -s $S shell am start -n io.github.alexfoxtm.twindesk.android/com.twindesk.android.MainActivity
adb -s $S shell dumpsys package io.github.alexfoxtm.twindesk.android | grep -E 'versionCode=|firstInstallTime'
```

After this, `versionCode=100168`, `firstInstallTime` is new, and the phone must be paired
again. That is the rollback cost, not a fault.

### iOS

Kept artifact: `~/orca/workspaces/twindesk-168/products-168/TwinDesk.app` (168,
`CDHash=c0b70d54…`). `devicectl install app` has no downgrade option:

```sh
IPAD=00008142-0016603C1A80C01C
xcrun devicectl device install app --device $IPAD ~/orca/workspaces/twindesk-168/products-168/TwinDesk.app
xcrun devicectl device uninstall app --device $IPAD io.github.alexfoxtm.twindesk.ios
xcrun devicectl device install app --device $IPAD ~/orca/workspaces/twindesk-168/products-168/TwinDesk.app
```

The first command may fail on an older build; the uninstall drops app data. **A downgrade
on iOS is unverified**, and no 168 IPA is kept (only the `.app`; the artifacts folder holds
a 170 IPA). Restart after a successful install:

```sh
xcrun devicectl device process launch --device $IPAD io.github.alexfoxtm.twindesk.ios
```

## 5. Expected failures and what each means

| Message | Meaning | Action |
|---|---|---|
| `fork build 168 must exceed installed Mac build 169; bump ios/ForkBuild.xcconfig` | Installing from an unbumped checkout (this worktree) | Install from the 171 checkout, not here |
| `APK metadata must match 3.3.4 (versionCode 100171); rebuild without --skip-android` | The APK on disk is from another build | Rebuild without `--skip-android` |
| `no apk for this commit at android/dist/twindesk-full-3.3.4-5e4cdc72-full.apk` | `--skip-android` with no APK for this commit | Run without `--skip-android` |
| `the commit APK must match the APK bundled in the installed Mac` | `--android-only` retry while the Mac is not 171, or the APK differs | Install the Mac 171 first |
| `mac: main process is running (pid N); refusing to replace the app` / `still running after two quits` | A dialog or helper kept the app alive | Quit it by hand, rerun |
| `installed app failed the signature check; not opening it` | The copy is bad; the script already put the previous app back | Check the certificate, redo the build |
| `adb: more than one device/emulator` | `emulator-5554` plus the Galaxy | Pass `--device 192.168.4.222:5555` |
| `Failure [INSTALL_FAILED_VERSION_DOWNGRADE]` | Rollback to 100168 in place | Uninstall then install (wipes data) |
| `Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE]` | The APK was signed with another key | Do not force it; use the artifact signed for this device |
| `phone: install failed; the Mac app was left installed` | Phone install failed after a good Mac install | Fix adb/APK, then `--android-only --device …` |
| `phone: crash buffer mentions io.github.alexfoxtm.twindesk.android` | The phone app crashed after install | Read `adb -s $S logcat -b crash -d` |
| `mac log: no start line for this launch` | The log was not written or rotated | Trust `plutil` and `pgrep` instead; check the log path |
| `mac log: warnings, errors, or crashes since start` | WARN/ERROR/`[crash]` after the last start line | Read the printed lines before accepting |

## 6. Still unverified (confirm at install time)

- The 171 Mac app and APK do not exist yet: their sha256, the APK badging (`100171`), the new pid, and the new CDHash.
- Whether the iOS install accepts the 168 product over 171 in place, or needs the uninstall. No 168 IPA is kept.
- Whether the Galaxy app still lists its paired Mac after `install -r` (the manual no-wipe check).
- That the 100168 APK's signing key matches the installed 100169 build (else `INSTALL_FAILED_UPDATE_INCOMPATIBLE`).

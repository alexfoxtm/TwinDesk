# TwinDesk 172 rollout runbook (draft, round 2/3)

Status: **draft for review. Nothing in this file has been executed.** Round 2/3 added fail-closed
guards to every pasted block, a stale-mount guard for the DMG, and pinned the `devicectl apps` row
from lane D's verified table (`t3-readback-cmds` `ec251117`). The `[FINAL-SHA]` values stay open
until the final staging; round 3 verifies the file against the final artifacts.

Build under rollout: fork build **172** (`ios/ForkBuild.xcconfig` `CURRENT_PROJECT_VERSION`),
version 3.3.4, Android `versionCode` **100172**, iOS app/Share/Broadcast build 172.

Assembled from:

- Lane B2, `ios-headless-install-developer.md` @ `77af854a` (branch `t3-headless-verify`): the
  `iossign-host` path, argv, prerequisite ordering, failure modes, go/no-go.
- 168 rollout precheck, `rollout-precheck-168.md` @ `bf25f153` (branch `t3-rollout-precheck`):
  device identities, lock/Developer Mode/profile state, Mac host state.
- Staging receipt, round 1/3: `~/orca/tmp/t3-stage-172-receipt/receipt.md`: the build-172
  artifacts and their provisional digests.
- This tree: `mac/fork-install.sh`, `mac/build-dmg.sh`, `mac/scripts/stage-ios-ipa.sh`,
  `mac/build-app.sh`: installer and staging mechanics.

Scope: install, readback and rollback on the Mac, the Galaxy, iPhone Duo and MJ iPad. Out of
scope: new builds or signing changes (unless the IPA must be re-staged), pairing changes, screen
input or taps, messaging, pushes, releases.

---

## 0. Variables and digest ledger

Run every command from the final rollout checkout (the round-3 commit on `t3-install-runbook`),
with the 172 artifacts staged. Export once per shell. `set -eu` is repeated at the top of every
block, so a block pasted on its own also fails closed: a failed check stops that block before the
next write.

```sh
set -eu                                          # fail closed: a failed check stops the block
FINAL="$PWD"                                    # final rollout checkout
STAGE="$HOME/orca/tmp/t3-stage-172-receipt"      # round-1 staging dir; round 3 records the final one
STORE="$HOME/Library/Application Support/io.github.alexfoxtm.twindesk/ios-developer"
USER_DATA="$HOME/Library/Application Support/io.github.alexfoxtm.twindesk"
RB168="$HOME/orca/workspaces/twindesk-168/rollback-168"
RB172="$HOME/orca/workspaces/twindesk-172/rollback-172"
UDID_DUO=00008160-00191C692EA80036
UDID_IPAD=00008142-0016603C1A80C01C
SERIAL=192.168.4.222:5555                        # Galaxy; re-read from: adb devices -l
```

Digest ledger. `[FINAL-SHA]` is filled from the final staging; the round-1 provisional values
below are shown only to catch a wrong artifact and are **not** the rollout record.

| Artifact | Record | Final digest |
|---|---|---|
| Mac app `mac/dist/TwinDesk Fork.app` | CDHash (`codesign -dvvv`) | `[FINAL-SHA]` |
| Mac DMG `mac/dist/TwinDesk-Fork-3.3.4-arm64.dmg` | sha256 | `[FINAL-SHA]` |
| Android APK `android/dist/twindesk-full-3.3.4-<short>-full.apk` | sha256 | `[FINAL-SHA]` |
| iOS IPA `TwinDesk.ipa` (+ `.stamp`) | sha256 | `[FINAL-SHA]` |

Round-1 provisional (staging receipt, not final): DMG `377758b96452f1368490e600a6d1eeba8e37a53d2a84951b2e8abc68388ba5ea`,
APK `9610c3f204ac1d5cc7d8c6b12fafe27da2c324a9a4c7846bd80061b0e88f93ca`,
IPA `f921bb39b7136f48f23e89db2d58d599d7268249d8f769ac2fb80fea71f51abe`.

---

## 1. Preconditions

The owner unlocks and confirms on screen. **The operator sends no taps or screen input.**

| # | Precondition | Applies to | Check |
|---|---|---|---|
| 1 | Device unlocked and kept unlocked for the run | Duo, iPad | `xcrun devicectl device info lockState --device <UDID>`: `passcodeRequired: false` |
| 2 | Device awake and keyguard cleared | Galaxy | `adb -s "$SERIAL" shell dumpsys window \| grep -i keyguard`; `dumpsys power \| grep mWakefulness` |
| 3 | Developer Mode on | Duo, iPad | devicectl row shows it; precheck read `mode:1` |
| 4 | Paired and on a usable transport (USB `wired`, or `localNetwork` with tunnel `connected`/`disconnected`) | Duo, iPad | `xcrun devicectl list devices` |
| 5 | "Trust This Computer" accepted (first cabled connection) | Duo, iPad | `pairingState: paired` |
| 6 | TwinDesk profiles valid **to 2026-12-19** (app/share/broadcast, expiring 12:15:08–10Z) | Duo, iPad | profile loop in §2 |
| 7 | **Xcode boundary 2026-12-16**: before ~12:15 UTC no Xcode or Apple session is needed; after it, Xcode must be signed in to team `5H4D7574Z4` (or accept the account-skip path while profiles stay valid); after 2026-12-19 a working renewal is required | Duo, iPad | `date -u`; profile loop |
| 8 | Pinned identity `86RNYWFF97` present | Mac | `security find-identity` in §2 |
| 9 | No renewal lock and no other TwinDesk/Xcode signing run | Mac | §2 |
| 10 | Compile slot held only if the IPA must be re-staged (a build) | Mac | `~/orca/tmp/twindesk-compile-slot` (AGENTS.md § 1.2) |
| 11 | `adb` authorized (`device`, not `unauthorized`/`offline`) | Galaxy | `adb devices -l` |

Records at precheck time (2026-12-14): Duo `00008160-00191C692EA80036` (CoreDevice
`514B8CD6-ECAE-5561-B0A5-1E6F341BEA73`, iPhone19,4, iOS 24C65); MJ iPad
`00008142-0016603C1A80C01C` (CoreDevice `790FC972-F060-51C1-BADA-CCD8CE0CA9A2`, iPad Pro 13-inch
(M5), iPad17,3); Galaxy SM-F976U, Android 17, `CP2A.260605.016.F976USQS4AZK5`.

---

## 2. Read-only pre-flight (all devices)

```sh
set -eu
xcrun devicectl list devices
xcrun devicectl device info lockState --device "$UDID_DUO"
xcrun devicectl device info lockState --device "$UDID_IPAD"
adb devices -l

security find-identity -v -p codesigning | grep '80F731EE19E02914C4634D57E8F7B1ADDDD63FD2'

for f in "$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"/*.mobileprovision \
         "$HOME/Library/MobileDevice/Provisioning Profiles"/*.mobileprovision; do
  [ -f "$f" ] || continue
  p=$(security cms -D -i "$f" 2>/dev/null) || continue
  id=$(printf '%s' "$p" | plutil -extract Entitlements.application-identifier raw -o - - 2>/dev/null) || continue
  case "$id" in 5H4D7574Z4.io.github.alexfoxtm.twindesk.ios*) ;; *) continue ;; esac
  printf '%s  %s\n' "$(printf '%s' "$p" | plutil -extract ExpirationDate raw -o - -)" "$id"
done | sort

ls "$HOME/Library/MobileDevice/.twindesk-profile-renew.lock" 2>/dev/null || echo "no renewal lock"
```

UDID resolver used by the iOS installs (B2 §9, verbatim; needs `jq`):

```sh
set -eu
udid() {
  xcrun devicectl list devices --json-output - 2>/dev/null | jq -r --arg n "$1" '
    .result.devices[]
    | (.properties // .deviceProperties) as $p
    | select(($p.hardware.reality // "physical") == "physical")
    | select($p.state.name == $n)
    | select($p.connection.pairingState == "paired")
    | select(($p.connection.transportType == "wired") or ($p.connection.transportType == "localNetwork"))
    | select((($p.connection.state // $p.connection.tunnelState) // "connected") | IN("connected", "disconnected"))
    | $p.hardware.udid' | head -1
}
# Each test is its own command, so a mismatch aborts the block instead of being skipped.
[ "$(udid 'iPhone Duo')" = "$UDID_DUO" ]
[ "$(udid 'MJ iPad')" = "$UDID_IPAD" ]
echo "UDIDs match"
```

---

## 3. Preserve the 168 rollback artifacts (before any write)

The stored iOS IPA is the 168 one until §5 stages 172. Back it up first:

```sh
set -eu
mkdir -p "$RB168/ios"
cp "$STORE/TwinDesk.ipa" "$RB168/ios/TwinDesk.ipa"
cp "$STORE/TwinDesk.ipa.stamp" "$RB168/ios/TwinDesk.ipa.stamp" 2>/dev/null || true
node mac/ios-developer-sign.js --verify "$RB168/ios/TwinDesk.ipa" --expect-build 168

ls -ld "$RB168/mac/TwinDesk Fork.app"                 # CDHash 609ab476495feaff401601bc0d8a8eb0f239c8d3
ls -l  "$RB168/galaxy/twindesk-android-full-100168.apk"  # 45,046,768 bytes, 11aaf61a18aaad92c20eb5cacac2b767909f7952ef88b3cecbe8022acc56f2c3
```

168 records (precheck): Mac app CDHash `609ab476…`, bundled APK `11aaf61a…` (100168); Galaxy APK
`11aaf61a…` (100168); iOS IPA 12,746,282 bytes, `b4bf9898caa718eff70b26a7924b85e66fb8f5a86a8e9399730fe0d5e09d95f4`.

---

## 4. Mac (host)

Artifact: the signed `mac/dist/TwinDesk Fork.app` (3.3.4, build 172), distributed as
`mac/dist/TwinDesk-Fork-3.3.4-arm64.dmg` (not notarized: no notary credentials; keep it local,
Gatekeeper would object to a quarantined copy).

Preconditions: the app is quit (below), `codesign --verify` passes on the staged bundle, and the
DMG digest matches §0.

**Install**

```sh
set -eu
osascript -e 'if application id "io.github.alexfoxtm.twindesk" is running then tell application id "io.github.alexfoxtm.twindesk" to quit'
while pgrep -f "/Applications/TwinDesk Fork.app/Contents/MacOS/TwinDesk" >/dev/null; do sleep 1; done
# A leftover mount of an older DMG would become the ditto source: refuse it, then prove the
# mounted app is this 172 build before anything is moved.
[ ! -e "/Volumes/TwinDesk Fork 3.3.4" ] || { echo "/Volumes/TwinDesk Fork 3.3.4 is mounted; detach it first" >&2; exit 1; }
hdiutil attach "mac/dist/TwinDesk-Fork-3.3.4-arm64.dmg" -nobrowse -readonly
[ "$(plutil -extract CFBundleVersion raw "/Volumes/TwinDesk Fork 3.3.4/TwinDesk Fork.app/Contents/Info.plist")" = 172 ] || { echo "the mounted app is not build 172; wrong or stale DMG" >&2; exit 1; }
mkdir -p "$RB172/mac"
[ -e "/Applications/TwinDesk Fork.app" ] && mv "/Applications/TwinDesk Fork.app" "$RB172/mac/TwinDesk Fork.app.replaced"
ditto "/Volumes/TwinDesk Fork 3.3.4/TwinDesk Fork.app" "/Applications/TwinDesk Fork.app"
hdiutil detach "/Volumes/TwinDesk Fork 3.3.4"
open "/Applications/TwinDesk Fork.app"
```

**Readback**

```sh
set -eu
codesign --verify --deep --strict "/Applications/TwinDesk Fork.app" && echo "signature OK"
codesign -dvvv "/Applications/TwinDesk Fork.app" 2>&1 | grep -E 'Identifier=|CDHash=|Authority=|TeamIdentifier='
plutil -extract CFBundleShortVersionString raw "/Applications/TwinDesk Fork.app/Contents/Info.plist"   # 3.3.4
plutil -extract CFBundleVersion raw "/Applications/TwinDesk Fork.app/Contents/Info.plist"              # 172
shasum -a 256 "/Applications/TwinDesk Fork.app/Contents/Resources/app/mac/vendor/twindesk-android-full.apk"
```

The bundled APK digest must equal the §0 Android APK digest (same 100172 build).

**Rollback (to 168)**

```sh
set -eu
osascript -e 'if application id "io.github.alexfoxtm.twindesk" is running then tell application id "io.github.alexfoxtm.twindesk" to quit'
while pgrep -f "/Applications/TwinDesk Fork.app/Contents/MacOS/TwinDesk" >/dev/null; do sleep 1; done
mv "/Applications/TwinDesk Fork.app" "$RB172/mac/TwinDesk Fork.app.172"
ditto "$RB168/mac/TwinDesk Fork.app" "/Applications/TwinDesk Fork.app"
open "/Applications/TwinDesk Fork.app"
```

---

## 5. Galaxy (SM-F976U)

Artifact: `android/dist/twindesk-full-3.3.4-<short>-full.apk`, `versionCode` 100172.

Preconditions: device authorized, awake and unlocked (§1 rows 2 and 11).

**Install** (one device at a time; `-r` keeps data)

```sh
set -eu
adb devices -l
SERIAL=192.168.4.222:5555
APK=$(ls android/dist/twindesk-full-3.3.4-*-full.apk)
# Exactly one 172 APK, or stop before the install.
[ "$(printf '%s\n' "$APK" | wc -l | tr -d ' ')" -eq 1 ] || { echo "expected exactly one 172 APK" >&2; exit 1; }
adb -s "$SERIAL" install -r "$APK"
```

**Readback**

```sh
set -eu
adb -s "$SERIAL" shell dumpsys package io.github.alexfoxtm.twindesk.android | grep -E 'versionCode|versionName|lastUpdateTime'
pkg_path=$(adb -s "$SERIAL" shell pm path io.github.alexfoxtm.twindesk.android | tr -d '\r' | sed 's/^package://')
adb -s "$SERIAL" exec-out cat "$pkg_path" | shasum -a 256
```

Expect `versionCode=100172`, `versionName=3.3.4`, and the §0 APK digest.

**Rollback (to 168)** (a downgrade, so `-d`)

```sh
set -eu
adb -s "$SERIAL" install -r -d "$RB168/galaxy/twindesk-android-full-100168.apk"
```

---

## 6. iPhone Duo (iPhone19,4)

Artifact: the unsigned 172 IPA, installed with the Mac's developer certificate by
`shared/iossign-host.js --install-developer <UDID>` (B2: the checked-in headless driver for the
same service the Mac's iPhone-signing page uses).

Preconditions: §1 rows 1, 3–7, 9. Precheck saw `passcodeRequired: true`, so the owner unlocks it
first. Install **one iOS device at a time**.

**Stage the 172 IPA into the stored location** (the installer reads the first existing of
`$STORE/TwinDesk.ipa` or `mac/ios-developer/TwinDesk.ipa`; the stored one wins)

```sh
set -eu
cp "$STAGE/artifacts/ios/TwinDesk.ipa" "$STORE/TwinDesk.ipa"
cp "$STAGE/artifacts/ios/TwinDesk.ipa.stamp" "$STORE/TwinDesk.ipa.stamp"
node mac/ios-developer-sign.js --verify "$STORE/TwinDesk.ipa" --expect-build 172
```

If the final staged IPA is missing, rebuild it from the tree under the compile slot:
`mac/scripts/stage-ios-ipa.sh --repo "$FINAL" --force` (default `--out` is `$STORE`).

**Install**

```sh
set -eu
node shared/iossign-host.js --install-developer "$UDID_DUO"
```

Exit 0 prints the receipt JSON. Exit 1 prints `sign.view.last.error.message`; see B2 §7 for what each
message leaves behind.

**Readback**

```sh
set -eu
xcrun devicectl device info lockState --device "$UDID_DUO"
xcrun devicectl device info apps --device "$UDID_DUO" | grep -i -B2 -A6 -E "twindesk|duodesk|alexfoxtm"
```

Expected row, in this column order (lane D's verified default table, `ec251117`; it read build
168 before this rollout):

```text
TwinDesk     io.github.alexfoxtm.twindesk.ios   3.3.4     172
```

The columns are app name, bundle identifier, short version, build. The spacing is column padding,
so match the four fields, not the spaces: name `TwinDesk`, bundle id
`io.github.alexfoxtm.twindesk.ios`, short version `3.3.4`, build `172`. No such row means the app is
not installed. `--columns '*'` adds fields; the four above are the install signal.

**Rollback (to 168)**

```sh
set -eu
cp "$RB168/ios/TwinDesk.ipa" "$STORE/TwinDesk.ipa"
# A stale 172 stamp beside a 168 IPA is worse than none: restore the 168 one, else drop it.
if [ -f "$RB168/ios/TwinDesk.ipa.stamp" ]; then
  cp "$RB168/ios/TwinDesk.ipa.stamp" "$STORE/TwinDesk.ipa.stamp"
else
  rm -f "$STORE/TwinDesk.ipa.stamp"
fi
node mac/ios-developer-sign.js --verify "$STORE/TwinDesk.ipa" --expect-build 168
node shared/iossign-host.js --install-developer "$UDID_DUO"
```

---

## 7. MJ iPad (iPad Pro 13-inch (M5), iPad17,3)

Same artifact, staging and rollback as §6, with `$UDID_IPAD` (CoreDevice
`790FC972-F060-51C1-BADA-CCD8CE0CA9A2`). Install only after the Duo install has finished.

**Install**

```sh
set -eu
node shared/iossign-host.js --install-developer "$UDID_IPAD"
```

**Readback**

```sh
set -eu
xcrun devicectl device info lockState --device "$UDID_IPAD"
xcrun devicectl device info apps --device "$UDID_IPAD" | grep -i -B2 -A6 -E "twindesk|duodesk|alexfoxtm"
```

Same expected row as §6: `TwinDesk  io.github.alexfoxtm.twindesk.ios  3.3.4  172` (name, bundle id,
short version, build; the spacing is padding).


**Rollback (to 168)**: the §6 rollback commands with `$UDID_IPAD`.

---

## 8. After the rollout

- First launch after install may ask for on-device certificate trust (Settings → VPN & Device
  Management → Trust); the owner does that, not the operator.
- Record the final digests in §0 and the outcome in `receipt.md`.
- Release the compile slot if §6 took it; confirm no renewal lock remains.

---

## 9. Open placeholders and round 2/3 items

| Item | Where | Filled by |
|---|---|---|
| Mac app CDHash | §0 ledger | round 2/3 final staging |
| DMG sha256 | §0 ledger | round 2/3 final staging |
| Android APK sha256 and short sha in the filename | §0 ledger, §5 | round 2/3 final staging |
| iOS IPA sha256 | §0 ledger | round 2/3 final staging |
| Final staging directory (`STAGE`) | §0 | round 3 |
| Final rollout checkout commit | §0 | round 3 |
| `devicectl apps` row format | §6, §7 | pinned in round 2 from lane D's verified table (`t3-readback-cmds` `ec251117`): name, bundle id, short version, build |
| iPad OS version in the device record | §1 | round 3 (absent from the precheck; needs a device) |

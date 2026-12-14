# iOS headless install-developer path — lane B round 2 (analysis only)

Base: `local/release-168-integrated` @ `c29b69c9`. Worktree: `~/orca/tmp/t3-headless-verify`, branch `t3-headless-verify`.
No signing, install, build, device write, or Apple request was performed. Only read-only inspection (grep/read, `devicectl list`, profile expiry decoding, `security find-identity`, IPA sha/verify).

## Verdict

**Path in code: YES.** `shared/iossign-host.js --install-developer <UDID>` is a complete, checked-in headless driver for the same service and install operation the Mac iPhone-signing page uses. It parses argv, builds the developer-mode service against a disposable settings folder, scans CoreDevice, and calls `installDeveloper` → `install` → `devicectl device install`.

**Executed on a device: NO.** This round is analysis only; the recommendation below is not an execution.

Round 1 said "the only caller is the Mac app's iPhone signing page" and "no approved headless entry point". That is wrong: `shared/iossign-host.js:200-211` is a CLI `main`, and `installFromCommand` (`:172`) calls the same `installDeveloper` the page calls. Round 1's core finding (the install core is local-only with valid profiles) still holds.

## 1. Entry point and argv

`shared/iossign-host.js:200-211`:

- Accepted: `--install-developer UDID` or `--install-developer UDID --user-data /absolute/dir`.
- Anything else (extra flag, missing UDID, relative `--user-data`, different order): usage line on stderr, `process.exitCode = 1`. Nothing is created or touched.
- UDID must match `^(?:[a-f0-9]{8}-[a-f0-9]{16}|[a-f0-9]{40})$` (case-insensitive): the new 8-16 dashed hardware UDID or the legacy 40-hex UDID. It is **not** a devicectl CoreDevice identifier (that UUID shape is rejected). Validated in `installFromCommand` (`:173`) and uppercased (`:176`).
- Non-macOS throws before any state is created (`:173`).
- `--user-data` names the app settings folder used for the stored IPA (`FORK_USER_DATA` default, `:170`), not a profile directory; Xcode's profile folders are fixed defaults in `mac/ios-developer-sign.js:250-253`. The usage string "profile dir" is imprecise.

## 2. End-to-end call chain

1. `installFromCommand` makes a temp settings dir and writes `{mode:'developer', localDevice:UDID, auto:false}` (`shared/iossign-host.js:177-183`).
2. `create()` builds `IosSign` with `developerFor(userData)`: `mac/ios-developer-sign.js` with `ipas:[STORED(userData), IPA]` and the Xcode profile renewer (`shared/iossign-host.js:28-31,184`).
3. `sign.set({on:true})`, then `await sign.look()` (`:185-186`). The scan lists CoreDevice, reads the IPA inventory, and reads Xcode account status; it records the device in the disposable settings.
4. The device must be in `sign.view.devices` with a `coreId`, else "The selected device is not paired with Xcode" (`:187`).
5. `sign.installDeveloper(udid)` (`:188`) → `_installDeveloper` (`shared/iossign.js:1401`) → `mac/ios-developer-sign.js install` (`:510`).
6. `install` checks the source IPA, calls `verifyTarget` (pairing/transport/Developer Mode/unlock), checks the pinned identity, scans profiles, renews if needed, unpacks the IPA, embeds profiles, codesigns and verifies each bundle, calls `verifyTarget` again, then `devicectl device install app` and confirms `installedApplications` (`mac/ios-developer-sign.js:513-625`).
7. On success the receipt is written to the disposable settings only (`shared/iossign.js:1477`), the temp dir is removed, and the receipt JSON (plus the renewal notice message) is printed to stdout (`shared/iossign-host.js:190-191,207`). Exit 0.
8. On failure `_installDeveloper` returns null, and the CLI prints `sign.view.last.error.message` with exit 1 (`shared/iossign-host.js:189,207-210`).

## 3. IPA resolution

`source()` (`mac/ios-developer-sign.js:383-387`) takes the **first existing** file from `[<userData>/ios-developer/TwinDesk.ipa, <checkout>/mac/ios-developer/TwinDesk.ipa]`.

- Several IPAs: the stored fork build always wins; the bundled copy is only a legacy fallback. The `ios-ipas` cache is not consulted.
- If the stored IPA exists but is invalid, the run fails; it does **not** fall back to the bundled copy.
- The IPA stamp (`TwinDesk.ipa.stamp`) is not read by the installer. Only the inventory is checked (`--verify`), so a stale-but-valid IPA can be installed.
- Missing IPA → `No TwinDesk iPad build stored yet` (says iPad even for an iPhone).
- The bundled path does not exist in this checkout (`mac/ios-developer/` is absent).

## 4. What `force:true` changes

`_installDeveloper` passes `force: !automatic` (`shared/iossign.js:1437`); the CLI calls `installDeveloper(udid)` with `automatic=false`, so `force:true`.

This is exactly the page's **Refresh now**, not something unique to the CLI. `force`:

- enters the renewal branch even when profiles are outside the window, and installs a `setCheck` so valid profiles can skip Xcode (`mac/ios-developer-sign.js:538,545-558`);
- can set `recheckAccount` if a previous account warning exists (not in a fresh CLI process);
- with `automatic=false` also disables `requireNewer`/`keepNewerInstalled`, so the CLI can install the same or an older build over the installed one (`:1435`).

Differences from the page are the settings and process, not `force`: the CLI has no receipt (`minExpiry 0`), no user `days` setting (always the 3-day default), and exits instead of staying open.

## 5. Renewer and the no-Apple-session claim

The renewer is always `mac/ios-provision-profiles.js` (`developerFor`); there is no alternative. In `renew()` (`:206`):

- It first reads Xcode's account prefs and the pinned identity. If the team is absent/unknown, no cert, or another renewal holds the lock, it returns before `xcodebuild` (`:210-235`).
- Refresh now records a check; `updateProfiles()` runs it before copying the project or backing up profiles (`:240-250`). The check requires all three profiles to exist, to expire more than `renewWithin` from now, and to meet `minExpiry` (`mac/ios-developer-sign.js:546-556`).
- With the current profiles (expire 2026-12-19T12:15:08-10Z) and `renewWithin` 3 days, the check passes until **2026-12-16 ~12:15 UTC**, so `renew()` returns `{state:'current'}` with no `xcodebuild`, no Apple sign-in, and no network to Apple. The install then proceeds from the cached profiles.
- If Xcode is signed out, `renew()` returns `{state:'account'}` even earlier; the install still proceeds while profiles are valid.
- After 2026-12-16 ~12:15 UTC (or if a profile is missing), the check fails and `xcodebuild -allowProvisioningUpdates` runs. That path needs Xcode and a usable Apple session; a failed renewal still installs if the profiles were restored (`mac/ios-developer-sign.js:573-596`). A restore failure throws and can leave a backup directory behind (`mac/ios-provision-profiles.js:322,336`).

So "no Apple session" is true only while valid profiles are outside the renewal window (or when Xcode is signed out, in which case renewal is skipped). It is not a guarantee after the window.

## 6. Prerequisites: before or after signing

`verifyTarget` (`mac/ios-developer-sign.js:295-320`) is called **before** signing (`:515`) and again **after** signing, immediately before install (`:613`). It checks:

- devicectl lists the exact UDID with the same `coreId`;
- a transport: USB (`wired`) or Wi-Fi (`localNetwork`) with a usable tunnel (`connected`, `disconnected` or null; `unavailable` is offline);
- Developer Mode is on (or re-lists to confirm when unknown);
- `lockState.passcodeRequired === false` (unlocked).

Pairing is checked earlier by the CLI (`coreId` after `look()`, `shared/iossign-host.js:187`). **Trust is not checked anywhere**: "Trust This Computer" is implicit in `pairingState: paired`, and the on-device trust of the developer certificate (Settings → VPN & Device Management → Trust) happens at first launch after install; `devicectl` does not do it.

## 7. Failure modes and what they leave behind

| Failure | Message (abridged) | Leaves behind |
|---|---|---|
| Bad argv | usage, exit 1 | nothing |
| Non-Mac / bad UDID | exact-UDID-on-a-Mac error | nothing |
| Not paired, or devicectl missing | "not paired with Xcode" (misleading when `xcrun devicectl` itself fails; the list error is swallowed) | temp dir removed |
| Device offline/unknown | "Device is unavailable" | temp dir removed |
| No USB/Wi-Fi, locked | "Connect or unlock the iPhone/iPad" | temp dir removed |
| Developer Mode off/unknown | "Turn on Developer Mode…" / "Could not confirm…" | temp dir removed |
| No IPA | "No TwinDesk iPad build stored yet" | temp dir removed |
| Invalid IPA | inventory-specific error | temp dir removed |
| Pinned cert missing | "The Mac's TwinDesk signing certificate is unavailable" | temp dir removed |
| Profiles missing/expired | Xcode-prepare / expired / no-profiles / renewal message | possibly renewed profiles, or a `Provisioning Profiles.backup-*` directory if restore failed |
| codesign/verify failure | sanitized command cause | device untouched; temp removed |
| Device lost after signing | connect error | device untouched |
| `devicectl install` failure | "The device didn't install TwinDesk" | device normally keeps its previous install; temp removed |
| No install confirmation | "The device did not confirm that it installed TwinDesk" | app may be installed but no receipt is kept |
| SIGINT/SIGTERM | run aborted | temp removed; a devicectl install in flight may be partial |

On success: the app is installed on the device, profiles may have been renewed, and **no receipt is written to the real app settings** (the settings folder is disposable). The Mac page will not show this install as its own; it can still discover the app on the device and arm a refresh from profile expiry (`shared/iossign.js:1037-1056`).

## 8. Corrections to the human-step fine print

- First cabled connection: the device asks **Trust This Computer**; devicectl only lists it once `pairingState` is `paired`.
- Wi-Fi counts only when CoreDevice reports `transportType: localNetwork` **and** a usable tunnel (`connected`/`disconnected`); `tunnelState: unavailable` is treated as offline (`mac/ios-developer-sign.js:218-232`).
- First launch with a new certificate: Settings → VPN & Device Management → **Trust**; devicectl does not do it.
- Manual Refresh (and this CLI) enters Xcode when profile life left is ≤ `days` (default 3) **and** Xcode's account lists the team, the pinned identity is present, and no other renewal holds the lock. If Xcode is signed out it reports the account and still installs from cached profiles. A failed renewal still installs if the profiles were restored.

## 9. Rollout commands

Read-only preconditions (run from the rollout checkout):

```sh
# Device rows: pairing, transport, Developer Mode (physical iPhone/iPad only)
xcrun devicectl list devices

# Lock state, using the CoreDevice identifier or UDID from the row above
xcrun devicectl device info lockState --device <CORE_ID_OR_UDID>

# Pinned signing identity
security find-identity -v -p codesigning | grep '80F731EE19E02914C4634D57E8F7B1ADDDD63FD2'

# TwinDesk profiles: expiry per bundle (app/share/broadcast)
for f in "$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"/*.mobileprovision \
         "$HOME/Library/MobileDevice/Provisioning Profiles"/*.mobileprovision; do
  [ -f "$f" ] || continue
  p=$(security cms -D -i "$f" 2>/dev/null) || continue
  id=$(printf '%s' "$p" | plutil -extract Entitlements.application-identifier raw -o - - 2>/dev/null) || continue
  case "$id" in 5H4D7574Z4.io.github.alexfoxtm.twindesk.ios*) ;; *) continue ;; esac
  printf '%s  %s\n' "$(printf '%s' "$p" | plutil -extract ExpirationDate raw -o - -)" "$id"
done | sort

# IPA presence, stamp, sha, and the same inventory check installs use
IPA="$HOME/Library/Application Support/io.github.alexfoxtm.twindesk/ios-developer/TwinDesk.ipa"
ls -l "$IPA"; shasum -a 256 "$IPA"; cat "$IPA.stamp"
node mac/ios-developer-sign.js --verify "$IPA" --expect-build 168

# No other renewal running
ls "$HOME/Library/MobileDevice/.twindesk-profile-renew.lock" 2>/dev/null || echo "no renewal lock"
```

Install (one device at a time; exact UDID resolved from devicectl by name and usable transport):

```sh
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

node shared/iossign-host.js --install-developer "$(udid 'iPhone Duo')"
node shared/iossign-host.js --install-developer "$(udid 'MJ iPad')"
```

The explicit settings flag is optional and equal to the default:
`--user-data "$HOME/Library/Application Support/io.github.alexfoxtm.twindesk"`.

## 10. Observed preconditions at analysis time (2026-12-14, read-only)

- `iPhone Duo` (physical) and `MJ iPad`: `paired`, `localNetwork`, tunnel `disconnected` (usable), Developer Mode `enabled`.
- Pinned identity present: `80F731EE… "Apple Development: … (86RNYWFF97)"`.
- Profiles: app `2026-12-19T12:15:10Z`, share `…:09Z`, broadcast `…:08Z`; all three list both devices and the pinned certificate.
- IPA: 12,746,282 bytes, sha256 `b4bf9898caa718eff70b26a7924b85e66fb8f5a86a8e9399730fe0d5e09d95f4`, stamp version 3.3.4; `--verify --expect-build 168` passes.
- No renewal lock.

## 11. Go/no-go checklist

**GO** only when all hold:

1. Both target devices are listed, `paired`, on USB or `localNetwork` with a usable tunnel, Developer Mode on, and unlocked.
2. The pinned identity is the only TwinDesk signing identity needed and is present.
3. The three profiles (app/share/broadcast) are valid, each lists the target UDID and the pinned cert, and none expires during the run.
4. The stored IPA exists, its sha matches the stamp, and `--verify --expect-build 168` passes.
5. No renewal lock and no other TwinDesk/Xcode signing run.
6. Rollout is before **2026-12-16 ~12:15 UTC** if Xcode must not be entered; after that, only with Xcode signed in to team `5H4D7574Z4` (or accept the account-skip path while profiles stay valid).

**NO-GO** if any device is unpaired/offline/locked/Developer Mode off, the identity is missing, a profile is missing/expired/does not list the device, the IPA is missing/invalid, or profiles expire before the run. After 2026-12-19 the profiles are expired and a working Xcode renewal is required.

After install, first launch may still require the on-device certificate trust (Settings → VPN & Device Management).

## 12. Gaps worth a follow-up

- No test covers `installFromCommand` or the CLI argv (`mac/test/ios-developer-sign.test.js:1492` exercises the host service, not this entry). `docs/tests.md` has no row for it.
- The CLI is undocumented in `docs/`.
- A missing/broken `devicectl` is reported as "not paired with Xcode".
- The IPA stamp is not checked at install time.
- The headless install leaves no receipt in the app's settings.

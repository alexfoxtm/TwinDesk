# iOS sign+install headless route — lane B round 1 (read-only)

Base: `local/release-168-integrated` @ `c29b69c9`. No signing, install, build, or credential access performed.

## Verdict: NO approved non-interactive route exists end-to-end

The sign+install core **can** run headless with existing assets, but nothing checked in invokes it headlessly. The only caller is the Mac app's iPhone signing page (UI clicks).

## Evidence

- `mac/ios-developer-sign.js` `install(selected, signal, {..., renewer})`: with `renewer=null` and three valid local profiles (app + `.share` + `.broadcast`, team `5H4D7574Z4`, pinned cert `80F731EE…`, unexpired, device UDID listed), the path is purely local: `ditto` unpack staged IPA → `plutil` inventory → `security find-identity` pinned-cert check → `codesign --force --sign IDENTITY --timestamp=none` + `codesign --verify` per bundle → `xcrun devicectl device install app`. No Apple sign-in, no cert creation, no profile write. Renewal (`mac/ios-provision-profiles.js`, `xcodebuild -allowProvisioningUpdates`) only runs when profiles are missing/expiring or Refresh is forced — that path needs an Xcode-signed-in Apple session.
- CLI surface of the same file is `--verify` only (inventory check for `stage-ios-ipa.sh`). No `--install` / headless driver exists.
- `mac/scripts/stage-ios-ipa.sh`: stages the **unsigned** IPA via `ios/build.sh` + `--verify` only. Never signs or installs.
- `ios-signer` (`src/main.rs` request line): every `install` op "signs in to Apple (GrandSlam…), makes or reuses a development certificate" and needs `email/password/state` or sealed Apple ID from the phone + possible 2FA/cert-revoke answers. Explicitly out of scope (needs the app's session, cert creation allowed).
- `ios-control`: no such file in tree (glob `**/ios-control*` empty); device install path is `devicectl` inside `ios-developer-sign.js` only.

## Safe command sequence (technically sufficient, NOT approved — no checked-in runner)

Given staged `~/Library/Application Support/io.github.alexfoxtm.twindesk/ios-developer/TwinDesk.ipa`, valid profiles until 2026-12-19, pinned cert in keychain, paired/unlocked dev-mode device on USB/Wi-Fi:

1. `node mac/ios-developer-sign.js --verify <IPA>` (read-only inventory check)
2. `security find-identity -v -p codesigning` (confirm `80F731EE…` present)
3. per bundle: `codesign --force --sign 80F731EE19E02914C4634D57E8F7B1ADDDD63FD --timestamp=none --generate-entitlement-der --entitlements <ent.plist> <bundle>` + `codesign --verify --deep --strict`
4. `xcrun devicectl device install app --device <coreId> <TwinDesk.app>`

Touches: temp dirs + `embedded.mobileprovision` inside the unpacked copy only; the device (install); nothing in Apple account, keychain, or profile dirs. Step 3–4 have **no approved headless entry point** — would need a new driver script.

## Exact human step required today

Mac app → iPhone signing page → select Duo (iPhone) / MJ (iPad) → Refresh/Install with the stored IPA. Device must be connected (USB or Wi-Fi), unlocked (no passcode lock), Developer Mode on. No Apple-ID session needed while profiles stay valid (until 2026-12-19); if expired/missing, sign in to Xcode › Settings › Accounts first, then Refresh now.

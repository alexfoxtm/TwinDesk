# Receipt — 168 rollout precheck snapshot (read-only)

- Worktree: `~/orca/tmp/t3-rollout-precheck`, branch `t3-rollout-precheck`
- Base: `local/release-168-integrated` @ `c29b69c9`, head `c29b69c91c35a72ba59a476c4e3b06e6230c3e80`
- Deliverable: `rollout-precheck-168.md` (one snapshot) and this receipt
- Checklist: lane B2's `ios-headless-install-developer.md` @ `77af854a` (§11 go/no-go)
- Read-only queries: `xcrun devicectl list devices` (table and JSON), `devicectl device info lockState`
  for both iOS devices, profile expiry/application-identifier decoding with `security cms -D` + `plutil`,
  stored IPA sha256/stamp and `node mac/ios-developer-sign.js --verify <IPA> --expect-build 168`,
  `security find-identity -v -p codesigning | grep 80F731EE`, `adb devices -l`, `getprop`,
  `settings get global development_settings_enabled`, `dumpsys package`, `pm path`,
  `adb exec-out cat base.apk | shasum`, `dumpsys power`/`window`, and Mac `sw_vers`, `codesign -dvvv`,
  bundled APK sha, `paired.json` presence
- Did not: install, sign, build, renew a profile, write to any device, send screen input or taps,
  contact Apple, modify an existing file, or push
- Devices: iPhone Duo NO-GO (locked; else GO), MJ iPad NO-GO (locked; else GO), Galaxy NO-GO for 168
  (100169 installed), Mac GO as the signing host
- Commit: this snapshot and receipt only, no push

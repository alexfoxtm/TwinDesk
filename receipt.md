# Receipt — lane B2, headless install-developer verification (analysis only)

- Worktree: `~/orca/tmp/t3-headless-verify`, branch `t3-headless-verify`
- Isolation base: `local/release-168-integrated` @ `c29b69c9` (head of the worktree at start: `c29b69c9`)
- Deliverable: `ios-headless-install-developer.md` (one analysis file) and this receipt
- Read: `shared/iossign-host.js`, `shared/iossign.js` (installDeveloper/_installDeveloper, scan, view), `mac/ios-developer-sign.js` (install, profiles, pairedDevices), `mac/ios-provision-profiles.js` (renew, check), `mac/scripts/stage-ios-ipa.sh`, `shared/test/ui-ios-sign.js`, `mac/test/ios-developer-sign.test.js`, `docs/tests.md`
- Read-only checks on the build Mac: `xcrun devicectl list devices` (and JSON), `devicectl device info --help`/`lockState --help`, `security find-identity -v -p codesigning`, profile expiry/application-identifier/device/cert decoding with `security cms -D` + `plutil`, IPA sha256/stamp, `node mac/ios-developer-sign.js --verify <IPA> --expect-build 168`, renewal-lock presence
- Did not: install, sign, build, write to a device, contact Apple, modify any existing file, push
- Path in code: YES, complete end to end (`shared/iossign-host.js --install-developer` → `installDeveloper` → `install` → `devicectl device install`)
- Executed on a device: NO (analysis only; recommendation is go/no-go in the analysis file)
- Commit: this analysis and receipt only, no push

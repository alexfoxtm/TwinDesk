# Candidate evidence verifier: T4 rework

- Branch: `t3/7849c7e3`
- Head of the tested code commit: `e925ec5135b84c934b674efc619375c5aa1ea4df`
- Run: `node mac/test/candidate-evidence.js` -> **exit 0** (`candidate-evidence: ok`)
- `tools/build/local-build.sh` is untouched.

## Per-format parser (read-only)

| Claimed format | Parser | Fields |
|---|---|---|
| `.ipa` | `unzip` lists/reads `Payload/<app>.app/Info.plist`, `plutil -extract` | `CFBundleIdentifier`, `CFBundleVersion`, `CFBundleShortVersionString` |
| `.apk` | zip check for `AndroidManifest.xml`, `aapt2`/`aapt dump badging` (PATH, then SDK build-tools) | package name, `versionCode`, `versionName` |
| `.dmg` | `hdiutil imageinfo` (no attach) | format only; bundle metadata **not verified** (needs a mount, not done) |

A file that is not the format it claims (text named `.ipa`/`.apk`/`.dmg`), or an
unsupported extension, is refused. No sidecar is ever read as evidence.

## Refusal cases asserted by the fixture

Text instead of IPA/APK/DMG; wrong bundle ID; handset APK given as the TV package
(`io.github.alexfoxtm.twindesk.android` is not `com.twindesk.tv`); wrong build in the
record; artifact built from another source; wrong variant; wrong digest; another
target's artifact; missing artifact; unknown target; no targets; target without a
build; Android `versionCode` used as the build; unsupported `.zip`.
Recovery: tag name, branch name, `HEAD`, abbreviated SHA, the candidate itself, a
non-ancestor, an equal build, a higher build, an unresolved 40-hex id, an artifact path.
Partial coverage prints `targets: ...; not promised: ...`.

## Real local artifacts (read-only, no build/mount/install/sign/device/network)

- `~/.../TwinDesk Fork.app/.../vendor/twindesk-android-full.apk`: **verified** package
  `io.github.alexfoxtm.twindesk.android`, `versionCode 100169` (build 169), `3.3.4`,
  variant standard.
- `~/orca/workspaces/twindesk-168/artifacts/TwinDesk-170-ee986136.ipa`: **verified**
  `io.github.alexfoxtm.twindesk.ios`, build 170, `3.3.4`, variant standard.
- `~/Downloads/Gemini.dmg`: format **verified** by `hdiutil imageinfo`; metadata
  **not verified**.
- No TwinDesk `.dmg` and no `ios/dist/TwinDesk.ipa` exist in this worktree, so those
  were not exercised here. The real artifacts have builds above the source's
  `CURRENT_PROJECT_VERSION = 168`, so they would be refused as a candidate, correctly.

## Exits

- `node mac/test/candidate-evidence.js` -> 0
- `node mac/test/candidate-evidence.js --inspect <apk>` -> 0
- `node mac/test/candidate-evidence.js --inspect <ipa>` -> 0
- `node mac/test/candidate-evidence.js --inspect <dmg>` -> 0

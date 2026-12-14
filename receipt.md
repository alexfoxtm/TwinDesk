# Receipt — lane U round 1/3: .dmg build verification (writer FIX)

- Worktree: `~/orca/tmp/t3-dmg-verify-fix`
- Branch: `t3-dmg-verify-fix`, base `local/release-168-integrated` (`c29b69c9`)
- Files: `mac/test/candidate-evidence.js` (fix + fixture), `mac/test/candidate-evidence-dmg-gap.js` (lane R's test, tightened), this receipt.
- Credit: the regression fixture is lane R's (`t3-dmg-gap-test`, head `92663623`). Its `mac/test/candidate-evidence-dmg-gap.js` was imported from that branch, and its two gap proofs became refusal assertions; a consistent-DMG case was added.

## What changed

`inspectMacImage` no longer trusts the record. After `hdiutil imageinfo` it attaches the image read-only to a private mountpoint, reads the one top-level `.app`'s `Contents/Info.plist`, and detaches in a `finally`. It sets the embedded `CFBundleIdentifier` and numeric `CFBundleVersion`, so `verifyTarget`'s build comparison now runs: the claimed build must equal the embedded one and `ios/ForkBuild.xcconfig`. A missing app, missing plist, or missing/non-numeric build is a problem, so a `.dmg` never reaches `verifyTarget` with `build` null and no problem: the old `inspected.build !== null` skip can no longer accept an image. A wrong bundle id is refused by the existing id check. The variant stays a note (`variant not verified: a .dmg app has no flavor suffix`). No non-DMG parser or target changed.

The existing fixture now builds its DMG with `TwinDesk.app/Contents/Info.plist` at 168 (accepted) and adds a 167 image (refused, `metadata build 167`).

## Runs

Before the fix (base verifier): `node --test mac/test/candidate-evidence-dmg-gap.js` exit `1`, tests 3, pass 0, fail 3.

After the fix:

- `node --test mac/test/candidate-evidence-dmg-gap.js` exit `0`: tests 3, pass 3, fail 0, skipped 0.
- `node mac/test/candidate-evidence.js` exit `0` (`candidate-evidence: ok`): 36 synthetic record checks, including the new stale-DMG refusal; IPA/APK cases unchanged and passing (aapt2 and android.jar present).

No push, no build, no install, no device. `hdiutil attach` is read-only and every mount was detached (checked: none left in `hdiutil info`).

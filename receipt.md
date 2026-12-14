# Receipt - lane AB candidate inventory (round 1/3)

- Task: read-only inventory of local 171/172 candidate artifacts.
- Read first: `AGENTS.md` in
  `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-dec11-coordinator-ba-4c6183476d125dfa`.
- Isolation: `git worktree add -b t3-candidate-inventory ~/orca/tmp/t3-candidate-inventory local/release-168-integrated`.
  Base `c29b69c9` (Merge branch 't3/e9c8be09' into local/release-168-integrated).
- Deliverable: `inventory-171-172.md` (this worktree). This receipt is the only other file.
- No existing file was modified; nothing was built, signed, installed, pushed, or sent to a device.

## What was checked

- Name search for `171`/`172` across `~/orca/workspaces`, `~/orca/tmp`,
  `~/Projects/mj/bobo-audio/twindesk-build` (completed; only caches, a build-cache dir,
  the rollback record and the rollout note matched).
- Artifact-extension search for `*.ipa`, `*.apk`, `*.dmg`, `TwinDesk*.app` across the
  same roots, plus `mdfind`; the only extra hits were the Gradle output copy of the 171
  APK, 169 debug APKs/TV APK, unrelated DMG test fixtures and old app APKs.
- `shasum -a 256` of the 171 IPA, 171 APK, 170 IPA and 168 cached IPA.
- `plutil` and `codesign -dv`/`--verify` on the 171 Mac app, the 171 and 170 IPAs
  (expanded into the pre-approved temp dir only), and the 168/169 adjacent apps.
- `aapt2 dump badging` and `apksigner verify --print-certs` on the 171 APK, the 169
  previous APK, the 168 rollback APK and the 169 bundled APK.
- QA archives streamed by name (`zstd -dc | tar -tf`): `earlier-checks.tar.zst`,
  `symbols-and-tests.tar.zst`, `records-168.tar.zst`; `git bundle list-heads` on
  `offline-qa.bundle` and `history.bundle`; `unzip -l` on `checks-metadata.zip`.
- `git reflog` of the build-route checkout to attribute the 171 artifacts to `5e4cdc72`,
  and `git log` of `ios/ForkBuild.xcconfig` for the 172 staging commit `761a5db3`.

## Result in one line

The only 171 artifacts are the signed 171 Mac app, the unsigned 171 IPA and the
debug-key-signed 171 APK, staged from `5e4cdc72`; there are no 172 artifacts (only the
version bump); the plausible next signed-candidate base is the 171 IPA, missing its
Apple Development signature and provisioning profile.

## Not done (by instruction)

No push, no upstream contact, no build, no sign, no install, no device access.

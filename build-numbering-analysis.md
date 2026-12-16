# Build numbering: reconcile 168, 169, 171 and 172

- Head analysed: `af6eaabd93c38d16feef5ca3f4ba866238ce2b69` ("Add the round-3 integration receipt: merge table, exits, unresolved", 2026-12-14 07:26 -0500), branch `t3-build-numbering`.
- Date: 2026-12-14. Read-only analysis; nothing built, signed, installed or pushed.

## 1. What each source declares

| Source | Marketing | Apple `CFBundleVersion` | Android `versionCode` | Artifacts |
|---|---|---|---|---|
| `af6eaabd` (this head) | 3.3.4 | 168 | 100168 | none |
| Mac installed (`ROLLOUT-171-Mac-Galaxy.md`, pinned in `mac/test/install-readiness.js`) | 3.3.4 | 169 | - | installed |
| Galaxy installed (same receipt) | 3.3.4 | - | 100169 | installed |
| 171 set from `5e4cdc72` (AB inventory `65966357`) | 3.3.4 | 171 | 100171 | signed Mac app, unsigned IPA, debug-signed full APK |
| 172 staged bump `761a5db3` | 3.3.4 | 172 | 100172 | none anywhere |

Version sources: `ios/ForkBuild.xcconfig` (`CURRENT_PROJECT_VERSION`), `android/app/build.gradle.kts` (`versionCode = 100_000 + forkBuild`, `versionName = "3.3.4"`), `mac/package.json` (`version` 3.3.4). Apple and Android id spaces are distinct, and `tools/build/release-matrix.sh` checks each one per app.

## 2. Reconciliation

**168 cannot be distributed.** The install precheck refuses equal or lower builds (`mac/fork-install.sh` `require_newer_fork_build`; `mac/test/install-readiness.js` returns ineligible "build N does not exceed the installed M"). Mac 168 < 169 and Galaxy 100168 < 100169. The `af6eaabd` tree declares 168 only because it branched before builds 169-172 were staged; 168 is stale, not a base to increment from.

**171 cannot be reused.** The 171 Mac app, IPA and APK were produced from `5e4cdc72` (build-route reflog, `inventory-171-172.md`). `5e4cdc72` and `af6eaabd` are not ancestor-related, and their trees differ (105 files, +483/-14017 from `af6eaabd` to `5e4cdc72`). No artifact embeds its commit; the APK names it. The matrix hashes the supplied bytes against one release commit's record, so a 171 artifact cannot represent `af6eaabd`. It is also the current staged maximum.

**172 is available and is the staged next value.** `761a5db3` set the counter to 172 on `local/twindesk-build(-169)`; a fresh read-only search of the build route and `~/orca/tmp/twindesk-build-169` finds no 172-named artifact (only Rust fingerprints with "172" inside a hash), and the dist folders still hold the 171 set. The 172 identity is therefore free.

## 3. Recommendation

- Marketing version: **3.3.4** (unchanged; no upstream release).
- Apple `CFBundleVersion` (Mac, iOS): **172**.
- Android and Android TV `versionCode`: **100172** (`100000 + 172`).
- Web: **3.3.4** (no native id).

Set `CURRENT_PROJECT_VERSION = 172` on the shipping commit (reuse `761a5db3`'s one-line change; do not increment from 168). Rewrite `tools/build/release-matrix.record` for this release: `previous apple-mac 171`, `previous apple-ios 171`, `previous android-phone 100171`, `previous android-tv 100171` (the highest ids in play, so the matrix agrees with the install precheck), targets 172 / 100172, and real digests instead of `PENDING`.

## 4. Rebuild vs reuse

Reuse:
- the 172 version bump (`761a5db3`) and marketing 3.3.4;
- nothing else.

Rebuild at 172 from the shipping commit:
- Mac app and DMG (x64 and arm64);
- iOS IPA;
- Android phone APK (full; standard too if it ships);
- Android TV APK;
- web bundle only if `web/` changed in the shipping diff.

Do not reuse:
- the 171 Mac app, the 171 IPA and the 171 APK (5e4cdc72 tree; 171 < 172);
- the 171 APK embedded in the 171 Mac app;
- the 170 IPA, the installed 169 apps, the 168 rollback apps and APK.

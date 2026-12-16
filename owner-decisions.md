# TwinDesk Fork — 9 Owner Decisions (Read-Only Analysis)

- **Base inspected:** `local/release-168-integrated` / pushed `alexfoxtm/main` @ `eef91d92d961e5243e48e1da868abafb91c79afe` (build `172`, `3.3.4`).
- **Private worktree:** `~/orca/tmp/t3-owner-decisions` (branch `t3-owner-decisions`).
- **Hard limits honored:** never move existing tags; never force-push; fork-only fast-forward (`github.com/alexfoxtm/TwinDesk`); Apple Development `86RNYWFF97` / team `5H4D7574Z4` only; never delete unmerged work. Any option that would break a hard limit is flagged **`STAYS-OPEN`**.

## Summary Table

| # | Decision | Options | Pick | One-line reason | Hard-limit blocker |
|---|---|---|---|---|---|
| 1 | Plugin chain (`#497` + `#493`/`#498`/`#504`) | Port whole; Split (Mac first-party core first); Defer/Skip | **Defer (if revived later: Split per EVALUATION.md)** | ~27.7k unsandboxed main-process Node lines + retired Win/Linux hunks + parallel permission model outweigh current desk need. | None (full port conflicts with UPSTREAMS rule 9 & §1.3 deterministic boundary). |
| 2 | Cross-device transfer resume (`#496`) | Build custom (~1k–1.5k LOC); Wait for upstream `#496`; Skip permanently | **Defer / Wait for `#496`** | Mac↔Mac already resumes (`shared/file-resume.js` + `mac/filesend.js`); waiting avoids protocol drift across Android/iOS/Web while `#496` is open. | None. |
| 3 | Three `t3/*` remote refs on `alexfoxtm` | Delete all 3; Keep all 3 (audit/archive first); Delete `sync1130b` only | **`STAYS-OPEN` — Keep all 3** | None are ancestors of `eef91d92`; `b4858a57` & `9c04a0b6` hold unmerged `applog`/`redact-diagnostics` commits (0 open PRs). | **BLOCKER: Never delete unmerged work** (+ outward-facing remote delete requires owner waiver). |
| 4 | Drop 168 rollback set (`~/orca/workspaces/twindesk-168`) | Drop all (~930 MB) now; Keep until `v3.3.4-172` tagged + 7d soak, then drop; Keep forever | **Keep until `v3.3.4-172` tag + 7d soak, then drop** | 172 is verified on all 4 devices and `twindesk-168/.git` has 0 commits, but `v3.3.4-168` on GitHub has no binary assets so deletion is irreversible. | None (no unmerged code; requires owner go per §1.2). |
| 5 | Installer-gap live port (`gaps` + `targeting`) | Apply live (`gaps -> targeting`); Keep as `.patch` files; Drop patches | **Port live (`gaps -> targeting`, post-172)** | Closes 5 real safety gaps in `mac/fork-install.sh` (team `5H4D7574Z4` default, bundle/APK IDs, TCP emulator refusal) and stops patch drift. | None (strengthens signing guard). |
| 6 | Updater behavior change (F2 revised rule) | Adopt F2 (`mkt >= installed && build > installed`); Keep build-only; Marketing-first | **Adopt F2 revised rule (post-172)** | Stops `v3.3.3-500` marketing downgrades while preserving the monotonic `ForkBuild.xcconfig` counter (`v3.3.5-1` stays refused); update Q's & `updates.js` tests. | None. |
| 7 | CLI `--install` flag (`mac/ios-developer-sign.js`) | Add `--install` per K contract; Keep B2 (`shared/iossign-host.js --install-developer`) only; Remove CLI | **Keep B2 only (skip duplicate `--install`)** | B2 headless path is already proven on Duo + iPad; one entrypoint avoids diverging signing/locking logic (extend `iossign-host.js` only if `--ipa`/`--no-renew` is needed). | None (pinned `86RNYWFF97`/`5H4D7574Z4` preserved). |
| 8 | Git tag + GitHub release `v3.3.4-172` | Tag `eef91d92` + source release; Rebuild binaries at `eef91d92`; Skip to 173 | **Tag `v3.3.4-172` at `eef91d92` + source release (with owner go)** | No `v3.3.4-172` tag exists; matches `CHANGELOG.md` ("source release") and `v3.3.4-168` (`assets: []`) without moving any tag. | None (new tag on fork only; requires owner go per §1.2; do not attach `f329ecf1` binaries under `eef91d92`). |
| 9 | Android TV release signing (`android-debug`) | Keep `android-debug`; Create dedicated release keystore; Drop TV signing | **Keep `android-debug` (aligned with phone)** | Matches `android/app/build.gradle.kts` and `release-matrix.sh`; avoids key-custody loss and forced reinstalls for personal sideloads. | None (Apple cert limit is macOS/iOS-only; pass real APK cert SHA-256 to `release-verify.sh`). |

---

## Per-Decision Evidence Notes

### 1. Plugin chain (`#497` + `#493`/`#498`/`#504`)
- **Evidence:** `~/orca/tmp/t3-plugin-eval/plugin-eval/EVALUATION.md`. Union is 164 files / ≈+27,700 lines (`#493` is 4 screenshots, 0 code). `shared/plugin-host.js` runs `require(<plugin main>)` in-process inside Electron main (`docs/plugins.md`: *"Not a sandbox yet"*); `net`/`exec` are unenforced; bundled `computer-use` (1,523 LOC) and `agent` (777 LOC, LLM + npm installs) widen the attack surface. Touches retired `windows/`/`linux/` hosts (UPSTREAMS rule 9) and introduces a parallel permission model without updating `docs/permissions.md`.
- **Pick:** **Defer.** Only adopt if the owner explicitly wants plugins, and then **Split** strictly per `EVALUATION.md` §7 (unit 1 Mac-only core host with third-party plugins refused/off until sandboxed; skip `#493` and all Win/Linux hunks).

### 2. Transfer resume across devices (`#496`)
- **Evidence:** `shared/file-resume.js`, `mac/drop.js:26`, `mac/filesend.js:24`, `shared/protocol.js:180` already implement range-verified resume (`file.accept {resume}` / `file.resume {off}`) for Mac↔Mac. `~/orca/tmp/t3-assess-wfd/assess-185-wifi-direct.md` confirms `#185` has no patch (SKIP) and the fork already carries all upstream Wi-Fi Direct mitigations plus 172's `Netlink.kt` P2P group-loss fix and stale partial-file cleanup (`CHANGELOG.md`). Upstream `#496` remains open with no finalized mobile/web wire format.
- **Pick:** **Defer / Wait for upstream `#496`.** Avoid writing ~1,000–1,500 lines of custom cross-device resume protocol that upstream may supersede.

### 3. Three `t3/*` refs on `alexfoxtm` fork — **`STAYS-OPEN`**
- **Evidence (`git ls-remote --heads alexfoxtm`, `gh pr list --state all`, `git merge-base --is-ancestor`, `git diff`):**
  - `refs/heads/t3/refresh-now-identity-guard` → **`b4858a57d784f1479e8d1173ff3440b6d129855c`** (note: prompt wrote `b4858a42`; actual remote SHA is `b4858a57`). 18 commits (2026-11-30), **not ancestor of `eef91d92`**. Contains unmerged work not on `main` (e.g., `shared/redact-diagnostics.js` is absent from `eef91d92`; `shared/applog.js` reopen fixes are absent).
  - `refs/heads/t3/refreshnow-error-1130` → `9c04a0b6bfad05ba44985672db6b96d93c7fa527`. 30 commits (2026-11-30), **not ancestor of `eef91d92`**. Superseded in part by `90140776`/`ea261a6f` (2026-12-01), but still carries 13+ unmerged hardening commits (`0ca103ef` kernel lock, `3fae828c`, etc.).
  - `refs/heads/t3/sync1130b-displays-wip` → `842f3f4b49e90f9ee6cd3fa2a1ebbcd7fb86e536`. 1 commit (2026-11-30, *"backup only"*), **not ancestor of `eef91d92`**. Its virtual-display slot features (`MAX_EXTRA`, `wantedExtras`, `_extraSlot`, `VirtualDisplay.swift` slots) were later landed via `ba78df33`/`1ad95153`, but the commit itself is unmerged.
  - Open PRs referencing any of the three: **0** (`gh pr list --state open` returned `[]`).
- **Hard-limit verdict (`STAYS-OPEN`):** Deleting any of the three violates **"never delete unmerged work"** (and is an irreversible remote delete). **Recommendation:** Keep all 3 refs; audit `b4858a57`/`9c04a0b6` for any desired `applog`/`redact-diagnostics` backports first; only delete with explicit owner waiver after local `git bundle` archival.

### 4. Drop the 168 rollback set (`~/orca/workspaces/twindesk-168`)
- **Evidence:** Total ~930 MB: `rollback-168/` (430 MB: Mac 168 `TwinDesk Fork.app` + Galaxy `100168` APK), `products-168/` (38 MB: iOS 168 `TwinDesk.app`), `artifacts/` (0 B, 170 IPA already removed), `records-168.tar.zst` (48 MB) + `records-168.sha256`, `symbols-and-tests.tar.zst` (208 MB), `earlier-checks.tar.zst` (141 MB), `history.bundle` (55 MB), `offline-qa.bundle` (2.6 MB). `twindesk-168/.git` has **0 commits** (no unmerged code). `AGENTS.md` §2.4 records all 4 devices verified on 172. However, `gh release view v3.3.4-168` shows `assets: []` (source-only), so this directory is the sole local copy of signed 168 binaries.
- **Pick:** **Keep until `v3.3.4-172` is tagged + 7-day soak, then drop** (with owner go; optionally retain only `records-168.tar.zst` + `.sha256` if long-term audit trail is wanted).

### 5. Installer-gap live port
- **Evidence:** `~/orca/tmp/t3-patch-stack/patch-stacking-report.md` verifies `mac/installer-gaps.patch` (`cfcb303a`) then `mac/install-targeting.patch` (`d88fbcad`) applies cleanly to `mac/fork-install.sh`; `targeting` alone fails on hunks #1 and #2. Both patches currently sit unapplied in `mac/` while `mac/fork-install.sh` still lacks `mac_team`, `require_physical_device`, and `ro.kernel.qemu` checks.
- **Pick:** **Port live (`gaps -> targeting`)** in the next post-172 change, retarget the stub tests onto `mac/fork-install.sh`, and delete the `.patch` files so future rollouts enforce team `5H4D7574Z4` and device/ID guards by default.

### 6. Updater behavior change (F2 revised rule)
- **Evidence:** `~/orca/tmp/t3-updater-analysis/t3-updater-analysis.md`, `shared/updates.js:120–153,378–381`, `shared/test/updates.js:215–231`, `shared/test/updater-precedence.js:80–92` (Q's test). Current code offers `v3.3.3-500` over `3.3.4-172` (marketing downgrade!) and skips `v3.3.5-1`. Q's test explicitly comments *"pins what the code does today, not what it should do"*.
- **Pick:** **Adopt F2 revised rule** (`marketing >= installed && build >= installed`, strictly higher on build/version) post-172, updating `shared/updates.js`, `shared/test/updates.js`, and `shared/test/updater-precedence.js` together. This blocks `v3.3.3-500` downgrades while keeping the monotonic `ForkBuild.xcconfig` rule (`v3.3.5-1` stays refused).

### 7. CLI `--install` flag
- **Evidence:** `~/orca/tmp/t3-cli-install-analysis/docs/t3-cli-install-analysis.md` (K contract) and `~/orca/tmp/t3-headless-verify/ios-headless-install-developer.md` (B2 analysis). `shared/iossign-host.js --install-developer <UDID> [--user-data /abs/dir]` already drives the full `IosSign` → `mac/ios-developer-sign.js` install pipeline (pinned `86RNYWFF97`/`5H4D7574Z4`, `verifyTarget` before/after signing, provision-profile renewer with lock) and is proven in production on Duo + iPad.
- **Pick:** **Keep B2 (`shared/iossign-host.js --install-developer`) as the single headless CLI; skip adding `--install` to `mac/ios-developer-sign.js`.** If explicit `--ipa` or `--no-renew` is needed later, add those flags to `iossign-host.js` instead of maintaining two CLIs.

### 8. Git tag + GitHub release `v3.3.4-172`
- **Evidence:** `git ls-remote --tags alexfoxtm 'refs/tags/v3.3.4*'` shows only `v3.3.4-168` (`a1f8e3ce`). Pushed `alexfoxtm/main` is `eef91d92`, which carries `CURRENT_PROJECT_VERSION = 172` (`ios/ForkBuild.xcconfig`), `version: 3.3.4` (`mac/package.json`), and `## [TwinDesk fork 3.3.4 (172)]` (*"This is a source release."*) in `CHANGELOG.md`. Note: staged 172 binaries (`~/orca/tmp/t3-stage-172-receipt`, `~/orca/tmp/t3-record-172`) were built from earlier commit `f329ecf1` with TV `sha256:PENDING`.
- **Pick:** **Tag `v3.3.4-172` at pushed `eef91d92` and publish a source GitHub release** (with owner go), matching `v3.3.4-168` (`assets: []`) and `CHANGELOG.md`. Never move `v3.3.4-168`; do not attach `f329ecf1` binaries to a tag on `eef91d92` without rebuilding at `eef91d92`; update `AGENTS.md` §2.4 in a fast-forward commit.

### 9. Android TV release signing
- **Evidence:** `android-tv/app/build.gradle.kts:52` uses `signingConfigs.getByName("debug")` — identical to phone `android/app/build.gradle.kts:81`. `tools/build/release-matrix.record:11,29` and `tools/build/release-matrix.sh:42` explicitly accept `android-debug`. `tools/build/release-verify.sh:25` checks the real APK certificate SHA-256 digest (rejecting the literal string `android-debug` as `--signer`). Both phone and TV now share `100_000 + forkBuild` (`~/orca/tmp/t3-tv-android-audit/audit-android-tv-versions.md`).
- **Pick:** **Keep `android-debug` for TV (same as phone).** Personal sideloads gain no security from a new release keystore while incurring irreversible key-custody risk and forced uninstalls of existing installs; revisit only if distributing publicly.

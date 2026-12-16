# Receipt — 9 Owner Decisions (Read-Only Analysis)

- **Date:** 2026-12-14
- **Private worktree:** `/Users/AleksandrSlobodanyuk/orca/tmp/t3-owner-decisions`
- **Branch:** `t3-owner-decisions` created from `local/release-168-integrated` @ `eef91d92d961e5243e48e1da868abafb91c79afe` (matches pushed `alexfoxtm/main`)
- **Coordinator AGENTS.md read:** `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-dec11-coordinator-ba-4c6183476d125dfa/AGENTS.md` and `docs/architecture.md`; also read `docs/permissions.md` and `UPSTREAMS.md` (rules).
- **Files written (2 only, untracked in private worktree):**
  - `/Users/AleksandrSlobodanyuk/orca/tmp/t3-owner-decisions/owner-decisions.md`
  - `/Users/AleksandrSlobodanyuk/orca/tmp/t3-owner-decisions/receipt.md`
- **Mutations avoided:** No `git fetch`, no `git push`, no builds, no installs, no device commands, no signing, no commits, no edits to tracked files or other worktrees.

## Evidence Sources Verified

1. **Plugin chain:** `/Users/AleksandrSlobodanyuk/orca/tmp/t3-plugin-eval/plugin-eval/EVALUATION.md`, `UPSTREAMS.md` (Rule 9), `docs/permissions.md`.
2. **Transfer resume:** `/Users/AleksandrSlobodanyuk/orca/tmp/t3-assess-wfd/assess-185-wifi-direct.md`, `shared/file-resume.js`, `mac/filesend.js`, `mac/drop.js`, `shared/protocol.js`.
3. **Three `t3/*` remote refs:** `git ls-remote --heads alexfoxtm`, `gh pr list --repo alexfoxtm/TwinDesk --state open/all`, `git merge-base --is-ancestor`, `git cherry -v`, `git diff --stat` against `eef91d92`. Confirmed exact remote SHA for `t3/refresh-now-identity-guard` is `b4858a57d784f1479e8d1173ff3440b6d129855c` (prompt cited `b4858a42`). All 3 are non-ancestors of `main`; flagged **`STAYS-OPEN`** under the "never delete unmerged work" hard limit.
4. **168 rollback set:** `ls`/`du`/`find` on `/Users/AleksandrSlobodanyuk/orca/workspaces/twindesk-168` (~930 MB total; `rollback-168/` 430 MB, `products-168/` 38 MB, `artifacts/` empty, `records-168.sha256` verified present, `.git` has 0 commits), `maintenance-handoff-2026-12-13.md`, `gh release view v3.3.4-168` (`assets: []`).
5. **Installer-gap live port:** `/Users/AleksandrSlobodanyuk/orca/tmp/t3-patch-stack/patch-stacking-report.md`, `git show --stat cfcb303a d88fbcad`, `mac/fork-install.sh`, `mac/installer-gaps.patch`, `mac/install-targeting.patch`.
6. **Updater behavior:** `/Users/AleksandrSlobodanyuk/orca/tmp/t3-updater-analysis/t3-updater-analysis.md`, `shared/updates.js`, `shared/test/updates.js`, `shared/test/updater-precedence.js`.
7. **CLI `--install`:** `/Users/AleksandrSlobodanyuk/orca/tmp/t3-cli-install-analysis/docs/t3-cli-install-analysis.md`, `/Users/AleksandrSlobodanyuk/orca/tmp/t3-cli-install-analysis/receipt.md`, `/Users/AleksandrSlobodanyuk/orca/tmp/t3-headless-verify/ios-headless-install-developer.md`.
8. **Tag/release `v3.3.4-172`:** `git ls-remote --tags alexfoxtm 'refs/tags/v3.3.4*'`, `gh release list --repo alexfoxtm/TwinDesk`, `ios/ForkBuild.xcconfig` (`172`), `mac/package.json` (`3.3.4`), `CHANGELOG.md`, `AGENTS.md` §2.4, `/Users/AleksandrSlobodanyuk/orca/tmp/t3-stage-172-receipt/receipt.md`, `/Users/AleksandrSlobodanyuk/orca/tmp/t3-record-172/receipt.md`.
9. **TV release signing:** `android-tv/app/build.gradle.kts`, `android/app/build.gradle.kts`, `tools/build/release-matrix.record`, `tools/build/release-matrix.sh`, `tools/build/release-verify.sh`, `/Users/AleksandrSlobodanyuk/orca/tmp/t3-tv-android-audit/audit-android-tv-versions.md`.

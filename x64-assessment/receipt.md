# Receipt: Intel (x64) Mac support analysis (SubQ writer, round 1/3)

- Worktree: `~/orca/tmp/t3-x64-assess`
- Branch: `t3-x64-assess`, created from `8bc38b07` (Merge t3-integrated-candidate-12e
  (M12e) into candidate 12f)
- Head: the commit that adds this receipt and the analysis
- Deliverables: `x64-assessment/x64-mac-support.md` (one analysis markdown) and this
  receipt. Both are new files; no existing file was modified.
- Note: the base commit already tracks `receipt.md` at the repository root, and this
  brief forbids modifying existing files, so this receipt lives in
  `x64-assessment/receipt.md` instead.

## What was done

Read-only assessment of whether the fork still supports Intel (x64) Macs:

- Build scripts: `mac/build-app.sh`, `mac/build-dmg.sh`, `mac/package.json`,
  `mac-helper/build.sh`, `network/build.sh`, `ios-signer/build.sh`,
  `ios-control/build.sh`, `mac/gmessages/README.md`, `mac/fork-install.sh`,
  `tools/build/local-build.sh`, `.github/workflows/build-mac.yml`.
- Docs: `docs/architecture.md`, `docs/guide/*`, `README.md`, `docs/protocol.md`,
  `docs/tests.md`, `web/app.js`, `shared/updates.js`, `shared/test/updates.js`,
  `shared/about.js`, `mac-helper/Sources/macshare-helper/Deck.swift`.
- Releases: GitHub release metadata for `alexfoxtm/TwinDesk` (all 15 releases) and
  `InukaAsith/TwinDesk` (`v3.3.4`, `v2.5.3`); in-repo tags and `CHANGELOG.md`.
- Record drafts: `tools/build/release-matrix.record`, `~/orca/tmp/t3-record-172`,
  `~/orca/tmp/t3-record-revalidate*`, `~/orca/tmp/t3-stage-172-final-receipt`,
  `install-runbook-172.md`, `~/orca/tmp/t3-release-record`.

## Exits (read-only checks; no test suite applies to an analysis)

| Check | Result |
|---|---|
| `gh api repos/alexfoxtm/TwinDesk/releases --paginate` | 15 releases: 14 with 0 assets, `v3.3.0-103` with one `TwinDesk.ipa` |
| `gh release view v3.3.4-168 --repo alexfoxtm/TwinDesk --json assets` | `assets: []` |
| `gh release view v3.3.4 --repo InukaAsith/TwinDesk --json assets` | includes `TwinDesk-3.3.4-arm64.dmg` and `TwinDesk-3.3.4-x64_Intel.dmg` |
| `grep` for x64/Intel/arm64 across build scripts and docs | as cited in the analysis |

## Verdict

UNKNOWN for the official status: the source still builds x64 and nothing retires it,
but the fork has never shipped a Mac DMG and every release/staging record is
arm64-only. Recommendation only: the owner chooses between staging an x64 DMG and
retiring Intel explicitly.

## Did not

- No build, no signing, no install, no device, no push.
- No existing file modified; no tag, release or CI change.

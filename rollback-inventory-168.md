# Rollback inventory: twindesk-168 (read-only, round 1/3)

Source root: `~/orca/workspaces/twindesk-168/` (read-only; nothing copied or hashed in bulk).
Lane tip examined: `cbc659e9` ("build: honor the codesign display exit status in the rollback check").
Worktree base: `local/release-168-integrated` at `c29b69c9`.

## Rollback artifacts under `rollback-168/` (2 top-level entries)

| # | Path (relative to workspace) | Kind | Size | Version / build | Identity (read 2026-12-14) |
|---|---|---|---|---|---|
| 1 | `rollback-168/mac/TwinDesk Fork.app` | Mac .app bundle | 387 MB (directory) | 3.3.4 (168) | CDHash `609ab476495feaff401601bc0d8a8eb0f239c8d3`, team `5H4D7574Z4`; `codesign --verify --deep --strict` clean |
| 2 | `rollback-168/galaxy/twindesk-android-full-100168.apk` | Galaxy APK | 45,046,768 bytes | versionName 3.3.4, versionCode 100168 (per ROLLOUT-171 record) | sha256 `11aaf61a18aaad92c20eb5cacac2b767909f7952ef88b3cecbe8022acc56f2c3` |

`rollback-168/` contains nothing else: subdirs are exactly `mac/` and `galaxy/`.

## Adjacent kept products (not under `rollback-168/`, same workspace)

| # | Path | Kind | Size | Version / build | Identity (read 2026-12-14) |
|---|---|---|---|---|---|
| 3 | `products-168/TwinDesk.app` | iOS .app product (168) | 38 MB (directory) | 3.3.4 (168) | CDHash `c0b70d54c485f87eb3307af60f0cdf6e629ce868`, team `5H4D7574Z4` |
| 4 | `artifacts/TwinDesk-170-ee986136.ipa` | Unsigned 170 IPA | 12,850,474 bytes | 3.3.4 (170, from embedded `Payload/TwinDesk.app/Info.plist`) | sha256 `fcdf38ac4fc13f4ccc6c073a8c310068d1bd77a55aa18b52fcf8da8e158ec6dd` |

Total inventoried artifacts: **4** (2 rollback + 1 iOS product + 1 IPA).

## Fixture coverage at `cbc659e9` (`tools/build/rollback-check.test.sh`)

The fixture builds synthetic records for four classes and asserts OK plus each refusal
(missing, version, hash, seal/display):

| Fixture class | Covered by | Artifact present? |
|---|---|---|
| mac app (`app:cdhash`, incl. seal + display-exit modes) | mac-ok / seal / fail-with-hash / silent records | Yes — artifact 1 |
| galaxy apk (`apk:sha256`) | apk-ok / missing / version / hash records | Yes — artifact 2 |
| ios app (`app:cdhash`) | ios-app-ok / missing / version / hash records | Yes — artifact 3 |
| ios ipa (`ipa:sha256`, real zip + plutil read) | ipa-ok / missing / version / hash records | Yes — artifact 4 (build 170; fixture is build-agnostic) |

**Coverage gaps: none in either direction.** Every artifact present has a covering
fixture class, and every fixture class maps to an artifact present. No orphan checks,
no uncovered artifacts.

Notes (observations, not gaps):
- No TV APK is kept anywhere in the workspace, and the fixture has no TV-specific
  case (a TV APK would ride the existing `apk:sha256` path). Out of scope for 168.
- The ROLLOUT-171 record (`rollout/ROLLOUT-171-Mac-Galaxy.md`) independently records
  the same Mac CDHash (`609ab476…`), APK sha (`11aaf61a…f2c3`), and iOS CDHash
  (`c0b70d54…`) — consistent with the values read above.

## 170 unsigned IPA status

- Present: `artifacts/TwinDesk-170-ee986136.ipa` (12,850,474 bytes).
- sha256 `fcdf38ac4fc13f4ccc6c073a8c310068d1bd77a55aa18b52fcf8da8e158ec6dd` (computed 2026-12-14).
- Earlier sha record: **none found**. Searched `git log -S "TwinDesk-170"`,
  `git log --grep` for the sha and `ee986136`, and grepped the workspace for
  `fcdf38`/`ee986136` outside the filename itself. The name embeds short SHA
  `ee986136` (the "Stage local test candidate build 170" commit); no prior
  sha256 record of the IPA bytes exists to compare against, so this computed
  value is the baseline.

# Intel (x64) Mac support in the TwinDesk fork — analysis (round 1/3)

- Worktree: `~/orca/tmp/t3-x64-assess`, branch `t3-x64-assess`, base `8bc38b07`
  (Merge t3-integrated-candidate-12e (M12e) into candidate 12f), read on 2026-12-14.
- Question: does the fork still support Intel (x64) Macs?
- Method: read-only. Build scripts, docs, tags/notes, GitHub release metadata and the
  release-record drafts were read. No build, no device, no push. Nothing was modified.

## Verdict

**UNKNOWN** for the official status. The source tree still supports x64 and nothing
retires it, but the fork has never shipped a Mac artifact of either architecture, and
every release/staging record in use is arm64-only. Intel is neither declared supported
nor declared retired.

## 1. Build scripts: x64 is still a first-class arch (not arm64-only)

| File | Evidence |
|---|---|
| `mac/build-app.sh:3` | header: `npm run dist [x64\|arm64]` |
| `mac/build-app.sh:20-26` | `ARCH=${1:-$(uname -m)}`; accepts `x64` and `arm64`, rejects others |
| `mac/build-app.sh:41-53` | the same `$ARCH` is passed to mac-helper, gmessages, the embedded network, ios-signer and ios-control |
| `mac/build-app.sh:174,179` | electron-packager `--arch="$ARCH"`; output `TwinDesk Fork-darwin-$ARCH` |
| `mac/build-dmg.sh:4-6,22-27` | names both `TwinDesk-2.3.0-arm64.dmg` and `TwinDesk-2.3.0-x64.dmg`; arch read from `lipo -archs`, `x86_64` -> `x64`. DMG naming is not arm64-only |
| `mac/package.json:14-17` | `dist:x64`, `dist:arm64`, `dmg:intel` scripts exist |
| `mac-helper/build.sh:9-15` | `x64\|x86_64` -> `x86_64`; `arm64\|aarch64` -> `arm64` |
| `network/build.sh:37,53-54,235` | `mac <arm64\|x64>`; `x64` -> `mac_target=x86_64-apple-macos13.0` |
| `ios-signer/build.sh:10-15`, `ios-control/build.sh` | per-arch `bin/<x64\|arm64>` helpers |
| `mac/gmessages/README.md` | build `arm64` or use `x64` for Intel |

The release pipeline, however, is arm64-only:

- `.github/workflows/build-mac.yml:21` runs on `macos-26` (Apple silicon).
- `:112-113` is titled "Rust targets for both Mac architectures" but runs only
  `rustup target add aarch64-apple-darwin`.
- `:141-142` runs `npm run dist` and `npm run dmg` with no arch argument, so
  `uname -m` selects arm64.
- `:166` asserts exactly one DMG (`test "$#" -eq 1`), so a second (x64) DMG would fail
  the release verification; `:169-181` uploads/attaches `mac/dist/*.dmg`.
- `tools/build/local-build.sh:230-232` -> `mac/fork-install.sh`, which runs `npm run dist`
  (`mac/fork-install.sh:492`) with no arch, i.e. the host arch. On the owner's
  Apple silicon build Mac that is arm64.

## 2. Docs: no Intel statement, but Intel is still referenced

- `docs/architecture.md`, `docs/guide/*.md` and the README macOS build section say
  nothing about Intel, Apple silicon, x64 or arm64. There is no "Apple silicon only"
  claim anywhere in the docs.
- `docs/protocol.md:329`: the Swift helper is "Linked statically, arm64 and x86_64,
  built by `mac-helper/build.sh`".
- `web/app.js:1297-1300`: the Web download card still offers both
  "macOS / Apple silicon" and "macOS / Intel" (both link to the fork's releases page).
- `docs/tests.md:124`: the Web fork-links row names the "Intel DMG" as a download.
- `shared/about.js:25`: the architecture label map still includes `x64`.
- `mac-helper/Sources/macshare-helper/Deck.swift:395-397`: "temperature on Apple
  silicon ... (Intel Macs keep theirs in the SMC, not read here: nil)" — Intel is a
  handled runtime case, not removed.
- `shared/updates.js:183-190` and `shared/test/updates.js:36-49`: x64 asset selection
  is tested; `:42` says "Only Apple Silicon's on the release yet: an Intel Mac isn't
  given it (the release page opens instead)."

## 3. Past releases: the fork never shipped a Mac DMG; upstream did ship x64

- Fork releases (`gh api repos/alexfoxtm/TwinDesk/releases`, 15 releases):
  14 have no assets; the only asset ever uploaded is `TwinDesk.ipa` on `v3.3.0-103`.
  `v3.3.4-168` has **no assets**; its release body and `CHANGELOG.md` call it a
  "source release". So there was never an x64 artifact from this fork, and no arm64
  DMG either.
- Upstream `InukaAsith/TwinDesk` `v3.3.4` assets include both
  `TwinDesk-3.3.4-arm64.dmg` and `TwinDesk-3.3.4-x64_Intel.dmg` (also at `v2.5.3`).
  x64 Mac packaging exists in the upstream lineage this fork came from.
- In-repo tags: `v3.3.4-168` is "Stage TwinDesk 3.3.4 build 168"; no tag message
  mentions architecture.
- `CHANGELOG.md:1236` (upstream 2.3.0): "Intel Macs (#52)" was an upstream feature.

## 4. Record drafts: the x64 DMG is noted missing

| Record | Line | What it says |
|---|---|---|
| `tools/build/release-matrix.record` (in-tree, 168) | 24-25 | lists both `TwinDesk-3.3.4-arm64.dmg` and `TwinDesk-3.3.4-x64.dmg`, both `sha256:PENDING` (never staged) |
| `~/orca/tmp/t3-record-172/receipt.md` | 40 | "The standard phone APK and the x64 DMG were not staged; only the full APK and the arm64 DMG are recorded." |
| `~/orca/tmp/t3-record-172/tools/build/release-matrix-172.record` | 28 | "Not staged in this lane: the TV APK, the standard phone APK, the x64 DMG. PENDING is refused." |
| `~/orca/tmp/t3-record-revalidate-release-matrix-172.record` | 15, 40 | "the IPA is unsigned and the x64 DMG is not staged"; the Mac row is the arm64 DMG only |
| `~/orca/tmp/t3-record-revalidate-record-8ce203a7.draft` | 15, 40 | same wording, same single arm64 row |
| `~/orca/tmp/t3-stage-172-final-receipt/summary.md` | 17 | staged Mac DMG is `TwinDesk-Fork-3.3.4-arm64.dmg` only |
| `install-runbook-172.md` | 57, 176 | installs from `TwinDesk-Fork-3.3.4-arm64.dmg` only |
| `~/orca/tmp/t3-release-record/receipt.md` (168) | 13-15 | the 168 record names the Mac app bundle only, no DMG rows |

## What is not evidence

- `mac/build-app.sh` accepting x64 proves the code path existed, not that an x64 app
  was built, signed or tested on Intel hardware in this fork.
- Upstream x64 DMGs prove the shared codebase can ship Intel, not that this fork does.
- The Intel row in the Web download card points at the releases page, where no Intel
  (and no Mac) artifact exists.

## Recommendation (for the owner to decide)

1. If Intel Macs are still supported: build and stage `TwinDesk-Fork-<ver>-x64.dmg`
   (`npm run dmg:intel`), add the `x86_64-apple-darwin` Rust target, change the
   release workflow that asserts exactly one DMG, fill the x64 row in the release
   record, and test on real Intel hardware.
2. If they are not: retire Intel explicitly, the way Windows/Linux were retired in
   AGENTS.md § 1.1/§ 2.4 and the CHANGELOG, and remove the Intel row from the Web
   download card, the x64 record target, and `dist:x64`/`dmg:intel` if the code goes
   too.
3. Until one is done, do not advertise an Intel download: no Intel artifact exists.

# Mac updater build-precedence analysis (lane F, round 1/3)

Scope: `shared/updates.js` (offer gate) + lane `00715fee` (install-time gate in
`shared/selfupdate.js`), read at `00715fee` via `git show` from a private worktree
of `local/release-168-integrated`. No code changed.

## Comparison chain

**Gate 1 — offer** (`Updates.check`, `shared/updates.js`):

1. Mac fork only (`platform === 'mac'` + `alexfoxtm/twindesk`, :254):
   `offeredBuild` / `installedBuild` via `forkBuildVersion` (:378–379), which accepts
   only canonical `X.Y.Z-N` (`N` = 1–9999, no leading zeros, components ≤ 2147483647,
   tag must start with `v`; :156). `available = comparable && offered > installed`
   (:380–381), where `comparable` means both sides parsed. Marketing version plays
   **no role** here. Uncomparable → not offered, `download = null` (:385).
2. Everywhere else: `compare()` (:120–153) — **build first** when both sides carry one
   and they differ (:127), then marketing numbers (:128), then pre-release, then build
   (:132–152). Comment states the intent: the fork build counter is global and
   monotonic, so `3.3.5-1` is *not* above `3.3.4-172` (:124–125).

**Gate 2 — install** (`_macCheck`, `shared/selfupdate.js:294–296` → `bundleVersions`
over the app plus each `.appex` under `Contents/PlugIns` → `releaseMismatch`):

1. `releaseFields(tag)` splits via `parse()` (:379–381); pre-release/unparseable tags
   fall back to whole-tag string equality with `CFBundleShortVersionString`.
2. Marketing (`CFBundleShortVersionString`) must match **exactly** (:393).
3. If the tag names a build, bundle `CFBundleVersion` must be numeric and
   **>= tag build** — a *higher* build is accepted as "still this release's app";
   marketing-only tags skip the build check (:394–398).

## Scenarios

- **Accepted, correctly:** installed `3.3.4-172`, release `v3.3.4-173`. Gate 1:
  comparable, 173 > 172 → offered. Gate 2: staged bundle `3.3.4` / `173` →
  marketing equal, build equal → installed.
- **Risky (refused despite newer marketing):** installed `3.3.4-172`, release
  `v3.3.5-1`. Gate 1: comparable, 1 < 172 → `available = false` (pinned by test in
  `fa014b6a`). A user reading only marketing versions sees a newer `3.3.5` refused.
  Intended while the build counter is truly global/monotonic, but if the counter ever
  resets, branches, or a marketing bump ships build `1`, newer code is silently
  unoffered with only a "couldn't verify" error (:400). Mirror risk at gate 2:
  `>=` accepts a hotter bundle than the tag, so a mislabeled DMG passes as the release.

## Recommended rule (SHOULD, no code change)

The updater SHOULD treat the fork build number as authoritative only when both the
installed version and the release tag carry canonical comparable builds; when they do
not, it SHOULD fall back to marketing-version ordering for the offer decision and
refuse to install rather than silently accept a bundle whose marketing version
differs from the tag.

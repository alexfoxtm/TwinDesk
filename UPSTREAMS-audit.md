# UPSTREAMS.md audit (round 1)

- Target: `UPSTREAMS.md` at branch `t3-upstreams-audit`, created from `local/release-168-integrated`
- Head: `c29b69c91c35a72ba59a476c4e3b06e6230c3e80`
- Compared against: `upstream/main` = `178adf4190e2e6fcb4da6e4e6e8835c9efb0b17f`, `duodesk/main` = `50125ca0c4f73ab3253e739dd8a6ec9cf1a8444b`
- Verdict: the record is largely accurate. One material gap (December 13 table), one stale statement, two wording inconsistencies.

## What was verified

- **Every hash in the document resolves.** 135 unique full hashes: 118 are commits in `upstream/main`, 0 in `duodesk/main`, 17 are "other" (16 recorded fork bases plus `df9a5b42`, an upstream #468 commit that is no longer reachable from any ref but exists in the object database), 0 missing.
- **Claims that name a fork commit are true.** All 17 backticked fork commits (`1ac4f116`, `90ab0adb`, `3af8faa8`, `86dba1f7`, `ca34bb76`, `611bd2f7`, `755f99eb`, `063eeb64`, `e45cf0b0`, `6fc3679c`, `b8ab7e2f`, `ab644dd8`, `f0a10295`, `c5648b2e`, `6d815b0d`, `0a2ec142`, `943ba1df`) exist and are ancestors of HEAD.
- **All 10 patch-id equivalence claims hold** (`515e4def`=`063eeb64`, `9f9bddce`=`e45cf0b0`, `c8882658`=`6fc3679c`, `c12464d9`=`b8ab7e2f`, `4003b0d9`=`ab644dd8`, `e6cbc6b3`=`f0a10295`, `f24e851e`=`6d815b0d`, `d3843549`=`0a2ec142`, `7f73e9b2`=`943ba1df`, `6fd0f686`=`c5648b2e`).
- **Recorded counts reproduce.** `ab4473a5..8172b691`: 27 non-merge commits and 8 merges (line 177). `366c5ae1..ab4473a5`: 20 commits, 14 first-parent (line 149). `git cherry 1a8f6f18 8172b691 ab4473a5`: 10 `-` and 17 `+` (line 178). `v3.3.3` = `86baa29a`, `v3.3.4` = `d3843549` (lines 135, 217).
- **Recorded ranges are fully covered** except December 13: `693a1ad5..6f8b7ff4` 3/3, `366c5ae1..ab4473a5` 15/15, `ab4473a5..8172b691` 27/27, `v3.3.3..v3.3.4` 2/2, PR #480 1/1, PR #482 1/1.
- **Spot-checked effects are in the tree**: `LOCK_MAX_MS`/`newQk`/`_ownHost`, `safeName`/`RUNS`, `availableFormats`/`kept`, `START_LIMIT`, `/v1/layout` and the layout modules, `flipScroll` (Kotlin and Swift), `viewport-fit=cover`, `label_power_tile`, `sweepParts`/`sweepLater`, `shared/atomicfile.js`, `shared/disconnect-alerts.js`, `shared/imgsize.js`, Preinstalled apps, Back up texts and calls, the portal-editor strings, the LaunchAgent login item, `in.kd` `mods` in the Android viewer and iOS `Screen.swift`, `localDisplays` in the helper, `helperLocalPortals` in `mac/mesh/kvm.js`, `alexfoxtm-twindesk://` registered with `macshare://` unregistered, and application id `io.github.alexfoxtm.twindesk.android`.

## Drift

### 1. December 13 table misses 19 upstream commits (worst)

`UPSTREAMS.md:245-279` (and the note at `:281`). Upstream range `8172b691..178adf41` has 51 non-merge commits; 32 are named and 19 are not:

`007d3028`, `9a8c18cc`, `65930c65`, `b09f3961`, `fe47080e`, `d9eba161`, `6cbc1c8a`, `399f9ad6`, `6cff1b9a`, `8a721c48`, `4f042543`, `e7d03589`, `fa8c41c1`, `2c769aa0`, `119b10d7`, `328dd6ce`, `6fc9d9f2`, `44f52508`, `a758c50b`.

Two of them were **ported**, so "no ported upstream change is missing from the record" fails:

- `a758c50b` "Traditional Chinese (zh-TW) on every app (#335)…" -> fork `f74a3287`, identical subject and overlapping files (`shared/lang/zh-TW.js`, `web/lang/zh-TW.js`, Android `zh-TW.json`, iOS `zh-TW.json`, `zh-Hant` resources).
- `2c769aa0` "Traditional Chinese: the cursor portal editor strings from #474 and #475" -> fork `a995a921`, identical subject, 15 of 16 added zh-TW keys common.

The other 17 are host-only skips (Windows/Linux, or shared files that serve them: `shared/linuxnotify.js`, `shared/phonelinks.js`, `shared/test/wlclip.js`, `shared/test/shellmenu-classic.js`, media strings). Rules 5 (`:18`) and 9 (`:23`) require one row per upstream commit and a recorded `skipped: Windows/Linux` decision; the preamble at `:245` does not satisfy that per commit.

Recommended edit only: add the missing rows, linking the two ports to `f74a3287`/`a995a921` and marking the rest `skipped: Windows/Linux`. Minimum: extend `:281` with the upstream commit links and authors, and list the 17 skipped hashes.

### 2. Stale #423/#424 statement

`UPSTREAMS.md:144`: "Open upstream pull requests #423 and #424 were not merged upstream and were not taken." Against current `upstream/main`, `76473199` (#423) and `5317df76` (#424) are merged, and rows `:164` and `:170` already say "#423 is merged now" / "#424 is merged now" and describe adaptations.

Recommended edit only: qualify `:144` as the December 4 state, or replace it with a pointer to `:164` and `:170`.

### 3. Rule 4 vs adopted marketing versions

`UPSTREAMS.md:17` says to leave out "version bumps", but `:108` records adopting the 3.3.2 marketing version (`91daf3ad`) and `:204` the 3.3.4 marketing version and release notes (`3e596cff`).

Recommended edit only: narrow rule 4 to build numbers/update channels, or say in it that the marketing version may be adopted.

### 4. Missing heads/bases at the time

`UPSTREAMS.md:114` and `:210` say "Upstream head not recorded at the time"; `:123` says "Fork base not recorded at the time". Rule 6 (`:19`) asks to compare from the last recorded head.

Recommended edit only: fill what git/tags can supply (`v3.3.4` = `d3843549` for the December 10 section) or mark these as accepted exceptions.

## Limits

Presence of a commit in the object database does not prove each stated effect. Only rows naming a fork commit, a patch-id pair, a reproducible count or a distinctive token were checked semantically; the remaining rows are plausible but not independently verified here. `df9a5b42` is not reachable from any current ref.

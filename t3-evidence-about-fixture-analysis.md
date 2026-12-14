# Lane L round 1/3 — candidate-evidence + about-fork-link fixture coverage

Analyzed at coordinator HEAD `94eb6cd1`. Worktree base `local/release-168-integrated` (`c29b69c9`).
Recommendation only — no code change.

## 1. candidate-evidence (`mac/test/candidate-evidence.js`)

**Receipt binding (record describes its own artifact).** Each target's `artifact.sha256`
must equal the file digest (`verifyTarget`, coordinator lines 395–400); one resolved
file cannot serve two targets (390–391, "another target's artifact"); missing file
refused (392–393); wrong package id refused (408–410, `TARGET_ID` per target, 50–55);
record `build` must equal both `ios/ForkBuild.xcconfig` at HEAD (415–417) and the
artifact metadata build (418–425); record `variant` must equal metadata variant, and
`unknown` metadata never satisfies a specific variant (428–436; `variantOf`, 82–87).
Negative cases exist for: foreign sha/tree (774–776), foreign build (777–780),
variant mismatch both directions (781, 831–841), swapped digest (782), wrong bundle
id (783–785), Broadcast wrong build/version (786–791), Share wrong id (792–794),
missing Share appex (795–797), two Payload apps (798–800), text-as-ipa/apk/dmg
(801–812), wrong container format (804–806), missing file (813), unknown/empty
targets (814–816), missing build (816), shared artifact file (817–823), handset APK
as TV package (828–830).

**Fork-origin gate (recovery).** `verifyRecovery` (443–481): only a fully specified
40-hex commit id (446–448); must resolve to a commit distinct from HEAD/candidate
(457–463); must be an ancestor of the candidate (467–469); its `ForkBuild` must be
strictly lower (471–477). Negative cases: tag/branch/`HEAD`/abbreviated ids (844–847),
recovery == candidate (848), non-ancestor side commit (849), equal/higher build
(850–851), unresolvable id (852), artifact path as recovery (853).

**About-link-adjacent rule inside this fixture:** none — it checks package ids and
builds, not URLs.

## 2. about-fork-link (`mac/test/about-fork-link.js`)

**Fork-origin rules asserted:** exactly one fork source-link value across
`shared/about.js` + both Mac ipc files (52–53); every source URL equals
`https://github.com/alexfoxtm/TwinDesk`, never upstream (55–57); releases links
equal the fork releases URL (58–60); the `upstream` key stays the separate
upstream releases URL (61–63); Mac About row shows `github.com/alexfoxtm/TwinDesk`
exactly once (64–65); TV About Source fact names the fork and TV names upstream
zero times (66–67, 70–71); TV About is inert — any `Intent`/`startActivity`/`Uri`
browser route fails until it carries a fork-URL check (72–73); fork build number
pinned to 168 (74, via 18). Negatives: upstream shared/ipc/TV source (81–85),
version change (84), upstream TV About (85), TV browser route (86). Opener
allowlist (113–146, both `mac/ipc.js` and `mac/mesh/ipc.js`): `github`→fork,
`releases`→fork releases, `upstream`→upstream releases under both eager and lazy
browser stubs (124–135); arbitrary strings/`macshare://`/non-strings/`logs`/
`downloadUpdate` open nothing but the log folder/download still work (127–133);
mutated `links.github = UPSTREAM` is caught (138–144).

## 3. Realistic failure modes with NO covering case

1. **DMG build/variant taken on trust.** `inspectMacImage` (359–367) only runs
   `hdiutil imageinfo`; build and variant become a "not verified" note, and the
   good fixture *accepts* a mac target on that basis (727–730). A record naming
   the right build with a stale/forged DMG is accepted — the strongest hole found.
   Recommendation: require out-of-band mac build proof (e.g. notarization ticket
   or embedded build stamp) or mark mac coverage explicitly unproven in the
   accepted line.
2. **APK gates vanish without an Android SDK.** Handset-vs-TV package-id and
   versionCode-offset checks only run when `aapt2`/`aapt` + `android.jar` exist;
   otherwise one log line notes the skip (689–714) and the suite still prints ok.
   A machine without the SDK silently passes the exact mix-up the fixture is for.
   Recommendation: fail (or separately flag) when the SDK is absent on a lane
   that claims android/tv coverage.
3. **iOS and Android-handset About screens unchecked.** The fork-link fixture
   covers Mac (`ui-about.js`, both ipc files) and TV (`MainActivity.kt`) only;
   a fork→upstream source regression in `ios/` or `android/` About UI passes.
   Recommendation: extend `facts()`/`check()` to those About surfaces.
4. **Version pin conflates tampering with routine bumps.** `VERSION_UNCHANGED`
   (18, 74, 84) fails on any legitimate `CURRENT_PROJECT_VERSION` bump until the
   fixture is edited, training lanes to touch the tripwire routinely.
   Recommendation: read the expected build from `ios/ForkBuild.xcconfig` history
   or the release manifest instead of a literal.
5. **Minor:** no negative case for extra/unknown record keys (`exactKeys`, 73–77);
   missing `recovery` field (535–536) untested; mutated `releases`/`upstream`
   opener keys untested (only `github` mutated, 138–144); a deleted (vs altered)
   link line crashes in `grab()` (20–24) instead of failing cleanly; `--inspect`
   CLI path (886–901) has no fixture assertions.

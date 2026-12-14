# Lane Q receipt — updater precedence test

- Worktree: `~/orca/tmp/t3-updater-precedence-test`
- Branch: `t3-updater-precedence-test`
- Base: `t3-integrated-candidate` (see note 1)
- File added: `shared/test/updater-precedence.js` (see note 2)
- Command: `node --test shared/test/updater-precedence.js`
- Result: exit 0, `pass 3`, `fail 0` (`tests 3`)

## Cases

1. Installed `3.3.4-172`, offered `v3.3.4-173`: gate 1 offers it with its dmg
   download and `_installable()` is true; gate 2 accepts a staged app whose
   marketing is `3.3.4` and build `173`.
2. Installed `3.3.4-172`, offered `v3.3.5-1`: refused (`available` false,
   `download` null, not installable). This records today's build-authoritative
   behavior; it does not endorse it. Lane F (`t3-updater-analysis.md`) flags the
   risk if the global build counter ever resets or branches.
3. Install gate with tag `3.3.4-173` over a staged app that says `3.3.5`:
   refused (`has version 3.3.5, not 3.3.4`) even though the build matches.

## Regression check (temporary source mutations, restored afterwards)

- Drop the build-first branch in `compare` -> case 2 fails.
- Make `releaseMismatch` ignore marketing -> case 3 fails.
- Forget the installed build in the offer gate -> case 1 fails.

Each mutation turned exactly one case red; the restored tree is green.

## Notes

1. The brief named `local/release-168-integrated` as the base, but that branch
   does not contain the updater commits the brief describes (`fa014b6a`,
   `00715fee`, and later). They are on `t3-integrated-candidate`, so the branch
   is based there; with the older base, case 1 could not be installable and
   case 3 would not exercise the marketing comparison.
2. Placed in `shared/test/` beside the modules under test and the existing
   `updates.js` / `selfupdate-mac-version.js`, rather than the suggested
   `mac/test/`; both are run, `shared/test/*.js` by the Ubuntu job.
3. At this base the install gate requires the bundle build to equal the tag's
   build (not `>=`, which lane F read at `00715fee`); case 1 uses an equal build,
   so it pins the marketing-exact part either way.

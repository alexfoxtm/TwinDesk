# Receipt — lane W round 2/3: DMG-tightening row and gap-row update

- Worktree: `~/orca/tmp/t3-docs-new-fixtures-2`
- Branch: `t3-docs-new-fixtures-2`, base `1bdd1805` (successor of lane W round 1)
- Changed: `docs/tests.md` (one row updated, one added in Existing coverage), this receipt. No other file.
- Integration-risk probe (coordinator repo): `t3-dmg-verify-fix`, `t3-mesh-ref-fix` and `t3-updater-precedence-test` are all visible; `t3-dmg-verify-fix` and `64df928f` both resolve to `64df928f fix(mac): verify the .dmg's embedded app build`. Lane U's work is present, so this does not block lane A's merges. Round 1's receipt said that branch had no commits beyond the base; that was wrong.
- Read from `64df928f`: `mac/test/candidate-evidence-dmg-gap.js` (tightened), `mac/test/candidate-evidence.js` (fix and stale-DMG fixture case), and the commit message.

## Rows

1. **DMG build trust** (updated, `existing`): now describes the tightened test's current assertions. A stale embedded build (167 against a record's 168) is refused naming `metadata build 167`, a bare image is refused for `has no .app bundle`, and a consistent image is accepted with only the variant left as a note. It no longer "fails on purpose"; it is a regression test.
2. **DMG embedded build** (added, `existing`): the fix attaches the image read-only, reads the one app's `Info.plist`, detaches it, and compares the record's build with the image's own. The main fixture refuses a 167 image for a 168 record, accepts a consistent one with only `variant not verified`, and still refuses text renamed to a `.dmg`.

## Run

`python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .`

Summary line: `scope: docs - 26 files, 26 reachable, 0 not`

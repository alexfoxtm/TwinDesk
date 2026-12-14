# Receipt — lane W round 1/3: docs rows for the newest fixtures

- Worktree: `~/orca/tmp/t3-docs-new-fixtures`
- Branch: `t3-docs-new-fixtures`, base `local/release-168-integrated` (`c29b69c9`)
- Changed: `docs/tests.md` (two rows appended to Existing coverage), this receipt. No other file.
- Sources read from their lane branches, not copied:
  - `shared/test/updater-precedence.js` from `t3-updater-precedence-test`, head `ea4edb23`.
  - `mac/test/candidate-evidence-dmg-gap.js` from `t3-dmg-gap-test`, head `92663623`.
- Omitted: the pending DMG-tightening fix on `t3-dmg-verify-fix` has not landed (that branch has no commits beyond the base), so no row documents its test run.

## Rows added

1. **Mac updater precedence** (`new`): the offer gate needs a strictly higher fork build; the install gate needs the tag's marketing version to match exactly and its build to be no higher than the staged bundle. Includes the build-before-marketing refusal that pins today's behaviour, and the marketing mismatch at install.
2. **DMG build trust** (`gap evidence (fails on purpose)`): the candidate-evidence verifier accepts a `.dmg` record on trust when the image embeds a stale build or no app `Info.plist`; each test proves the acceptance, then fails naming the assertion to tighten.

## Run

`python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .`

Summary line: `scope: docs - 26 files, 26 reachable, 0 not`

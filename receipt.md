# Receipt

- Task: TwinDesk SubQ writer fix, round 1/3, of `UPSTREAMS.md`.
- Source read: `AGENTS.md` and `UPSTREAMS.md` in `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-dec11-coordinator-ba-4c6183476d125dfa`.
- Lane audit read: `UPSTREAMS-audit.md` in `/Users/AleksandrSlobodanyuk/orca/tmp/t3-upstreams-audit` (branch `t3-upstreams-audit`), each claim re-verified before editing.
- Worktree: `/Users/AleksandrSlobodanyuk/orca/tmp/t3-upstreams-fix`, created with `git worktree add -b t3-upstreams-fix ~/orca/tmp/t3-upstreams-fix local/release-168-integrated`.
- Base: `local/release-168-integrated` = `c29b69c91c35a72ba59a476c4e3b06e6230c3e80`.
- Upstream refs used: `upstream/main` = `178adf4190e2e6fcb4da6e4e6e8835c9efb0b17f`; `duodesk/main` = `50125ca0c4f73ab3253e739dd8a6ec9cf1a8444b`.
- Checks run (read-only git): `rev-list --no-merges --count 8172b691..178adf41` = 51, and every commit hash grepped in `UPSTREAMS.md` before and after the edit; `log -1` subjects and `diff-tree` file lists for the 19 unrecorded commits; subject identity and file overlap of `a758c50b`->`f74a3287` and `2c769aa0`->`a995a921`, both ancestors of HEAD; `merge-base --is-ancestor 76473199 upstream/main` and `5317df76 upstream/main` (both true); `v3.3.4` = `d3843549` is an ancestor of `df9a5b42`; parent of the DuoDesk 2.5.0 port `57b07f50` = `9c0eb483`; `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py` on the repo.
- Result: 19 rows added for `8172b691..178adf41` (2 ported: `a758c50b`->`f74a3287`, `2c769aa0`->`a995a921`; 17 `skipped: Windows/Linux`); stale #423/#424 line corrected (`76473199`, `5317df76` are in `upstream/main`); rule 4 narrowed to build-number and version-code bumps, with marketing versions allowed only when a row records them after a runtime check; `:114` and `:210` marked accepted exceptions with their known bounds, `:123` filled with `9c0eb483`. Every non-merge commit in the range is now named in the table.
- Files changed: `UPSTREAMS.md`, `receipt.md`.
- Commit: one commit on `t3-upstreams-fix`. No push.

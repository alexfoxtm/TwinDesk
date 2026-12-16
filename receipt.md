# Receipt

- Task: TwinDesk SubQ writer audit, round 1/3, of `UPSTREAMS.md`.
- Source read: `AGENTS.md` and `UPSTREAMS.md` in `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-dec11-coordinator-ba-4c6183476d125dfa`.
- Audit worktree: `/Users/AleksandrSlobodanyuk/orca/tmp/t3-upstreams-audit`, created with `git worktree add -b t3-upstreams-audit ~/orca/tmp/t3-upstreams-audit local/release-168-integrated`.
- Base/head: `local/release-168-integrated` = `c29b69c91c35a72ba59a476c4e3b06e6230c3e80`.
- Upstream refs used: `upstream/main` = `178adf4190e2e6fcb4da6e4e6e8835c9efb0b17f`; `duodesk/main` = `50125ca0c4f73ab3253e739dd8a6ec9cf1a8444b`.
- Checks run (read-only git): `cat-file -e` and `merge-base --is-ancestor` on all 135 full hashes in `UPSTREAMS.md`; `rev-parse`/ancestor check on the 17 backticked fork commits; `git patch-id --stable` on the 10 claimed equivalence pairs; `rev-list --no-merges --count`, `--merges --count`, `--first-parent --count` on the recorded ranges; `git cherry 1a8f6f18 8172b691 ab4473a5`; `rev-parse` on tags `v3.3.3` and `v3.3.4`; `git log`/`grep` content checks for the claimed tokens; subject-match of every upstream commit in `8172b691..178adf41` against HEAD-reachable fork commits.
- Result: no false "present" claim found in the checked sample. Drift found: 19 unrecorded upstream commits in the December 13 range, 2 of them ported (`a758c50b` -> `f74a3287`, `2c769aa0` -> `a995a921`); stale #423/#424 statement at line 144; rule 4 vs marketing-version rows; missing heads/bases at lines 114, 123, 210. Details in `UPSTREAMS-audit.md`.
- Files produced in this worktree: `UPSTREAMS-audit.md`, `receipt.md`. No other files. `UPSTREAMS.md` was not edited.
- No commit, no push.

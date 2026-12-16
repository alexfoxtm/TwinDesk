# Receipt — upstream port intake rescan (round 1/3)

- Worktree: `~/orca/tmp/t3-upstream-rescan`, branch `t3-upstream-rescan` (from `local/release-168-integrated` at `8cd90aae`).
- Files added: `intake/upstream-intake.md`, `intake/receipt.md`. No existing file touched. The base commit already tracks a `receipt.md` (integration receipt, candidate 8d) at the worktree root, so this round's two files are kept in `intake/` rather than overwriting it.
- Baseline: `t3-upstream-tags` at `2eb35587`; it recorded TwinDesk main `178adf41` and DuoDesk main `50125ca0`.
- Method: `git ls-remote` for heads and tags on both upstreams only (no fetch/pull/push); `git log`/`git show`/`git tag` against objects already in the clone.
- Heads read: upstream `HEAD`/`refs/heads/main` = `178adf4190e2e6fcb4da6e4e6e8835c9efb0b17f`; duodesk `HEAD`/`refs/heads/main` = `50125ca0c4f73ab3253e739dd8a6ec9cf1a8444b`.
- Tags: all remote tags already local; newest upstream `v3.3.4` (`d3843549`), duodesk `v2.5.0` (`00850e78`). No new tag, so no new release notes.
- Counts: TwinDesk 0 new (`178adf41..upstream/main` empty); DuoDesk 0 new since the baseline (`50125ca0` unchanged).
- Nothing ported; intake only.

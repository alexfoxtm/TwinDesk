# Receipt — upstream port intake rescan-3 (round 1/3)

- Worktree: `~/orca/tmp/t3-upstream-rescan-3`, branch `t3-upstream-rescan-3` (from `local/release-168-integrated` at `9db270e0`).
- Files added: `intake/upstream-intake.md`, `intake/receipt.md`. No existing file touched; the base commit's root `receipt.md` is left as is, so this round's files are kept in `intake/`.
- Baseline: rescan-2 at `2eb35587` (`t3-upstream-tags`); it recorded TwinDesk main `178adf41` and DuoDesk main `50125ca0`.
- Method: `git ls-remote` for heads and tags on both upstreams only (no fetch/pull/push); `git cat-file`/`git tag` against objects already in the clone.
- Heads read: upstream `HEAD`/`refs/heads/main` = `178adf4190e2e6fcb4da6e4e6e8835c9efb0b17f`; duodesk `HEAD`/`refs/heads/main` = `50125ca0c4f73ab3253e739dd8a6ec9cf1a8444b`.
- Tags: all remote tags already local; newest upstream `v3.3.4` (`d3843549`), duodesk `v2.5.0` (`00850e78`). No new tag, so no new release notes.
- Counts: TwinDesk 0 new; DuoDesk 0 new.
- Nothing ported; intake only.

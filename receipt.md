# Receipt — upstream port intake (round 1/3)

- Worktree: `~/orca/tmp/t3-upstream-scan`, branch `t3-upstream-scan` (from `local/release-168-integrated` at `c29b69c9`).
- Files added: `upstream-intake.md`, `receipt.md`. No existing file touched.
- Method: `git ls-remote` for both upstream heads only (no fetch/pull/push); `git log`/`git show` against objects already present in the clone for dates, subjects and file stats.
- Heads read: upstream `HEAD`/`refs/heads/main` = `178adf4190e2e6fcb4da6e4e6e8835c9efb0b17f`; duodesk `HEAD`/`refs/heads/main` = `50125ca0c4f73ab3253e739dd8a6ec9cf1a8444b`.
- Counts: TwinDesk 0 new (`178adf41..upstream/main` empty); DuoDesk 2 new (`00850e78..duodesk/main`), both non-code.
- Nothing ported; intake only.

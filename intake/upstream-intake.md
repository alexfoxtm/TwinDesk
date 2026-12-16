# Upstream port intake (round 1/3 rescan, read-only)

No fetch, pull or push. Heads and tags read with `git ls-remote`; dates, subjects
and file stats from objects already in the local clone. Baseline:
`t3-upstream-tags` at `2eb35587`, whose intake recorded TwinDesk main
`178adf41` and DuoDesk main `50125ca0`.

| Upstream | Remote head (`refs/heads/main`) | New commits since the baseline |
| --- | --- | --- |
| InukaAsith/TwinDesk | `178adf4190e2e6fcb4da6e4e6e8835c9efb0b17f` | 0 |
| 0xCodez/DuoDesk | `50125ca0c4f73ab3253e739dd8a6ec9cf1a8444b` | 0 |

## TwinDesk (InukaAsith)

None. `HEAD` and `refs/heads/main` are still `178adf41` (2026-12-13), so
`178adf41..upstream/main` is empty. The newest tag is `v3.3.4` (`d3843549`),
already local and an ancestor of `178adf41`.

## DuoDesk (0xCodez)

None beyond the two commits already listed at the baseline: `53d0b5a0`
(Vercel deploy config) and `50125ca0` (README screenshots), both 2026-10-31 and
non-code. `main`/`HEAD` is still `50125ca0`. The newest tag is `v2.5.0`
(`00850e78`), already recorded as ported.

## New tags and release notes

None. Every tag on both remotes is already in the local clone (TwinDesk through
`v3.3.4`, DuoDesk through `v2.5.0`). With no new tag there is no new release
note.

## Top port candidates

None this round. Recheck after either upstream `main` moves.

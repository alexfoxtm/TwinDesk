# Upstream port intake (round 1/3 rescan-3, read-only)

No fetch, pull or push. Heads and tags read with `git ls-remote` only. Baseline:
rescan-2 at `2eb35587` (`t3-upstream-tags`), which recorded TwinDesk main
`178adf41` and DuoDesk main `50125ca0`.

| Upstream | Remote head (`refs/heads/main`) | New commits since baseline |
| --- | --- | --- |
| InukaAsith/TwinDesk | `178adf4190e2e6fcb4da6e4e6e8835c9efb0b17f` | 0 |
| 0xCodez/DuoDesk | `50125ca0c4f73ab3253e739dd8a6ec9cf1a8444b` | 0 |

## TwinDesk (InukaAsith)

None. `HEAD` and `refs/heads/main` are still `178adf41`, the baseline head.
Newest tag is still `v3.3.4` (`d3843549`), already local.

## DuoDesk (0xCodez)

None. `HEAD` and `refs/heads/main` are still `50125ca0`, the baseline head.
Newest tag is still `v2.5.0` (`00850e78`), already local.

## New tags and release notes

None. Every remote tag on both upstreams is already in the local clone
(TwinDesk through `v3.3.4`, DuoDesk through `v2.5.0`). No new tag means no new
release note.

## Port candidates

NONE. No new commit or tag to judge. Recheck after either upstream `main` moves.

# Upstream port intake (round 1/3 rescan-4, read-only)

No fetch, pull or push. Heads, tags and pull refs read with `git ls-remote` only.
Baseline: rescan-3 at `2eb35587` (`t3-upstream-scan`), whose record was TwinDesk
main `178adf41`, DuoDesk main `50125ca0`, TwinDesk tags through `v3.3.4`,
DuoDesk tags through `v2.5.0`, and the open-PR intake.

| Upstream | Remote head (`refs/heads/main`) | New commits |
| --- | --- | --- |
| InukaAsith/TwinDesk | `178adf4190e2e6fcb4da6e4e6e8835c9efb0b17f` | 0 |
| 0xCodez/DuoDesk | `50125ca0c4f73ab3253e739dd8a6ec9cf1a8444b` | 0 |

## TwinDesk (InukaAsith)

None. `main` is still `178adf41`, the head of the last ported batch. Every remote
tag is already local; the newest is still `v3.3.4` (`d3843549`). No new tag, so no
new release note.

## DuoDesk (0xCodez)

None. `main` is still `50125ca0`, the last recorded port. Every remote tag is
already local (`v2.5.0` at `00850e78`, plus `v2.5.0-beta.2` and `.3`). No new tag
or release note.

## Open PRs

Same set as the baseline intake: upstream 196 `refs/pull` entries, duodesk 14, the
same totals recorded then, so no PR was opened or closed since.

Plugin chain, triple-checked (head SHA, still open, not merged into `main`):

| PR | Baseline head | Head now | Open | Ancestor of `main` |
| --- | --- | --- | --- | --- |
| [#497](https://github.com/InukaAsith/TwinDesk/pull/497) | `46863c3b` | `46863c3b` | yes | no |
| [#493](https://github.com/InukaAsith/TwinDesk/pull/493) | `3c7b3350` | `3c7b3350` | yes | no |
| [#498](https://github.com/InukaAsith/TwinDesk/pull/498) | `d5c5960b` | `d5c5960b` | yes | no |
| [#504](https://github.com/InukaAsith/TwinDesk/pull/504) | `ef63bd5e` | `ef63bd5e` | yes | no |

No movement in the chain. The other recorded PRs are also at their baseline heads
(TwinDesk #505 `619e40f7`, #503 `a1d655d0`, #500 `d3904ee5`, #468 `df9a5b42`;
DuoDesk #17 `3f09a6f3`, #15 `a083de73`, #13 `72465eb6`). TwinDesk #105 and DuoDesk
#4–#7 were open at the baseline count too and were not listed then; their
contents are not in the local clone.

## Port candidates

NONE. No new commit, tag or release note, and every PR is at its baseline head.
The plugin chain keeps its baseline disposition: one decision, port only if the
owner wants the plugin system.

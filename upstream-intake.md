# Upstream port intake (round 1/3 rescan-6, read-only)

No fetch, pull or push. Heads, tags and pull refs read with `git ls-remote` only.
Baseline: diff-5 at `352ca53f`, whose record was TwinDesk main `178adf41`,
DuoDesk main `50125ca0`, TwinDesk tags through `v3.3.4` (`d3843549`), DuoDesk
tags through `v2.5.0` (`00850e78`), 196 upstream and 14 duodesk `refs/pull`
entries, and the open-PR intake.

## Summary

| Upstream | Remote head (`refs/heads/main`) | New since diff-5 |
| --- | --- | --- |
| InukaAsith/TwinDesk | `178adf4190e2e6fcb4da6e4e6e8835c9efb0b17f` | 0 commits, 0 tags, 0 release notes |
| 0xCodez/DuoDesk | `50125ca0c4f73ab3253e739dd8a6ec9cf1a8444b` | 0 commits, 0 tags, 0 release notes |

New items total: 0.

## TwinDesk (InukaAsith)

None. `main` is still `178adf41`, the head of the last ported batch. Every remote
tag is already local; the newest is still `v3.3.4` (`d3843549`). No new tag, so no
new release note. The other remote branches were read too (`2.4-backup`, `deck`,
`ios-signer`, `main2`, the `main-backup-*` set, `v3.1.1`, and the rest); diff-5
recorded no baseline for them, so only `main` is claimed unchanged here.

## DuoDesk (0xCodez)

None. `main` is still `50125ca0`, the last recorded port. Every remote tag is
already local (`v2.5.0` at `00850e78`, plus `v2.5.0-beta.2` and `.3`). No new tag
or release note.

## Open PRs

Same set as the baseline intake: upstream 196 `refs/pull` entries (187 heads plus
their merges), duodesk 14. The counts are unchanged, so no PR was opened or closed
since diff-5. Every recorded head is identical to the baseline: TwinDesk #505
`619e40f7`, #503 `a1d655d0`, #500 `d3904ee5`, #468 `df9a5b42`; DuoDesk #17
`3f09a6f3`, #15 `a083de73`, #13 `72465eb6`. TwinDesk #105 and DuoDesk #4-#7
remain part of the baseline count.
Note: `ls-remote` shows merged and closed PR refs too; open/merged state is not
readable from refs alone, so "open" here means the recorded head is unchanged and
the PR is not merged into `main`.

Plugin chain, triple-checked (head SHA, ref still present, not merged into `main`;
each head exists locally, and `git merge-base --is-ancestor <head> 178adf41` is
false for all four):

| PR | Baseline head | Head now | Ancestor of `main` |
| --- | --- | --- | --- |
| [#497](https://github.com/InukaAsith/TwinDesk/pull/497) | `46863c3b` | `46863c3b` | no |
| [#493](https://github.com/InukaAsith/TwinDesk/pull/493) | `3c7b3350` | `3c7b3350` | no |
| [#498](https://github.com/InukaAsith/TwinDesk/pull/498) | `d5c5960b` | `d5c5960b` | no |
| [#504](https://github.com/InukaAsith/TwinDesk/pull/504) | `ef63bd5e` | `ef63bd5e` | no |

No movement in the chain.

## Port candidates

NONE (NO). No new commit, tag or release note on either upstream, and every PR is
at its baseline head. The plugin chain keeps its baseline disposition: one owner
decision, port only if the owner wants the plugin system.

# Upstream port intake (round 1/3 rescan-8, read-only)

No fetch, pull or push. Heads, tags and pull refs read with `git ls-remote` only.
Baseline: diff-7 at `8bc38b07`, whose record was TwinDesk main `178adf41`,
DuoDesk main `50125ca0`, TwinDesk tags through `v3.3.4` (`d3843549`), DuoDesk
tags through `v2.5.0` (`00850e78`), 196 upstream and 14 duodesk `refs/pull`
entries, and the open-PR intake.

## Summary

| Upstream | Remote head (`refs/heads/main`) | New since diff-7 |
| --- | --- | --- |
| InukaAsith/TwinDesk | `178adf4190e2e6fcb4da6e4e6e8835c9efb0b17f` | 0 commits, 0 tags, 0 release notes |
| 0xCodez/DuoDesk | `50125ca0c4f73ab3253e739dd8a6ec9cf1a8444b` | 0 commits, 0 tags, 0 release notes |

New items total: 0.

## TwinDesk (InukaAsith)

None. `main` is still `178adf41`, the head of the last ported batch
(`UPSTREAMS.md`, December 13 section, which records it as the compared upstream
head and an adopted commit). Every remote tag is already local; the newest is
still `v3.3.4` (`d3843549`). No new tag, so no new release note.

`git ls-remote --heads upstream` now lists 18 heads (17 besides `main`). diff-7
recorded no baseline for the non-`main` heads, so none is claimed changed; their
current SHAs are recorded here for the next round:

`2.4-backup` `70d8ff79`, `backup-main-2026-11-28` `1114cdfe`,
`deck` `7ea830c0`, `fdroid-3.0.0` `ebdd88e1`,
`fullkvm-page-portable-mesh-drive` `7337a43a`, `improve-batch` `f07a836a`,
`ios-signer` `ddec9b65`, `main-backup-2.1.0` `872e2ea3`,
`main-backup-2.3` `582031d6`, `main-backup-2.5` `69567595`,
`main-backup-2.5.0-beta.1` `7c57646f`, `main-backup-2.5b1` `c27f3b41`,
`main-backup-v2.2` `554dd318`, `main-backup-v3.0.0` `7ae97118`,
`main2` `21e7641f`, `professional-pages` `9d822f25`, `v3.1.1` `da4e182d`.

## DuoDesk (0xCodez)

None. `main` is still `50125ca0`, the last recorded port, and it is the only
branch head. Every remote tag is already local (`v2.5.0` at `00850e78`, plus
`v2.5.0-beta.2` and `.3`). No new tag or release note.

## Open PRs

Same set as the baseline intake: upstream 196 `refs/pull` entries (187 heads plus
9 merge refs), duodesk 14 (7 heads plus 7 merge refs). The counts are unchanged,
so no PR was opened or closed since diff-7. Every recorded head is identical to
the baseline: TwinDesk #505 `619e40f7`, #503 `a1d655d0`, #500 `d3904ee5`, #468
`df9a5b42`; DuoDesk #17 `3f09a6f3`, #15 `a083de73`, #13 `72465eb6`. TwinDesk #105
and DuoDesk #4-#7 remain part of the baseline count.
Note: `ls-remote` shows merged and closed PR refs too; open/merged state is not
readable from refs alone, so "open" here means the recorded head is unchanged and
the PR is not merged into `main`. The merge refs GitHub still computes are
TwinDesk #105, #468, #493, #497, #498, #500, #503, #504, #505 and DuoDesk
#4-#7, #13, #15, #17, the same open set as the baseline.

Plugin chain, triple-checked (head SHA, ref still present as both head and merge,
not merged into `main`; each head exists locally, and
`git merge-base --is-ancestor <head> 178adf41` exits 1 for all four):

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

# Receipt: upstream port intake (SubQ writer, round 1/3 rescan-12)

- worktree: `~/orca/tmp/t3-upstream-diff-12`
- branch: `t3-upstream-diff-12`, created from `local/release-168-integrated` (`eef91d92`)
- deliverable: `upstream-intake.md` (new) and this receipt. No other file.
- scope: read-only intake since diff-11 (`eef91d92`). No fetch, pull or push; no
  upstream remote was written; nothing was ported.

## What was read

`git ls-remote` only, against the existing `upstream`
(InukaAsith/TwinDesk) and `duodesk` (0xCodez/DuoDesk) remotes. Two remote
commands were run; the per-namespace rows are the same output filtered locally.

| Command / ref namespace | Result |
| --- | --- |
| `git ls-remote upstream` | exit 0, 239 refs (heads, tags, pull) |
| `refs/heads/main` | `178adf41` (unchanged) |
| `refs/heads/*` | 18 branch heads, `main` unchanged; all at their diff-11 SHAs |
| `refs/tags/*` | through `v3.3.4` (`d3843549`), no new tag |
| `refs/pull/*` | 196 entries (187 heads + 9 merge refs, same as baseline) |
| `git ls-remote duodesk` | exit 0, 21 refs; `refs/heads/main` `50125ca0` (unchanged, only head) |
| duodesk `refs/tags/*` | `v2.5.0` (`00850e78`) and the two betas, no new tag |
| duodesk `refs/pull/*` | 14 entries (7 heads + 7 merge refs, same as baseline) |

Every remote tag name is already local. One local-only note carried over: the
local lightweight `v2.5.0` tag points at `aab08b43`, while the remote tag is
`00850e78`; the remote value is unchanged from the baseline, so this is not
upstream movement.

Plugin chain (#497/#493/#498/#504): each recorded head is identical
(`46863c3b`, `3c7b3350`, `d5c5960b`, `ef63bd5e`) and the refs are still present
as both head and merge. No movement. The diff-9 ancestor result (none merged
into `178adf41`) still holds since no SHA changed; it was not re-run because this
round is `git ls-remote` only.

## Outcome

New items: 0 (0 commits, 0 tags, 0 release notes, no PR change). Port candidate:
NO. Nothing to port, and the plugin chain still waits on the owner's decision
about the plugin system.

## Unresolved

None. Upstream `main` has not moved since the diff-5 record (diff-5 through
diff-12 each report 0 new items).

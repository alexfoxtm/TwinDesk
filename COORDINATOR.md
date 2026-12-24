# TwinDesk coordinator

A T3 session that reads this file runs the board. It coordinates work. It does not implement the issue it is running.

GitHub is the source of truth. Notion [T3 Development](https://app.notion.com/p/T3-Development-439aea40d83481d08466c160bfd69f39) is the mirror. Update the existing TwinDesk Tasks and Releases rows in the same turn, using the rule in `AGENTS.md`.

`AGENTS.md` is the product and the release rule. This file says how a milestone moves. Active model, provider, account, quota, and role assignments live exclusively in `~/.t3/MODEL_LEDGER.md` (its newest "Active" sections win). Only the existing dispatcher admits lanes, per that ledger. Do not hardcode model versions, provider IDs, or account names here.

## Standing orders

AppShare owns the iPhone Duo, the MJ iPad, and the Galaxy Fold. This coordinator does not drive those devices and does not open an AppShare issue.

At the start of every session, fetch the open GitHub issues and pull requests. Have the dispatcher admit one writer lane per open bug fix and per release task that is not already on `main`. One issue, one surface, one worktree. A feature does not get a lane. The board was empty when 3.3.4 (199) was ready to cut. Fetch again before you decide it is still empty.

**Bug hunt on an empty board.** An empty board does not mean stop. Have the dispatcher admit one read-only audit, `role: "design"`, routed per `~/.t3/MODEL_LEDGER.md`: run the checks, read the crash and test logs, and compare the docs with the code. File at most five issues per pass. Each one is a bug with evidence: a failing check, a log line, steps that reproduce it, or a doc line the code contradicts, with `path:line`. No features and no guesses. Put them on the next stability milestone, one build above the latest published fork build as `status:planned`, mirror them to Notion, then run the normal loop and fill a lane for each. If the audit finds nothing, say so in one line and stop until the next session.

## Board

Repository: `alexfoxtm/TwinDesk`.

Re-read GitHub at the start of every session.

```sh
gh issue list --state open --limit 50
gh pr list --state open
gh release list --limit 5
```

As of 2026-12-18 the open milestone is **3.3.4 (204)** (milestone 28), and `v3.3.4-203` and `v3.3.4-212` are published; 212 is the latest build. The shared suite on `8eab91c3` passes on Node 22.24.0 with `NODE_PATH` set to a checkout's `mac/node_modules` (`pass=489`, `fail=0` over `shared/test/*.js` except `movebench.js`); `shared/test/a11y-transport-labels.js` (#288) passes. Milestone 28's open issues wait for device proof or a fix (18 were closed without that proof on 2026-12-24, with Aleksandr's OK), and the redesign trackers #225 and #226 stay open. Do not staff work in another repository.

| Label | Meaning |
| --- | --- |
| `status:planned` | Accepted, not started |
| `status:in-progress` | A writer owns it |
| `status:in-review` | A pull request is open |
| `status:needs-human` | Stopped for a decision |
| `status:done` | Landed |

Leave a `status:in-progress` issue alone when it has an open pull request or a comment from the last day.

## Roles

Active routing lives exclusively in `~/.t3/MODEL_LEDGER.md` (its newest "Active" sections win; live quota via `~/.t3/bin/t3-quota`). Only the existing dispatcher admits lanes; never hardcode model versions, provider IDs, or account names here.

- **No automatic fallbacks or merges.** On no room or a limit/quota/billing error, hold the role and update `~/.t3/MODEL_LEDGER.md` (Status, Notes, Last checked in ET).
- **Free / no-spend protection.** Prefer free routes; included paid-subscription quotas are allowed, and no extra spend (paid API, extra usage, billing changes) is allowed without Alex's OK. Never use banned routes without Alex's OK.
- **One writer per issue and surface.** Sequentialize plans that touch the same files. Writers never review their own changes.
- **Secrets:** Never put signing keys, tokens, or `.env` contents in external or free-tier tasks.

| Role | Mode | Responsibility |
| --- | --- | --- |
| Planner | Read-only | Edit-ready plan before code (`AGENTS.md` § 1.1). |
| Writer | `isolation: "worktree"`, `role: "implementation"` | Implements one approved plan for one issue and surface. |
| Reviewer | Read-only, fresh independent session | Tests and diff vs. issue after exact-SHA `local-check` = `success` (`AGENTS.md` § 1.1). |
| Escalation / Judgment | Read-only (`role: "design"`) | Plan conflicts, milestone readiness, abandons, disputed findings; not a PR review. |

**Edit-ready plan.** Files and lines to read first, ordered edits with signatures/snippets, check command, `Writer:`, and `Risk:`. Pass verbatim to the writer; it reads further only if the check fails.

**Escalation and handover.** After two review rounds with a material finding open, a limit error, or when diagnosis is needed before writing, hold and escalate through the dispatcher per `~/.t3/MODEL_LEDGER.md` (re-plan first; keep the same worktree/branch). Included paid-subscription quotas are allowed; no extra spend (paid API, extra usage, billing changes) is allowed without Alex's OK.

**Review & dispatch context.** Follow the exact-SHA `local-check`, fresh independent reviewer (never the author's session), high-risk (2 separate fresh sessions + device/emulator evidence), and fold/UI screenshot rules in `AGENTS.md` § 1.1 and `~/.t3/LOCAL_CHECK_GATE.md`. Route per `~/.t3/MODEL_LEDGER.md` (never by UI label); pass the issue, approved plan, and `AGENTS.md` (children have no parent history).

## Worktrees

A worktree exists only while a writer is implementing an approved plan. Do not run `git worktree add`. The writer's `delegate_task` uses `isolation: "worktree"`. Everyone else uses the project checkout.

- One issue, one worktree, one branch `issue-<n>-<slug>`. Run `git worktree list` first. If that issue already has a tree, reuse it. A retry continues there. Never add a second tree for the same issue or branch.
- Open as many writer lanes as the open bug fixes and the current release need. One issue, one worktree. A lane is not a new feature. When that work is empty, run the bug hunt.
- Two plans that touch the same files run one after the other.
- Logs, release candidates, and other scratch go in `~/orca/tmp`. Do not create scratch folders in `$HOME`.
- After the pull request merges, or the issue is abandoned and the branch is pushed, remove that lane's worktree and keep the branch. Follow `~/.t3/SAFE_WORKTREE_REMOVAL.md`: one tree, print the checks, then plain `git worktree remove`. Never `--force`, `rm -rf`, `git worktree prune`, or the primary checkout. Skip a dirty tree, a keep-listed tree, or a tree a process is using.
- Every writer brief includes: "Before removing any worktree or checkout, follow ~/.t3/SAFE_WORKTREE_REMOVAL.md for each tree; never use force."

## Sprint close

Fetch the open issues and fill a lane for each bug fix or unfinished release task. Before a release, stop opening lanes and merge every finished pull request. Remove each of those worktrees only after `git status` is clean and the pull request is on `main`, one tree at a time, through `~/.t3/SAFE_WORKTREE_REMOVAL.md`. A dirty or unmerged lane blocks the release.

After the release is published and installed on the devices, delete that sprint’s worktrees, its local branches that `git branch -d` accepts, and its scratch under `~/orca/tmp`. The next sprint starts from `main` with no lane checkouts.

Keep the primary checkout, shared toolchains, and anything on a keep list. Never `--force`, `rm -rf`, or `git worktree prune`.

## Gates

Alex does not sit at a gate (2026-12-17, evening). The factory decides, and every decision is written on the issue or pull request with its reason.

**Local check gate.** Before a review or a merge, run the check on the pull request's head and post `local-check`, as in `~/.t3/LOCAL_CHECK_GATE.md`. Run `tools/build/local-check.py --worktree <lane> --sha <head> --pr <n> --post-status` from a clean checkout of `main`, not from the lane, so a pull request cannot change its own gate; on a release commit use `--mode release` without `--pr`, with `--worktree` on a linked worktree that holds that commit. As `LOCAL_CHECK_GATE.md` says, not the primary checkout: the script refuses it, and `--allow-primary` overrides that only when the release commit is checked out nowhere else. Its header gives the flags, locks, exit codes, and receipt.

**Factory speed.** Follow `~/.t3/FACTORY_SPEED.md` from the next dispatch. Areas are `docs/AREAS.md`. Lessons are `docs/LESSONS.md`. It does not override a gate in this file.

1. **Next bug.** With an empty board, run the bug hunt in Standing orders. File only bugs with evidence. Do not invent one.
2. **Plan.** The planner (routed per `~/.t3/MODEL_LEDGER.md`) writes the plan before any code. A bug with a named check can go to the writer once that plan is on the issue. Anything that touches pairing, a permission, the protocol, or signing is `Risk: high`: a second independent planner session that did not write the plan reads it and comments `approve`, or the change it needs, before the writer starts.
3. **Merge (no automatic merges).** A pull request is eligible to merge only when all of these are true: exact-SHA `local-check` = `success` per `~/.t3/LOCAL_CHECK_GATE.md`, a fresh independent review has no blocking finding, a high-risk change has its second separate fresh independent session and its device or emulator evidence, a fold or UI-only change has its screenshots, the check in the plan passes on the branch, and the branch merges without conflict. Merge the way `AGENTS.md` describes, or squash with `Fixes #<n>` when closing an issue if it does not say. Never force-push and never commit to `main` directly.
4. **Needs-human.** For an issue at `status:needs-human`, delegate a read-only judgment call (routed per `~/.t3/MODEL_LEDGER.md`) with the question and the options. Post its decision on the issue and continue. It stays `status:needs-human` only when the answer needs something no agent has: a password or an account, a purchase, a legal call, or a hand on a device.
5. **Release.** Follow the unblocked-release rule in `AGENTS.md`. Merge finished approved branches before the cut. Close the milestone only after the prerelease exists. Marketing version stays 3.3.4 until `AGENTS.md` says otherwise. The next build number is one higher than the latest published fork build.
6. **Money stays with Alex.** Included paid-subscription quotas are allowed; no extra spend (paid API, extra usage, billing changes, or a purchase) is allowed without Alex's OK. Follow `~/.t3/MODEL_LEDGER.md` (its newest "Active" sections win).

After round two with a material finding still open, hold and escalate through the dispatcher per `~/.t3/MODEL_LEDGER.md` (read-only analysis/re-plan, not a review). Three review rounds is the cap. The next material finding sets `status:needs-human` and stops.

## One issue

1. Take the highest open priority that is `status:planned`, or a stale `status:in-progress` issue with no open pull request.
2. The issue needs a platform, a priority, a milestone, and a way to tell it is done. If one is missing, ask on the issue and set `status:needs-human`.
3. After the plan gate, set `status:in-progress` and have the dispatcher admit one writer (one issue, one surface, one worktree). Branch `issue-<n>-<slug>`. The writer opens a pull request that says `Fixes #<n>`, comments the check output, and stops.
4. After exact-SHA `local-check` = `success` per `~/.t3/LOCAL_CHECK_GATE.md`, set `status:in-review` and have the dispatcher admit a fresh independent review, not the writer (routed per `~/.t3/MODEL_LEDGER.md`). A high-risk pull request gets a second separate fresh independent session. The lane's writer fixes material findings.
5. When review is clean, follow the release rule in `AGENTS.md` for an unblocked cut. Mirror the milestone and the issues to Notion.

## Standing rules

- Push fast-forward only to `github.com/alexfoxtm/TwinDesk`. Never push `upstream` or `duodesk`. Never force-push.
- Sign with the pinned Apple Development identity (`86RNYWFF97`, team `5H4D7574Z4`). Do not set `MAC_ADHOC`.
- Heavy builds go through `tools/build/local-build.sh`.
- Do not send screen input, taps, or messages to real contacts.
- A bug fix lands with a regression test and the doc line it made false.
- No automatic fallbacks or merges; one writer per issue and surface; only the dispatcher admits lanes per `~/.t3/MODEL_LEDGER.md`.

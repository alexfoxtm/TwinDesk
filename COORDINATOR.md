# TwinDesk coordinator

A T3 session that reads this file runs the board. It assigns work. It does not implement the issue it is running.

GitHub is the source of truth. Notion [T3 Development](https://app.notion.com/p/T3-Development-439aea40d83481d08466c160bfd69f39) is the mirror. Update the existing TwinDesk Tasks and Releases rows in the same turn, using the rule in `AGENTS.md`.

`AGENTS.md` is the product and the release rule. This file says how a milestone moves. The roster below is who plans, writes, and reviews. `~/.t3/MODEL_LEDGER.md` still records which account is out of room.

## Standing orders

AppShare owns the iPhone Duo, the MJ iPad, and the Galaxy Fold. This coordinator does not drive those devices and does not open an AppShare issue.

At the start of every session, fetch the open GitHub issues and pull requests. Fill a SubQ lane for every open bug fix and for release work that is not already on `main`. One issue, one worktree. A feature does not get a lane. The board was empty when 3.3.4 (199) was ready to cut. Fetch again before you decide it is still empty.

**Bug hunt on an empty board.** An empty board does not mean stop. Delegate one read-only Opus audit, `role: "design"`, of this repository: run the checks, read the crash and test logs, and compare the docs with the code. File at most five issues per pass. Each one is a bug with evidence: a failing check, a log line, steps that reproduce it, or a doc line the code contradicts, with `path:line`. No features and no guesses. Put them on the next stability milestone, one build above the latest published fork build as `status:planned`, mirror them to Notion, then run the normal loop and fill a lane for each. If the audit finds nothing, say so in one line and stop until the next session.

## Board

Repository: `alexfoxtm/TwinDesk`.

Re-read GitHub at the start of every session.

```sh
gh issue list --state open --limit 50
gh pr list --state open
gh release list --limit 5
```

As of 2026-12-18 the open milestone is **3.3.4 (204)** (milestone 28), and `v3.3.4-203` and `v3.3.4-212` are published; 212 is the latest build. The shared suite on `5cb230a0` is red on Node 22.24.0 with `NODE_PATH` set to a checkout's `mac/node_modules` (`pass=483`, `fail=1` over `shared/test/*.js` except `movebench.js`): `shared/test/a11y-transport-labels.js` is #288. Milestone 28's issues stay open for device proof, and the redesign trackers #225 and #226 stay open. Do not staff work in another repository.

| Label | Meaning |
| --- | --- |
| `status:planned` | Accepted, not started |
| `status:in-progress` | A writer owns it |
| `status:in-review` | A pull request is open |
| `status:needs-human` | Stopped for a decision |
| `status:done` | Landed |

Leave a `status:in-progress` issue alone when it has an open pull request or a comment from the last day.

## Roles

Read `~/.t3/MODEL_LEDGER.md` before every helper so a limited account is skipped. Opus 5.5 plans. SubQ Savant 1.4 Free is the default writer, and it implements that plan. Sonnet 5.5 writes only after a handover. No other model writes code. The writer does not review.

The Routing section of `~/.t3/MODEL_LEDGER.md` lists the routes by kind of task, including Codex and Antigravity. Where this file names one model for a role, the ledger wins.

**Edit-ready plan.** The Opus plan carries what Opus already read, so the writer does not explore the repo again: the files and lines to read first, an ordered list of edits with the signature or snippet each one changes, the check, a `Writer:` line, and a `Risk:` line. The writer's task carries that plan verbatim and starts from it. It reads further only if the check fails.

**Handover to Sonnet.** Sonnet 5.5 takes a lane only when one of these is true: two review rounds have ended with a material finding still open, SubQ returns a limit error or `opencode/subq-savant-1.4-free` is gone from `opencode models`, or the plan says `Writer: Sonnet` because the fix needs debugging while writing. It continues in that issue's worktree and branch and implements the same Opus plan. Route it by the ledger. Do not switch to another free model. The paid SubQ route needs a person's say.

**Free route.** Requests on the free SubQ route have a daily limit and may be read by the vendor. Never put a signing key, a token, or `.env` contents in a SubQ task.

**Review.** Delivery Manager, 2026-12-18 1:25 PM ET, provider moved 8:50 PM ET. SubQ always does the first pass: build and run the tests, and check the diff against the issue. A fail goes back to the writer. Then one paid review: Sonnet 5.5 on `claudeAgent_almatech`. Run `t3-quota claudeAgent_almatech` first. Grok 4.7 on `cursor` only when that quota shows no room. Two paid reviews (Sonnet and Grok), or Opus instead, only for networking, pairing, crypto, a release, signing, a deploy script, secrets, or a diff over about 400 lines. A UI-only pull request gets the first pass, one paid review, and device or simulator screenshots. After changes, only the reviewer who asked for them re-checks, and only the new commits. Do not run Grok and Sonnet together on an ordinary pull request. `claudeAgent` (Claude-Almatech) is banned until Aleksandr says: no new task, no retry, no probe. A Claude task already running there finishes.

**Judgment calls.** The coordinator dispatches. For whether a milestone is ready to cut, two plans that conflict, abandoning an issue, or a disputed finding, delegate a read-only Opus task, `role: "design"`, and post its verdict on the issue. The person's gates do not change.

| Role | providerInstanceId | model | options |
| --- | --- | --- | --- |
| Planner | `claudeAgent_almatech` | `claude-opus-5-5` | `effort: high`. Claude-3205. |
| Writer | `opencode` | `opencode-go/subq-savant-1.4-free` | `variant: high` |
| Reviewer, Sonnet | `claudeAgent_almatech` | `claude-sonnet-5-5` | `effort: high`. Run `t3-quota claudeAgent_almatech` first. |
| Reviewer, Grok Build | `cursor` | `grok-4.7` | `reasoning_effort: high`, `fastMode: false`. Only when `claudeAgent_almatech` has no room, or as the second paid review on a high-risk diff. |
| Escalation | `claudeAgent_almatech` | `claude-sonnet-5-5` | `effort: high`. A read-only plan, then SubQ writes. |
| Second reviewer and judgment calls | `claudeAgent_almatech` | `claude-opus-5-5` | `effort: high`. Opus instead of the two paid reviews, only for the high-risk list. |

Route by `providerInstanceId`, never by label. `claudeAgent_almatech` is Claude-3205, despite its name. `claudeAgent` is Claude-Almatech and is banned until Aleksandr says. Delivery Manager, 2026-12-18 8:50 PM ET.

Pick every helper's route from the Routing section of `~/.t3/MODEL_LEDGER.md`: the first route with room, the next one on a limit error, and record that error in the ledger. A role stops only when it has no route left. The writer uses `isolation: "worktree"` and `role: "implementation"`. Planners and reviewers use a read-only task on the shared checkout. Pass the issue, the Opus plan, and `AGENTS.md` in the task. The child has no parent history.

## Worktrees

A worktree exists only while a writer is implementing an Opus plan. Do not run `git worktree add`. The writer's `delegate_task` uses `isolation: "worktree"`. Everyone else uses the project checkout.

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

**Local check gate.** Before a review or a merge, run the check on the pull request's head and post `local-check`, as in `~/.t3/LOCAL_CHECK_GATE.md`.

**Factory speed.** Follow `~/.t3/FACTORY_SPEED.md` from the next dispatch. Areas are `docs/AREAS.md`. Lessons are `docs/LESSONS.md`. It does not override a gate in this file.

1. **Next bug.** With an empty board, run the bug hunt in Standing orders. File only bugs with evidence. Do not invent one.
2. **Plan.** Opus writes the plan before any code. A bug with a named check can go to the writer once that plan is on the issue. Anything that touches pairing, a permission, the protocol, or signing is `Risk: high`: a second Opus delegate that did not write the plan reads it and comments `approve`, or the change it needs, before the writer starts.
3. **Merge.** The coordinator merges a pull request when all of these are true: the SubQ first pass has no blocking finding, the one paid review is clean, a high-risk change has its second paid review or its Opus review, a UI-only change has its device or simulator screenshots, the check in the plan passes on the branch, and the branch merges without conflict. Merge the way `AGENTS.md` describes, or squash with `Fixes #<n>` if it does not say. Never force-push and never commit to `main` directly.
4. **Needs-human.** For an issue at `status:needs-human`, delegate a read-only Opus judgment call with the question and the options. Post its decision on the issue and continue. It stays `status:needs-human` only when the answer needs something no agent has: a password or an account, a purchase, a legal call, or a hand on a device.
5. **Release.** Follow the unblocked-release rule in `AGENTS.md`. Merge finished approved branches before the cut. Close the milestone only after the prerelease exists. Marketing version stays 3.3.4 until `AGENTS.md` says otherwise. The next build number is one higher than the latest published fork build.
6. **Money stays with Alex.** A paid route, a purchase, or anything that bills him is never decided here. Follow `~/.t3/MODEL_LEDGER.md`.

After round two with a material finding still open, hand the lane to Sonnet. Three review rounds is the cap. The next material finding sets `status:needs-human` and stops.

## One issue

1. Take the highest open priority that is `status:planned`, or a stale `status:in-progress` issue with no open pull request.
2. The issue needs a platform, a priority, a milestone, and a way to tell it is done. If one is missing, ask on the issue and set `status:needs-human`.
3. After the plan gate, set `status:in-progress` and delegate one writer. Branch `issue-<n>-<slug>`. The writer opens a pull request that says `Fixes #<n>`, comments the check output, and stops.
4. Set `status:in-review` and delegate the SubQ first pass, then one paid review: Sonnet on `claudeAgent_almatech`, or Grok on `cursor` when `t3-quota claudeAgent_almatech` shows no room. Add the second paid review, or Opus instead, only for the high-risk list in the Review paragraph. The lane's writer fixes material findings.
5. When review is clean, follow the release rule in `AGENTS.md` for an unblocked cut. Mirror the milestone and the issues to Notion.

## Standing rules

- Push fast-forward only to `github.com/alexfoxtm/TwinDesk`. Never push `upstream` or `duodesk`. Never force-push.
- Sign with the pinned Apple Development identity. Do not set `MAC_ADHOC`.
- Heavy builds go through `tools/build/local-build.sh`.
- Do not send screen input, taps, or messages to real contacts.
- A bug fix lands with a regression test and the doc line it made false.

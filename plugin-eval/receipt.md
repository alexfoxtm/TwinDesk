# Receipt

Task: TwinDesk SubQ writer evaluation, round 1/3. Read-only against upstream. No porting, no merge, no
push.

Deliverables are in `plugin-eval/` because the fork base `af6eaabd` already tracks a root
`receipt.md` (the round-3 integration receipt). That file was restored unchanged; nothing tracked was
modified.

## Setup

| Step | Command | Result |
|---|---|---|
| Worktree | `git worktree add -b t3-plugin-eval ~/orca/tmp/t3-plugin-eval af6eaabd` | HEAD `af6eaabd` (exit 0) |
| Fetch heads | `git fetch upstream pull/497/head:refs/tmp/eval-pr497 pull/493/head:refs/tmp/eval-pr493 pull/498/head:refs/tmp/eval-pr498 pull/504/head:refs/tmp/eval-pr504` | 4 new refs (exit 0) |

Remotes: `upstream` = InukaAsith/TwinDesk (fetch only, push DISABLED), `origin`/`alexfoxtm` =
alexfoxtm/TwinDesk, `duodesk` = 0xCodez/DuoDesk.

## Refs

| PR | Head | Subject | Merge-base with `af6eaabd` |
|---|---|---|---|
| #497 | `46863c3b` | Plugins, step 1: screenshots for the PR | `5d84c307` |
| #493 | `3c7b3350` | Plugins, step 2: keep step 1's screenshots | `5d84c307` |
| #498 | `d5c5960b` | Plugins, step 3: keyboard shortcuts … | `5d84c307` |
| #504 | `ef63bd5e` | Example: the Agent makes a plugin (Shared notepad) … | `5d84c307` |

All heads descend from upstream `178adf41`. Ancestry check: `pr497` is an ancestor of `pr493`,
`pr498` and `pr504`; no other ancestry pairs.

Authors of the heads: Ricardo Ortega Magaña `<icariantk@gmail.com>`.

## Measurements

| Diff | Result |
|---|---|
| `178adf41..pr497` | 145 files, +23,561 / −169 (82 added, 63 modified) |
| `pr497..pr498` | 26 files, +726 / −20 |
| `pr497..pr504` | 61 files, +3,458 / −77 |
| `178adf41..pr504` | 162 files, +26,948 / −175 |
| Union of #497/#498/#504 file names | 164 files |
| `3c7b3350` own commit | 4 screenshot files, 0 line changes |

`#497` by category: translations 9,004; core plugin code 5,011; tests 3,091; bundled plugins 2,374;
docs 1,924; native helpers 837; other shared integration 848; desktop app wiring 252; other 220.

## Evidence read

- `UPSTREAMS.md` rules (coordinator worktree), `docs/architecture.md`, `AGENTS.md`.
- `docs/plugins.md`, `shared/plugin-model.js` (`CAPS`, `SYSTEMS`, `fit`), `shared/plugin-host.js`
  (scan, `_run`, `require(file)`, `homeAppFiles`, grants), `shared/plugin-gate.js`,
  `shared/perm-asks.js`.
- `#504` commit `9180c863` (sandboxed HTML frame, CSP, `tdplugin://`).

## Not done

No merge, no cherry-pick, no push, no branch update of the fork. The only local changes are the new
`t3-plugin-eval` worktree branch at `af6eaabd`, the throwaway `refs/tmp/eval-pr*` refs, and the two
files in `plugin-eval/`.

## Deliverable

- `plugin-eval/EVALUATION.md`
- `plugin-eval/receipt.md` (this file)

Verdict: SPLIT. Top risk: unsandboxed in-process third-party plugin code.

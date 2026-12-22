# AGENTS.md

`COORDINATOR.md` runs GitHub issues, milestones, and releases. The coordinator coordinates work and does not implement the issue it is running. The existing dispatcher admits lanes per `~/.t3/MODEL_LEDGER.md`, with one writer per issue and surface.

GitHub is the source of truth. Mirror the same change into the existing Notion [T3 Development](https://app.notion.com/p/T3-Development-439aea40d83481d08466c160bfd69f39) workspace: [Tasks](https://app.notion.com/p/439aea40d8348186bab8dbee0847c04f) (`439aea40-d834-81af-a47c-000b6e05a5c9`) and [Releases](https://app.notion.com/p/439aea40d834810ca8b8d7cd7c9f53c8) (`439aea40-d834-8137-bfb1-000b311f539a`). Match a TwinDesk task by `App = TwinDesk` and `Issue #` together. AppShare and WayPair reuse issue numbers, so a number alone is the wrong row. Update the existing row. Create one only when that pair is missing. Map `status:planned` to Planned, `status:in-progress` to In progress, `status:in-review` to In review, and `status:done` or a closed issue to Done. A `status:needs-human` issue keeps the Status of the stage it stopped in. Set Type, Priority, and Platform from the GitHub labels. Relate the task to the Release whose Name is the milestone title. On that Release, refresh Open issues, Closed issues, Progress, Goal, and the milestone URL. A published GitHub Release sets Status to Released and fills Tag and Release URL. Do this in the same turn as the GitHub change.

Master instructions for every coding agent in this repository. Claude Code reads `AGENTS.md` when no `CLAUDE.md` exists. A `CLAUDE.md` that does not import `@AGENTS.md` stops that load, so `CLAUDE.md` is one line: `@AGENTS.md`. Codex, Cursor, and Grok read this file.

Keep must-follow rules in the first 32 KiB. Builders open anything past that budget by name.

Two sections. **Section 1 is how we build** — reuse its mechanics; replace the owner's choices. **Section 2 is this fork.** When they conflict, Section 1 wins on mechanics and Section 2 wins on product. What neither says follows the skills' defaults. Where those are silent too, decide and say so in the summary. When a library or vendored skill conflicts with this file, this file wins.

The longer material lives in `docs/`. **Find the moment you are in before every new task, including after a compaction, and open what that row names before you act.** Several rows can hold at once; open every match. The rule column is the part that is easy to miss. What has no moment is indexed under Related Documents in `docs/architecture.md`.

Precedence: current session owner instruction > this file > user-level instructions > skill defaults.

---

# 1. How we build

## 1.1 Model routing and review

Active model, provider, account, quota, and role assignments live in `~/.t3/MODEL_LEDGER.md` (its newest "Active" sections win) — never hardcode them here or in `COORDINATOR.md`.

- **Dispatch:** Only the existing dispatcher admits lanes per `~/.t3/MODEL_LEDGER.md` and `~/.t3/bin/t3-quota`. One writer per issue and surface. Prefer free routes; included paid-subscription quotas are allowed, and no extra spend (paid API, extra usage, billing changes) is allowed without Alex's OK.
- **No automatic fallbacks or merges.** On no room or any limit, quota, or billing error, hold that role and update the ledger rather than switching routes. Merge only after all required gates pass.
- **Plan and review (exact SHA):** Plan before code (`Risk: high` plans—pairing, permissions, protocol, signing—get a second independent planner approval). Wait for exact-SHA `local-check` = `success` (`~/.t3/LOCAL_CHECK_GATE.md`). Review uses a fresh independent reviewer, never the author's session; it is read-only, runs the tests, and checks the diff against the issue (re-checks only new commits). Normal-risk: 1 session. High-risk (networking, pairing, crypto, release, signing, deploy script, secrets, or diff > ~400 lines): 2 separate fresh sessions plus device or emulator evidence. Fold or UI-only: screenshots.

Installed packs this file routes to: `agent-instructions`, `shipping-artifacts`, `document-app`, `derive-tests`, `ui-design`, `test-harness`, `code-review`, `independent-review`, `release-gate`, `delegation`. They update themselves. Nothing pins a version. Another agent may not have loaded them; open the skill by name when a row says to.

## 1.2 Delivery and signing

- **Push and fast-forward merge only to the fork, `github.com/alexfoxtm/TwinDesk`.** Check `git remote -v` first and push to the remote with that URL: in the owner's checkout both `alexfoxtm` and `origin` point there, and in a fresh clone it is `origin`. Never push to `upstream` (`InukaAsith/TwinDesk`) or `duodesk` (`0xCodez/DuoDesk`). Never force-push.
- **Keep every fork feature.** Losing one counts as High. The owner retired Windows and Linux host features on 2026-12-11. See the standing exclusion in `UPSTREAMS.md`.
- **Apple signing** uses the `Apple Development` certificate `86RNYWFF97`, team `5H4D7574Z4`. Ad-hoc signing is refused. `mac/build-app.sh` signs ad-hoc only when `MAC_ADHOC=1` is set and `MAC_IDENTITY` is not; `MAC_ADHOC=1` skips the pinned certificate even when it is configured. Do not set it.
- **Bump `ios/ForkBuild.xcconfig` once, when staging a distributed build, and not otherwise.** It is `CURRENT_PROJECT_VERSION`. macOS and iOS use it as `CFBundleVersion`. Android adds 100000 for `versionCode`.
- **On the owner's build Mac, heavy local candidate builds share one compile slot.** Use `tools/build/local-build.sh <platform> <full-commit>`. It first takes the Apple or Gradle lock shared with AppShare and WayPair (`~/orca/tmp/appshare-xcode.lock`, `appshare-gradle.lock`), then waits a bounded time for `~/orca/tmp/twindesk-compile-slot`, and releases its own locks after exit. Inspect before clearing a stale-looking lock; do not nest this wrapper inside an adapter that already holds the slot or one of those two locks.
- **Screen state never blocks a device install.** Never send screen input or taps. Never message real contacts.
- **Ask before a public delete or spend.** An unblocked fork release, its build, and its install do not wait. Aleksandr, 2026-12-17. The release bullet states what blocks one. Push stays fast-forward only.
- **Every release, from fork build 189 on, ships notes, a closed board, and updated docs.** Aleksandr, 2026-12-17 9:05 AM ET. The GitHub prerelease notes name the features and fixes with issue numbers, the known issues, and the install notes. Landed issues are already closed with `status:done`. Close the milestone only after that prerelease exists. Move leftovers to the next milestone. Update `docs/RELEASES.md` and `CHANGELOG.md` in the same cut. The coordinator mirrors that release to Notion T3 Development in the same turn, using the rule at the top of this file. That release rule does not change lane admission limits in `~/.t3/MODEL_LEDGER.md`.
- **TwinDesk is bug fixes and stability releases only.** Aleksandr, 2026-12-17, after 9:05 AM ET. No new feature development. Do not drive AppShare from this repo. 3.3.4 (190) shipped with the fix for [#53](https://github.com/alexfoxtm/TwinDesk/issues/53), the interrupted iPhone file that started over at byte 0. Take the next bug from the current milestone that `docs/RELEASES.md` names. Do not open other product work.
- **An unblocked release is cut, built, and installed without waiting.** Aleksandr, 2026-12-17. An unblocked release begins once the required independent review has accepted, exact-SHA `local-check` is green, approved fixes have landed, and the product suite is green. Tag `v<version>-<build>`, publish the prerelease, build, install, and read the installed build back. Then notify the GitHub to Notion release sync. Marketing version stays 3.3.4 until updated here. Sign the Mac without ad-hoc. Install the Galaxy on its Wi-Fi debug link. Do not send screen input or type a passcode. Leave iPhone and iPad uninstalled when the installer wants an unlock. (For historical context, 3.3.4 (190) shipped with [#53](https://github.com/alexfoxtm/TwinDesk/issues/53).)
- **Merge every finished, approved branch before a release.** ALWAYS merge ALL finished and approved branches into the target release branch BEFORE cutting a release, building, or installing on devices. Never cut or install a release build while finished, approved fixes still sit unmerged on side branches. Aleksandr, 2026-12-17.
- **Every new worker brief carries the 4-stage delivery gate.** Aleksandr, 2026-12-17. (1) Plan and trade-offs, no edits yet: small dependency-ordered steps with explicit acceptance criteria; flag ambiguities, permissions/compliance impacts and trade-offs (perf, cost, security, maintainability) before touching files. (2) Isolated worktree: strictly scoped changes, no unrelated refactors or over-engineering; map affected modules and dependencies before editing. (3) Verify, adversarial gate: add or update unit, integration and edge/boundary/invalid-input tests; run the relevant suites and report exact commands and output; never claim green without output. (4) Self-review and PR artifact: audit the diff for security (auth, secrets, headers, injection), regressions and doc/ADR drift; output a summary of changes, risk/rollback notes, and unresolved questions or blockers. The existing rules stay: plan-before-write and active role routing per `~/.t3/MODEL_LEDGER.md`, independent review per § 1.1, exact-SHA `local-check` per `~/.t3/LOCAL_CHECK_GATE.md`, merge-before-release, and no automatic fallbacks or merges.

## 1.3 Stack

Electron for macOS (`mac/`) and its native helpers, Android (`android/`, `android-tv/`), iOS (`ios/`), TwinDesk Web (`web/`), shared protocol and UI (`shared/`), and the embedded Tailscale engine (`network/`, Go). Depth: `docs/architecture.md`.

This is one person's devices, paired to each other. There is no workspace table, no tenant role, and no billing feature flag. Deterministic code — pairing, the token check, the URL-scheme guard, the OS permission, the feature switch — decides anything that crosses a device boundary. A screen may propose. Secrets stay out of the repository, a URL, a log line, and a client bundle.

## 1.4 Working rules

- Read this file before the first plan.
- **Apply skill defaults without asking.** Ask when a required route or CLI named in `~/.t3/MODEL_LEDGER.md` or a default is missing or out of usage. Questions about what the product should do stay with the owner.
- **No play-by-play.** Plan, build, summarize once.
- **Commit messages go through a heredoc (`git commit -F -`), never `git commit -m`.** A backtick inside `-m` is command substitution, and the text vanishes silently.
- **Tests and docs are part of the change.** A bug fix lands with a regression test that fails before the fix. Every change updates the doc lines it made false, including the matching row in `docs/tests.md`.
- **A fix that carries an exclusion says, in its comment, why the excluded case does not need it.**
- **A comment stating an invariant about a value protects only its file.** List every route that can receive the value and check each.
- **When a flag's meaning widens, rename it to what it does.**
- **When this file is silent, apply skill defaults, then decide and report.**
- **A doc that disagrees with code you did not change:** say so in the summary. The owner decides which side moves.
- **Read the exit code from the log, never the notification.** An inherited report is a claim, not evidence.
- **If a delegation brief would be nearly as long as the diff, write the diff.** Apply the `delegation` skill. Keep product decisions, review-finding acceptance, pushes, signing, and secrets in this session.
- **Skills teach method; this repository owns its docs and checks**, reachable from this file.

Receipts for these rules live in the `agent-instructions` skill (`references/working-rules.md`).

## 1.5 What opens when

At the start of every new task, find the moment you are in — several can hold at once — and open what its row names **before** you act, even a file you read earlier in the session.

| When you are… | The rule that applies | Open |
|---|---|---|
| starting a session | Read this file first. Then open every row the task matches. | `docs/architecture.md` |
| building a feature or changing behaviour | Its tests and its doc lines land in the same change. | `docs/tests.md` · the doc for that behaviour |
| fixing a bug | A regression test that fails before the fix; correct the doc that described the old behaviour. | `docs/tests.md` |
| touching pairing, a permission, a URL scheme, or who may see a screen, files, clipboard, or input | The Mac registers and accepts `alexfoxtm-twindesk://` only. Leave upstream `macshare://` unregistered and unhandled. A control gates on the same permission its action checks. | `docs/permissions.md` |
| changing hello, welcome, or a capability flag | A missing field means the old behaviour. Bump `PROTOCOL_VERSION` only when an older app cannot ignore the change. | `docs/protocol.md` · `docs/capabilities.md` |
| changing Direct mode, Multi-device, layout, or auto-join | Multi-device off loads none of the mesh. Auto-join on lets an already paired device add another without a new code. | `docs/multi-device.md` · `docs/mesh.md` · `docs/mesh-graph.md` |
| changing screen sharing across several devices | | `docs/screen-mesh.md` |
| changing files, Drive, shared folders, or LocalSend | LocalSend, while on, talks to a non-TwinDesk peer with no TwinDesk pairing. | `docs/drive.md` · `docs/localsend.md` |
| changing TwinDesk Network, a relay, or a path off the LAN | The embedded network is the owner's Tailscale account. A user-run relay only copies bytes of an already paired TLS session. | `network/README.md` · `docs/relay.md` |
| changing ReZume | Off until that pair switches it on. | `docs/rezume.md` |
| changing copy, a label, or a translation | English source is the key. Render with `textContent`. | `docs/i18n.md` · `TRANSLATIONS.md` |
| changing what a pair of devices may offer | Offer a control only when both sides can do it. | `docs/capabilities.md` |
| debugging a mesh device, peer logs, or the Local API | Debug is off until that computer allows the asker. Local API listens on `127.0.0.1` and requires its bearer key. | `docs/debug.md` · `docs/local-api.md` · `docs/peer-logs.md` |
| changing Android phone-to-phone | It runs beside the computer session. Its screen is view-only. | `docs/android-peer.md` |
| writing a setup, troubleshooting, or privacy answer | Fork installs come from `github.com/alexfoxtm/TwinDesk`. | `docs/guide/` · `SECURITY.md` · `PRIVACY.md` · `UPSTREAMS.md` |
| writing or running a test, or claiming something is verified | Use the command in `docs/tests.md`. Read the exit code from the log. Mark a coverage row existing only when a test in the tree asserts that rule. | `docs/tests.md` · the `test-harness` skill |
| a product's screens, or a mock of one | Apply `ui-design`. | the `ui-design` skill |
| reviewing a diff you did not write, or de-slopping | The session that wrote the code never reviews it. Use independent fresh review on exact SHA per § 1.1 and `~/.t3/MODEL_LEDGER.md`. | the `code-review` skill · the `independent-review` skill |
| **pushing or merging** — "just push it" is this row | Fast-forward only to `github.com/alexfoxtm/TwinDesk`. Never push to `upstream` or `duodesk`. Never force-push. Exact-SHA `local-check` = `success` per `~/.t3/LOCAL_CHECK_GATE.md`. No automatic merges. A clean review covers everything the push adds. Losing a fork feature is High. Name any precondition still open. | the `release-gate` skill · the `independent-review` skill |
| cutting a release | Do not wait when the review has accepted, the fix has landed, and the suite is green. Prerelease notes name features and fixes with issue numbers, known issues, and install notes. Landed issues are closed with `status:done`. Close the milestone only after the prerelease exists, and move leftovers to the next milestone. Update `docs/RELEASES.md` and `CHANGELOG.md`. | `docs/RELEASES.md` · `CHANGELOG.md` |
| choosing the next TwinDesk task | Bug fixes and stability releases only. No new features. 190 shipped with #53. Take the next bug from the current milestone. | `docs/RELEASES.md` |
| **signing or packaging a Mac or iOS build** | The `Apple Development` certificate `86RNYWFF97`, team `5H4D7574Z4`. Ad-hoc is refused. Bump `ios/ForkBuild.xcconfig` once, when staging a distributed build, and not otherwise. | `mac/build-app.sh` · `ios/ForkBuild.xcconfig` · `mac/scripts/local-signing-identity.js` |
| installing on a device, or driving a screen | Screen state never blocks the install. Never send screen input or taps. Never message real contacts. Heavy builds take the compile slot in § 1.2. | `docs/permissions.md` |
| delegating a build or a review | If the brief would be nearly as long as the diff, write the diff. | the `delegation` skill |
| starting, restarting, or cleaning up a lane | One worktree per writing lane. Before removing any worktree or checkout, follow `~/.t3/SAFE_WORKTREE_REMOVAL.md` for that tree. Never use force. A helper brief that might remove one includes that line. | § 1.7 |
| choosing a model for a helper | Read `~/.t3/MODEL_LEDGER.md` first (its newest "Active" sections win). Only the dispatcher admits lanes. No automatic fallbacks. Prefer free routes; included paid-subscription quotas are allowed, and no extra spend (paid API, extra usage, billing changes) is allowed without Alex's OK. Never use banned routes without Alex's OK. On a limit, quota, or billing error, hold and update that row with the time in ET. | § 1.8 |
| reading a doc that disagrees with the code | Say so in the summary. The owner decides which side moves. Check mode writes nothing. | the `document-app` skill · the `derive-tests` skill |
| adding a doc under `docs/` | Link it from the file a session has open at that moment (a router row, or Related Documents in `docs/architecture.md`), then run `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py` on this repo. | the `agent-instructions` skill · `docs/architecture.md` |
| editing this file, or after a mistake this file should have prevented | Fix it in the moment with the receipt. Route, don't summarize. A rule that depends on memory at the decisive moment becomes a test or a script. | the `agent-instructions` skill |

## 1.6 This file is yours to manage

Edit it without asking, except removing a rule's text, which you propose and the owner decides. Moving a part to `docs/` with a pointer here is an edit.

- **At every release:** read this file top to bottom. Move status narrative out. Keep at most three lines in § 2.4. Run the reachability check.
- **When a mistake happens because this file was missing or unclear:** fix the line here, with the date and what went wrong.

There is no root `budgets.json` yet. Add one, and a copy of `check_budgets.py`, when the owner adds it to the gate. Until then, keep this file inside the first 32 KiB and keep each area file short enough to read in full.

## 1.7 Worktrees

Aleksandr, 2026-12-16. Retries and read-only helpers were getting extra worktrees.

- **One worktree per writing lane.** Never put two writers in one worktree.
- **Read-only helpers get no worktree.** Review, the tracker, research, and design read the lane's worktree or the main checkout.
- **A restarted or retried helper reuses the lane's existing worktree** and picks up its partial work. Never create a second worktree for the same lane, branch, or issue.
- **When a lane lands or is abandoned,** remove its own worktree with `git worktree remove` and no `--force`, once it is clean and pushed. Keep the branch. Delete that lane's build output and scratch. Bulk cleanup goes only to Mac Studio Tooling, with Aleksandr's approval.

Aleksandr, 2026-12-17 about 9:00 AM ET. A helper deleted a main checkout, and a cleanup script removed keep-listed worktrees.

- **Before removing any worktree or checkout,** follow `~/.t3/SAFE_WORKTREE_REMOVAL.md` for that one tree. Never use `--force`, `-f`, `rm -rf` on a worktree path, or `git worktree prune` with an expiry override. If a check fails or is unclear, skip the tree and report it.
- **Every helper brief that might remove a worktree or checkout** includes this line: "Before removing any worktree or checkout, follow ~/.t3/SAFE_WORKTREE_REMOVAL.md for each tree; never use force."

## 1.8 Helper models

Scope is the bug-fix rule in § 1.2; routing and capacity live in `~/.t3/MODEL_LEDGER.md` (§ 1.1; its newest "Active" sections win).

- **Dispatcher admits** after checking `~/.t3/MODEL_LEDGER.md` and `~/.t3/bin/t3-quota`. Prefer free routes; included paid-subscription quotas are allowed, and no extra spend (paid API, extra usage, billing changes) is allowed without Alex's OK. Never use banned routes without Alex's OK.
- **No automatic fallbacks.** On limit, quota, or billing errors, hold and update the ledger row (Status, Notes, Last checked in ET).
- **Secrets:** Never put signing keys, tokens, or `.env` contents in external or free-tier tasks.

---

# 2. This product — TwinDesk fork

## 2.1 What it is

TwinDesk is cross-platform device continuity for one desk: **macOS, iPhone, iPad, Android phones and foldables, Android TV, and Web.** Pair the devices, then turn on the features those devices may share: pointer and keyboard, screens, files, clipboard, notifications, and phone apps. This repository is **alexfoxtm's fork** of InukaAsith/TwinDesk (`github.com/alexfoxtm/TwinDesk`), GPL-3.0. Fork device identities, the embedded network, and Apple device support live here; it has two upstreams, InukaAsith/TwinDesk and 0xCodez/DuoDesk, and takes the better of the two for each area. The rules for that and the adopted commits are in `UPSTREAMS.md`; read its Rules before porting anything.

## 2.2 Shape

- **Direct mode** is the default. One computer with one other computer, or with a phone. Multi-device code is not loaded.
- **Multi-device (Mesh)** is one switch, read at start (`multi.json`). Turning it on restarts into `mesh/main.js`. Several computers and phones stay connected, with one clipboard pool, one notification pool, and a screen edge per device. Depth: `docs/multi-device.md`.
- **TwinDesk Network** is embedded Tailscale in `network/`. The same Tailscale account on each device, a Mac-approved pairing, and the paired TwinDesk token on a witnessed route. Depth: `network/README.md`.
- **URL scheme.** On the Mac, register and accept `alexfoxtm-twindesk://` only. Leave upstream `macshare://` unregistered and unhandled. Pairing QR payloads in the current tree use `twindesk://pair` for phones and other desktops. That scheme is not `macshare://`. The matrix and the handlers: `docs/permissions.md`.

## 2.3 Who can do what

The person at each device confirms pairing and each feature switch. A paired peer may use only the features both sides have turned on and the OS has allowed. An unpaired peer can start pairing and nothing else. Forget a device and its token stops matching. The resource matrix is `docs/permissions.md`.

## 2.4 Status

- Stage: fork maintenance. System docs for agents live in `docs/architecture.md`, `docs/permissions.md`, and `docs/tests.md`.
- Tree build is 3.3.4 (217) so the feature-page switches can be told from the installed 216. Android versionCode is 100217. The published tag is `v3.3.4-212`. The iPad is on 209. The Duo is on 209. The Galaxy is on 216. The Mac app is on 216.
- The shared suite on `8eab91c3` passes on Node 22.24.0 with `NODE_PATH` set to a checkout's `mac/node_modules`: `pass=489`, `fail=0` over `shared/test/*.js` except `movebench.js`. `shared/test/a11y-transport-labels.js` (#288) passes.

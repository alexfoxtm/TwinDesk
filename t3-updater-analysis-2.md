# Mac updater build-precedence analysis (lane F2, round 2/3)

Scope: the offer gate in `shared/updates.js` and the install gate in `shared/selfupdate.js`,
read at this lane's actual head `9334733b0a157f290c3575068ce5ddc8b84fea8c`
(`t3-updater-analysis-2`, worktree `~/orca/tmp/t3-updater-analysis-2`), the successor of
lane F. Analysis only: no code changed, no push.

## Method

Round 1's file:line citations were re-read against this head. They describe `00715fee`,
which is **not an ancestor** of this head (`git merge-base --is-ancestor 00715fee HEAD`
exits 1), so they are not evidence about the code here.

| Round 1 cited | What is actually at that line at `9334733b` |
|---|---|
| `updates.js:254` (Mac-fork-only gate) | `this.fetch = opts.fetch \|\| defaultFetch();` in the constructor. No Mac-fork branch exists. |
| `updates.js:378-379` (`forkBuildVersion`) | `checkedAt: Date.now(),` / `skipped,` in `_set`. No such function. |
| `updates.js:380-381` (`available = comparable && ...`) | `promptUpdate,` / `});`. |
| `updates.js:385` (`download = null`) | `this.cfg.notified = latest;`. |
| `updates.js:400` (the "couldn't verify" error) | `checkedAt: this.status.checkedAt,` inside the catch. |
| `selfupdate.js:294-296` (`releaseFields`) | `_win`'s `spawn` arguments and `p.on('error', ...)`. |
| `selfupdate.js:379-381, :393, :394-398` | Past EOF: the file is 334 lines. |

Citations that still hold at this head are the ones about the generic comparison:
`updates.js:120-153`, `:124-125`, `:127-130`, `:131-152`.

Checks run: `node shared/test/updates.js` → `updates: ok`; and a read-only `node -e`
evaluation of `compare()` / `installedVersion()` for the three pairs below.

## Offer gate at this head

- **Installed side is composed by the caller.** `mac/main.js:1472` and
  `mac/mesh/main.js:1509` pass `installedVersion(app.getVersion(), forkBuild())`.
  `installedVersion` (`updates.js:155-164`) appends the build only when the marketing
  version parses with no pre-release and no build, and the build is a positive safe
  integer (`:162`). `forkBuild` (`about.js:52-57`) reads `CURRENT_PROJECT_VERSION` from
  `ios/ForkBuild.xcconfig`, capped 1-9999 by its regex (`about.js:55`).
- **Decision.** `check()` strips the tag's `v` (`updates.js:356-357`) and sets
  `available = compare(latest, this.current) > 0` (`:359`).
- **Order.** `compare` (`:120-153`): when both sides carry a build and they differ, the
  build decides first (`:126`). Marketing components are consulted only after that
  (`:127-130`), then pre-release (`:131-148`), then a final build tiebreak (`:149-152`).
- There is no `comparable` flag and no version-refusal error string at this head.
  `status.error` is cleared at the start of a check (`:338`) and written only in the
  catch (`:396-403`), and only for a manual check (`:399`).

## The three pairs (installed `3.3.4-172`)

| Release tag | `compare` | `available` | What the user sees | Pinned by |
|---|---|---|---|---|
| `v3.3.4-173` | +1 | true | notification and prompt | `shared/test/updates.js:221` |
| `v3.3.5-1` | -1 | false | nothing: no error, no prompt, no notification | `shared/test/updates.js:221`, `:24`, `:268` |
| `v3.3.3-500` | +1 | true | offered as an update, though its marketing version is lower | `shared/test/updates.js:221` |

- **172 → 173, offered.** Same marketing, build 173 > 172, `compare` returns 1 at
  `updates.js:126`.
- **172 → v3.3.5-1, silent skip.** Both builds are present, 1 < 172, `compare` returns
  -1 at `updates.js:126`; marketing is never consulted. The check itself succeeds:
  `available` false, `promptUpdate` false (`:365`), no notification (`:384-395`), and no
  error is set. Confirmed.
- **172 → v3.3.3-500, offered.** Both builds are present, 500 > 172, `compare` returns
  1 at `updates.js:126` before marketing (`:127-130`), so the lower marketing version is
  never seen. Confirmed.
- Nuance: `shared/test/updates.js:206` shows `v3.3.5-1` **is** offered when the installed
  side is plain `3.3.4` (no build). The skip appears only once the installed side carries
  a build.

## Install gate at this head

- `install()` (`selfupdate.js:192-198`) dispatches to `_mac` (`:202`), which stages the
  DMG and calls `_macCheck(app, staged, version)` (`:219`).
- `version` is the **full tag**, not its marketing part: `_transaction` sets
  `version = status.latest` (`updates.js:482`) and `_install` passes `tx.version`
  (`updates.js:469`).
- `_macCheck` (`selfupdate.js:268-284`) checks the signature, the designated
  requirement and `CFBundleIdentifier` (`:279-281`). It then reads only
  `CFBundleShortVersionString` (`:282`) and requires **exact string equality** with
  `version` (`:283`). `CFBundleVersion` is never read in the file.
- A fork bundle's short version is the marketing version, not the tag:
  `build-app.sh:11` takes `VER` from `mac/package.json`, `:172` passes
  `--app-version="$VER" --build-version="$FORK_BUILD"`, and the Share and Camera
  extensions get the same split (`:207-208`, `:268-269`).
- Consequences, by code reading:
  - Any build-tagged release (`v3.3.4-173`) is refused at `:283`: the DMG's app says
    `3.3.4`, `version` is `3.3.4-173`. The correct-accept pair offered at gate 1 cannot
    install in place at this head.
  - A marketing-only tag (`v3.3.4`) passes `:283`, and then **any** `CFBundleVersion`,
    hotter or older, installs: the hotter-bundle path is open.
  - No test exercises `_macCheck`: the shared tests inject a `selfUpdate` stub
    (`shared/test/selfupdate-download.js:100-103`, `:116-120`, `:155-158`), so only the
    transaction around it is covered.

## Why the round 1 SHOULD rule fails

The rule was: *treat the fork build as authoritative only when both sides carry
canonical comparable builds; otherwise fall back to marketing ordering, and refuse to
install a bundle whose marketing version differs from the tag.*

1. **Both bad pairs are exactly the "both canonical comparable" case.** `3.3.4-172`
   against `3.3.5-1`, and against `3.3.3-500`, all parse with builds. The rule keeps the
   build authoritative there, which is what `compare` already does at `updates.js:126`.
   So it changes neither: `3.3.5-1` is still skipped and `3.3.3-500` is still offered.
   Its marketing fallback never runs for either pair.
2. **The install clause guards the wrong hole.** It targets a marketing mismatch, but
   the hotter-bundle hole at this head needs a marketing **match**: `_macCheck` accepts
   any `CFBundleVersion` once `CFBundleShortVersionString` equals the tag string.
3. **"Canonical comparable" is undefined at this head.** `parse` (`updates.js:106-116`)
   accepts an optional `v`, 0-3 numeric components, any alphanumeric pre-release, and
   any positive integer as a build. The 1-9999 cap lives only in `forkBuild`'s file
   regex (`about.js:55`) and the build script (`mac/scripts/fork-build.sh:5`).
4. **The silent skip is untouched.** A comparable refusal sets no error at all
   (`updates.js:338`, `:399`).

## Revised rule (recommendation only)

Two keys, **never backwards on either**, and a conflict is reported rather than
resolved silently. Let `M` be the existing marketing order (`compare`'s `:127-148` with
builds ignored) and `B` the build, 0 when absent (as `:150-151` already does).

Offer iff both sides parse and:

- **Refuse when `M(tag) < M(installed)`**, whatever `B` says. This closes
  `v3.3.3-500` over `3.3.4-172`.
- **When `M(tag) == M(installed)`**, offer only when `B(tag) > B(installed)`. This keeps
  172 → 173, and a build-less tag is never above a fork build.
- **When `M(tag) > M(installed)` and `B(tag) < B(installed)`**, hold the release and show
  why ("build 1 is older than installed 172") instead of offering it or dropping it
  silently. `v3.3.5-1` becomes visible, and the owner decides whether to force it.
- **Otherwise offer** (`M` greater and `B` not lower, or equal `M` with a greater `B`).

Install gate: **identify the bundle exactly instead of bounding it.**
`CFBundleShortVersionString` must equal the tag's marketing part; when the tag names a
build, `CFBundleVersion` must equal that build **exactly** (not `>=`) for the main app
and every embedded bundle (Share, Camera); when the tag names no build, a staged
`CFBundleVersion` hotter than the installed one is refused. Keep the signer,
designated-requirement and bundle-id checks (`selfupdate.js:269-281`).

Why the correct accept survives: `v3.3.4-173` over `3.3.4-172` is `M` equal,
`B` 173 > 172 → offered; at install, marketing `3.3.4 == 3.3.4` and build `173 == 173` →
accepted. It also repairs that pair's install, which the head refuses.

Trade-off: if the owner decides marketing is authoritative, `v3.3.5-1` would be offered
instead of held, but a build reset would then let an older build replace a newer one,
against the global counter `AGENTS.md` describes. This recommendation keeps the build
as a veto and only makes the conflict visible.

## Evidence commands

```sh
git -C ~/orca/tmp/t3-updater-analysis-2 rev-parse HEAD
git -C ~/orca/tmp/t3-updater-analysis-2 merge-base --is-ancestor 00715fee HEAD; echo $?  # 1
cd ~/orca/tmp/t3-updater-analysis-2 && node shared/test/updates.js                    # updates: ok
node -e "const {compare,installedVersion}=require('./shared/updates.js'); const c=installedVersion('3.3.4','172'); for (const t of ['3.3.4-173','3.3.5-1','3.3.3-500']) console.log(t, compare(t,c));"
```

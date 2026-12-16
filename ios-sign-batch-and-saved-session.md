# iOS signing: batch refresh + saved-session install — SubQ writer assessment, round 1

Base: `962b448f` (assessment worktree `~/orca/tmp/t3-assess-signbatch`, branch `t3-assess-signbatch`).
Upstream commits assessed: `41c39753` and `1cf5d20a` (InukaAsith/TwinDesk, 2026-12-13).
Fork headless reference: `77af854a` (`t3-headless-verify`, lane B2).
No code change, no push, no device write. Read-only: `git show`, file reads, two test runs.

## Verdict

**SKIP.** Both upstream commits are already in this fork's base, cherry-picked and then extended
by the fork's own work. There is nothing left to port.

## Evidence: both commits are already integrated

| Upstream | Fork commit | Status at `962b448f` |
|---|---|---|
| `41c39753` batch refresh (renew every app together) | `e648b91c` (message: cherry picked from `41c39753`) | ancestor of HEAD |
| `1cf5d20a` saved-session install | `80087270` | ancestor of HEAD |

`git merge-base --is-ancestor` returns true for both `e648b91c` and `80087270` against `962b448f`.
The upstream patches are not merely equivalent: they are the same commits, cherry-picked, and the
fork's `shared/iossign.js` has since diverged for multi-device and developer mode.

## Saved-session install: covered, and extended

- `_saved(udid)` at `shared/iossign.js:1293`: this device's kept copy, else a copy kept for another
  device on the same Apple ID; expired copies are not offered; only when Keep a copy is on.
- `installSaved()` at `shared/iossign.js:1306`: installs with the saved state, no password typed,
  and reports `No saved session` when there is none.
- View field `saved` at `shared/iossign.js:545` (the fork additionally suppresses it in developer mode).
- `act({a: 'installSaved'})` at `shared/iossign.js:1586`, gated on `!this._local()`.
- UI at `shared/ui-ios-sign.js:323-339` and `:567-574`: a "Sign in with" choice, credentials hidden
  when the saved session is used, hint for another device's session.

## Batch refresh: covered, and extended

- `_auto()` at `shared/iossign.js:1633`: `every = c.which !== 'twindesk' && this.info.anyIpa`
  (`:1676`), and "One due, others here: one Refresh all run" at `:1709-1712`, calling
  `refreshAll(udid, true)` (`:1519`).
- The fork extends it: a due app in the local developer path goes through
  `refreshKept({automatic:true, app})`, and a `developer` branch refreshes bound devices other than
  the selected one. Upstream's patch had neither the developer path nor per-device targeting.

## Tests: present and green

Upstream's tests landed with the cherry-picks and still pass in this worktree:

- `shared/test/iossign.js:351` ("not again until the retry time"), `:359` ("the want asks for all"),
  `:370` ("Install with the saved session").
- `shared/test/ui-ios-sign.js:132-152` (saved-session choice in the window).

Ran `node shared/test/iossign.js` → exit 0 (`iossign: ok`) and `node shared/test/ui-ios-sign.js`
→ exit 0 (`ui-ios-sign: ok`).

`docs/tests.md:120` already has the Mac iOS signing identity row covering these suites.

## Comparison with the B2 headless path (`77af854a`)

The B2 document covers `shared/iossign-host.js --install-developer`, a separate developer-mode
driver: `installDeveloper` → `mac/ios-developer-sign.js install` → `devicectl device install`.
Neither upstream commit touches that path:

- `41c39753` changes only the automatic-refresh scheduler in `shared/iossign.js`, which the
  headless CLI does not use (it calls `installDeveloper`, not `_auto`).
- `1cf5d20a` adds a passwordless install action to the interactive signing page; the headless CLI
  already passes no password and uses the Xcode profile renewer instead of an Apple ID session.

So B2 adds no missing upstream behaviour either. Its open gaps are fork-side items, not ports: no
test for `installFromCommand`, the CLI undocumented in `docs/`, a broken `devicectl` reported as
"not paired with Xcode", the IPA stamp not checked at install time, and no receipt written to the
app's settings. They belong to a follow-up task on the headless path, not to this port.

## What is genuinely missing

Nothing from `41c39753` or `1cf5d20a`. Every user-visible and test-level element of both patches is
present in the base, and the fork's variants are richer. A manual re-port would risk regressing the
fork's multi-device and developer-mode extensions to regain nothing.

## Recommendation

**SKIP** the port. `UPSTREAMS.md:273-274` already records both commits as adopted and adapted, so
there is nothing to update either. Leave the B2 headless gaps to their own task.

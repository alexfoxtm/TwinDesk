# Receipt: readable reference status of the local launcher

- Branch: `t3/a68df969`
- Base: `47c63740b64e8c589ab4f9e4579d45c011b05beb` (coordinator)
- Head of the change: `93173afcf9bc524e7da3c2b7748800c47e0f34a3`
- Scope: fork only; no push, no merge to a shared branch, no CI, no release
  build, no signing, no install, no device, no network, no pairing or
  permission change, no version bump. Launcher and route unchanged.

## What was read

- `tools/build/local-build.sh`: prints
  `commit=%s fork_build=%s platform=%s` (line 24) after the exact-commit,
  clean-tree, platform and tool checks, and exits 0 on `--check` before the
  compile slot. `fork_build` comes from `mac/scripts/fork-build.sh`, which
  reads `CURRENT_PROJECT_VERSION` in `ios/ForkBuild.xcconfig`.
- `~/.local/bin/twindesk-build` (readable): resolves the checkout HEAD and,
  with no commit or with `--check`, execs
  `tools/build/local-build.sh <platform> <head> --check`. It changes no
  status format; the fixture therefore tests the real
  `local-build.sh` entrypoint directly, in a synthetic repo.
- `tools/build/local-build.test.sh`: not edited (another owner has it). The
  new fixture follows its pattern (stub `java`/`go`, disposable repo).

## What changed

`tools/build/launcher-status.test.sh` (new): synthetic repo copying the real
`local-build.sh` and `fork-build.sh`, with `CURRENT_PROJECT_VERSION = 317`
in its `ios/ForkBuild.xcconfig` (distinctive, so the value proves it was read
from that file). Stub tools only; `--check` only; no build, no compile slot.

## Cases

| Case | Result |
|---|---|
| Exact commit, `android --check` | exit 0; stdout is exactly one line: `commit=<fixture HEAD> fork_build=317 platform=android`; stderr empty; no compile slot taken |
| Human-readable shape | one line (`wc -l` = 1), three space-separated `key=value` tokens with non-empty values, matches `commit=<40 hex> fork_build=<n> platform=<word>`, no quotes/braces/brackets/commas/semicolons — citable as the reference status |
| Same commit, `tv --check` | only the platform word follows the ask: `platform=tv` |
| Wrong commit (`000…0`) | refused non-zero (`wrong checkout commit` on stderr), stdout empty, no `commit=` line, no compile slot |

Example (last run, fixture commit): `commit=1068dfa42f32f0a234260b90a5867075eecf4521 fork_build=317 platform=android`

## Exits (read from the log)

- `bash tools/build/launcher-status.test.sh`: 0 (`launcher status fixtures passed: …`)
- `bash -n tools/build/launcher-status.test.sh`: 0

An early draft of the fixture itself failed exit 1 on a bad `case` pattern in
its own pair check; fixed in the fixture only, then green. No production code
was changed, so there is no before/after behaviour difference to claim: this
pins the existing printed status as the readable reference.

## Docs row

`docs/tests.md` was not edited (per the brief). The row to add there when
this merges:

| Use case | Rule | Expected, including the deny | Evidence | Type | Status |
|---|---|---|---|---|---|
| Local launcher reference status | The `--check` preflight prints one human-readable line naming the exact artifact: commit, fork build from `ios/ForkBuild.xcconfig`, and platform | Exact commit prints exactly `commit=<full SHA> fork_build=<n from ForkBuild.xcconfig> platform=<asked>` as one line of space-separated `key=value` pairs and builds nothing; a wrong commit is refused with no status line | `tools/build/launcher-status.test.sh` | unit (bash, synthetic repo, stub tools, local) | existing |

# Lane E (writer, round 1/3, docs-only) — receipt

Branch `t3-docs-rows` on worktree `~/orca/tmp/t3-docs-rows` (base `local/release-168-integrated`).
Touched only `docs/tests.md` (28 added rows) and this receipt. No code, no test files, no push.

Added Existing-coverage rows for every test file in `git diff --name-only 81a70dae HEAD`
whose basename had no row, each describing only what the test asserts (read in full).

Intentionally rowless (helpers, not asserting tests — no coverage claim per AGENTS.md):
`ios/test/replaykit-stub.swift` (substituted ReplayKit module),
`ios/test/run-broadcast-session.py` (runner, named in the broadcast-session row),
`mac/test/route-copy/fork-install.sh` (installer under test, named in the auto-target row),
`.github/workflows/test.yml` and `docs/tests.md` (not tests).

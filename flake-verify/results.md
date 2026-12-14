# Flake verification: `mac/test/embedded-tailnet.test.js`

- Date: 2026-12-14
- Worktree: `~/orca/tmp/t3-flake-verify` (branch `t3-flake-verify`)
- Base commit: `eef91d92d961e5243e48e1da868abafb91c79afe` (Merge t3-pairing-row-fix (42b6e140) into candidate 13)
- Contains the turn-race fix `d9c90ceb`: yes (`git merge-base --is-ancestor d9c90ceb HEAD`)
- Command, each run a fresh process: `node --test mac/test/embedded-tailnet.test.js`
- Pinned Node 22: `~/orca/tmp/node-22.24.0/bin/node` → v22.24.0
- Node 26: v26.15.0 (default `node` on PATH)
- No code changes were made between runs.

## Verdict: FIX-HOLDS

5/5 consecutive runs green on pinned Node 22. The single Node 26 run is green too.

| Run | Node | Exit | tests | pass | fail | cancelled | duration_ms |
|-----|------|------|-------|------|------|-----------|-------------|
| 1 | 22.24.0 | 0 | 6 | 6 | 0 | 0 | 492.4 |
| 2 | 22.24.0 | 0 | 6 | 6 | 0 | 0 | 480.7 |
| 3 | 22.24.0 | 0 | 6 | 6 | 0 | 0 | 476.1 |
| 4 | 22.24.0 | 0 | 6 | 6 | 0 | 0 | 466.5 |
| 5 | 22.24.0 | 0 | 6 | 6 | 0 | 0 | 487.6 |
| 1 | 26.15.0 | 0 | 6 | 6 | 0 | 0 | 516.5 |

No run had a `cancel`, `fail`, or non-zero exit.

## Setup note (not a test result)

A fresh worktree has no dependencies, and the fork has no root `package.json`; the test requires `ws`.
The first attempts aborted with `Error: Cannot find module 'ws'` before any test loaded, so they are not
counted as runs. `node_modules` was then symlinked from the coordinator checkout
(`t3-dec11-coordinator-ba-4c6183476d125dfa`), which changed no code in this worktree. All runs above were
made after that link, consecutively.

Raw logs: `~/orca/tmp/t3-flake-verify-logs/node22-run-{1..5}.log`, `node26-run-1.log`.

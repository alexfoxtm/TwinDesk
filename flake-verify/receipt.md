# Receipt

- Task: TwinDesk SubQ writer verification, round 1/3 (test only, no fix).
- Worktree: `git worktree add -b t3-flake-verify ~/orca/tmp/t3-flake-verify eef91d92`
  from `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-dec11-coordinator-ba-4c6183476d125dfa`.
- HEAD: `eef91d92d961e5243e48e1da868abafb91c79afe`; contains `d9c90ceb` (turn-race fix): yes.
- Dependency setup: `node_modules` symlinked from the coordinator checkout (fork has no root package.json;
  the test requires `ws`). No source change.
- Runs (fresh process each, same command `node --test mac/test/embedded-tailnet.test.js`):
  - Node 22.24.0 (`~/orca/tmp/node-22.24.0/bin/node`), consecutive:
    - run 1: exit 0, tests 6, pass 6, fail 0, cancelled 0
    - run 2: exit 0, tests 6, pass 6, fail 0, cancelled 0
    - run 3: exit 0, tests 6, pass 6, fail 0, cancelled 0
    - run 4: exit 0, tests 6, pass 6, fail 0, cancelled 0
    - run 5: exit 0, tests 6, pass 6, fail 0, cancelled 0
  - Node 26.15.0 (default `node`): exit 0, tests 6, pass 6, fail 0, cancelled 0
- Logs: `~/orca/tmp/t3-flake-verify-logs/` (exit codes read from the logs, not notifications).
- Verdict: FIX-HOLDS.
- No push, no devices, no code fix.

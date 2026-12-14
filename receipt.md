# t3-liveness-target

Worktree: `/Users/AleksandrSlobodanyuk/orca/tmp/t3-liveness-target`
Branch: `t3-liveness-target`
Base: `f9329b57e3daeefdc69f109ff48b00cc076d2e3b` (head is the tip of this branch)

## Absence contract

`process_state` answers alive / proven absent / unknown. A quiet `ps -p PID` no-match
(exit 1, no output) proves absence only when the same observer can also see init
(`ps -p 1 -o pid=` succeeds) and, on Linux, `/proc/1` exists. A ps restricted to the
caller shows this shell but hides init, so the shell is no witness; a quiet no-match
from it is unknown and the lock or claim is kept. Anything else (diagnostic, denial,
unavailable ps, no init) is unknown too.

## Cases (`mac/test/network-cache.js`, fake ps, temp cache)

Owner and claimer each: observer sees the shell but not the live target (pid 1,
unsignalable) -> lock/claim preserved (both fail on the base for the right reason: the
live lock or claim was stolen); working observer, dead target -> recovered; live ->
kept; dead -> recovered; ownerless -> grace. Existing fixtures unchanged.

## Exits

- Base tree + new tests: owner defect `fail` (build exit 0, lock stolen), claimer
  defect `fail` (build exit 0, claim dropped); preserved cases pass.
- Fixed tree: `node --test mac/test/network-cache.js` -> exit 0, 24 pass / 0 fail.

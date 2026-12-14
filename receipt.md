# t3-liveness-esrch

Worktree: `/Users/AleksandrSlobodanyuk/orca/tmp/t3-liveness-esrch`
Branch: `t3-liveness-esrch`
Base: `6c641765e428ba9dc757696497380a9f4176a97e` (head is the tip of this branch)

## Absence contract

`process_state` answers alive / proven absent / unknown. A successful `kill -0` means
alive. Its failure does not name the errno: a live process of another user answers
EPERM, a gone one ESRCH. `absence_state` asks perl's `kill` for the errno of the exact
pid and maps `%!`: ESRCH -> proven absent; EPERM, a missing probe, or any other errno
-> unknown. Unknown keeps the lock or claim. `ps` is no witness: a filtered or
restricted observer returns an empty no-match for a live pid too, so an empty ps answer
is never absence - a visible init proves only that init is visible.

Tradeoff: the errno probe needs perl (present on macOS by default, common on Linux).
Without it the answer is Unknown, so an abandoned lock is waited on and then refused
rather than reclaimed: never stealing a live lock, at the cost of a build that must be
cleared manually on a host without perl. Verified on darwin only, like this fixture.

## Cases (`mac/test/network-cache.js`, fake observer, temp cache)

Owner and claimer: a ps that sees init but hides the target (probe EPERM) -> kept; the
probe sees the exact target -> alive/kept; an explicit ESRCH for a dead target ->
recovered; a dead pid the probe reports as EPERM -> kept; a probe with any other errno
-> kept; pid 1 (real EPERM) -> kept; ownerless -> grace. Existing fixtures unchanged.

## Exits

- Base 6c641765 + new tests: `a ps that sees init but hides the owner`,
  `a ps that sees init but hides the claimer` and
  `a dead pid the probe reports as EPERM` fail because the build exits 0 (the lock or
  claim is stolen); the exact-target and explicit-ESRCH controls pass.
- Fixed tree: `node --test mac/test/network-cache.js` -> exit 0, 25 pass / 0 fail.

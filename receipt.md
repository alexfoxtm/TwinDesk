# t3-liveness-typed

Worktree: `/Users/AleksandrSlobodanyuk/orca/tmp/t3-liveness-typed`
Branch: `t3-liveness-typed`
Base: `8aa3e20f1db176a242fbcdc996e2d2e5ad94ad3b` (HOLD: a bare exit 1 could remove a live owner or claimer)

## Typed, target-bound absence contract

A pid is only a target when it is canonical (digits, no sign, no leading zero) and inside
pid_t's positive range. 0 and negative numbers address process groups, and an id above
2147483647 can be truncated by kill to a different process or group, so this validation runs
before any observer: none of them is ever handed to the probe.

`process_state` accepts absence only from a successful probe (exit 0) that prints exactly one
line `absent PID`, where PID is the same validated target. The observer is perl's kill for the
exact pid and the caller matches the typed answer against the pid it validated:

- `absent PID` (ESRCH) -> proven absent: the only answer that can reclaim a lock or claim.
- `alive PID` -> alive, kept.
- `denied PID` (EPERM) -> unknown, kept.
- anything else -> unknown, kept: a launcher failure, a quiet exit 1, a diagnostic on
  stdout, extra output, two answers, an answer for another pid, an unknown errno, or a probe
  that exits non-zero even after printing a receipt.

A bare exit status is never absence: it cannot tell a failed launcher from ESRCH, which was
the HOLD.

## Namespace

A pid only means something in the pid namespace that wrote it. Owner and claim lines record
the writer's namespace: `-` where the platform has none (Darwin, Windows), `pid:[N]` on
Linux, `?` when it cannot be read. A caller reclaims only when its own namespace matches the
recorded one, or when the line predates the field and the platform has no namespaces at all.
A mismatch, a missing record on a namespace platform, or an unreadable own namespace keeps
the lock: caller visibility is required and is never assumed.

## Cases (`mac/test/network-cache.js`, fake observer only, temp cache, no real signal)

Owner and claimer: typed ESRCH for the exact validated pid -> recovered; launcher error ->
kept; quiet exit 1 -> kept; diagnostic text -> kept; EPERM -> kept; answer for another pid ->
kept; group (0 / -1), non-canonical (000123) and overflow (2^32, 20-digit) id -> kept and the
observer never runs; foreign namespace -> kept and the observer never runs; matching
namespace with typed ESRCH -> recovered; live -> kept; ownerless -> grace. The stock
real-process controls (dead pid, live test pid, pid 1) still pass with the real probe.

## Exits

- Base 8aa3e20f: the typed-owner control, run against the base build.sh with fake tools,
  fails at the quiet exit 1 case: the base reads the status as ESRCH, removes the owner's
  lock and exits 0 instead of "Another build holds". A diagnostic exit 1 is the same.
- Fixed tree: `node --test mac/test/network-cache.js` -> exit 0, 31 pass / 0 fail.

No real kill, live cache, shared checkout, package, signing, device, deployment, push or
release was used. The shared checkout was not modified; the work is in the isolated worktree.

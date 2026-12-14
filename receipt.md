# t3-liveness-clean

Worktree: `/Users/AleksandrSlobodanyuk/orca/tmp/t3-liveness-clean`
Branch: `t3-liveness-clean`
Base: `a39f5ed63f49866fdd8fa1280ae6939da371d685` (typed, target-bound probe receipt)

## The tightened contract

`process_state` accepts absence only from a probe that exits 0, writes **nothing** to
stderr, and prints exactly one typed line for the same validated pid: `absent PID`
(ESRCH). Any stderr text, extra output, a partial answer, a non-zero exit, `alive`,
`denied` (EPERM) or any other errno is Unknown and keeps the lock or claim.

- stderr is captured to a temp file, never discarded: the base read `absent PID` on stdout
  as absence even when the launcher also diagnosed on stderr.
- The interpreter starts from `env -i PATH=... LC_ALL=C`: a user `PERL5OPT`, `PERL5LIB`
  or locale cannot change the answer. A user module claiming a live pid absent was
  enough to steal a live owner's lock on the base.
- ESRCH and EPERM are compared through `Errno` symbols, not the numbers 3 and 1.

## The namespace rule

A pid means something only in the namespace that wrote it. `namespace_id` answers
`pid:[N]` when readable, `-` where the platform has no pid namespaces, and `?` whenever
the platform has them but the read fails or comes back empty (the base returned `""` after
a failed `readlink`). `same_namespace` treats `""` and `?` as Unknown and never equal to a
legacy record; only `-` (no namespaces) may read a legacy empty record as its own, and a
readable namespace matches only the exact recorded one.

## Cases (`mac/test/network-cache.js`, fake tools only, temp cache, no real signal)

- clean stderr + exact `absent PID` -> recovered.
- exact `absent PID` on stdout + a diagnostic on stderr -> kept.
- a poisoned `PERL5OPT`/`PERL5LIB` claiming the live pid 1 absent -> kept.
- empty (unreadable) or `?` namespace vs a legacy empty record -> kept; `-` vs legacy ->
  matches; `pid:[42]` vs legacy or `pid:[43]` -> kept; `pid:[42]` vs `pid:[42]` -> matches.
- live owner -> kept; ownerless lock -> grace, then taken.

Each defect case fails on `a39f5ed6` for its reason: the stderr and poison builds exit 0
(the lock is reclaimed) and the namespace case returns `0` (empty matches legacy).

## Exits

- Defect cases against the base `a39f5ed6` build.sh: 3 fail (clean stderr, poisoned
  environment, unreadable namespace), 1 passes (the namespace reader model).
- Fixed tree: `node --test mac/test/network-cache.js` -> exit 0, 35 pass / 0 fail.

No real kill, live cache, shared checkout, package, signing, device or release was used.
The shared checkout was not modified; the work is in the isolated worktree.

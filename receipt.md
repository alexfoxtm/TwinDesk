# Receipt: unknown liveness fails closed in the network cache lock

- Worktree: `/Users/AleksandrSlobodanyuk/orca/tmp/t3-cache-liveness`
- Branch: `t3-cache-liveness`
- Base: `4e3a086e` (detached cache candidate; head is this commit)
- Files: `network/build.sh`, `mac/test/network-cache.js`, `docs/tests.md`

## Rule

`process_state` answers 0 = alive, 1 = proven absent, 2 = unknown. A failing `kill -0`
is not proof of absence: a live process of another user answers EPERM exactly like a gone
one answers ESRCH. Only `ps` exiting 1 proves absence. Unknown keeps the lock, waits, and
then refuses with "Another build holds"; only a proven absent owner is reclaimed as stale
(and a claimer is dropped only when proven dead the same way).

## Cases (`mac/test/network-cache.js`)

- (a) `kill -0` denied (pid 1) and `ps` unavailable (stub exits 127): live-owner lease
  survives, build refuses.
- (b) `kill -0` denied but `ps` shows the owner: lease survives.
- (c) ordinary dead owner (`999999`): recovered.
- (d) no owner: taken after the grace.
- All use a TEMP cache; (a)/(b) are skipped only when running as root.

## Exits

- Red: new test against the pre-fix `build.sh` from `4e3a086e` -> exit 1, 0 pass / 1 fail
  (the build exited 0 because it stole the live owner's lock).
- Stock fixture, no sandbox widening, no observer stub:
  `node --test mac/test/network-cache.js` -> exit 0, 10 pass / 0 fail.

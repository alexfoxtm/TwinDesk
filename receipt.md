# Receipt: observer unknowns and an unreadable lock owner

- Worktree: `/Users/AleksandrSlobodanyuk/orca/tmp/t3-liveness-observer`
- Branch: `t3-liveness-observer`
- Base: `f4da2c33` (head is this commit)
- Files: `network/build.sh`, `mac/test/network-cache.js`, `docs/tests.md`

## Rule

`process_state` answers 0 = alive, 1 = proven absent, 2 = unknown.

- A malformed nonempty pid is 2, never 1: a corrupted owner line may still belong to a
  live build.
- `ps -p PID -o pid=` has its output captured (stdout and stderr merged, never discarded):
  exit 0 is alive; exit 1 with no output is a candidate no-match; a diagnostic, a denial,
  or any other status is 2.
- A quiet no-match proves absence only from an observer that can see a process known to
  exist (this shell, `ps -p $$ -o pid=`), and on Linux only when init is visible
  (`/proc/1`): hidepid can hide another user's live process from ps while this shell stays
  visible. Otherwise the answer is 2 and the lock is kept.

`read_owner` distinguishes 0 = read (it may be empty), 1 = no file, 2 = the file exists but
cannot be read. 2 is unknown in the main owner path, in `claim_stale` (the re-read under
the claim), and in the claimer path. The ownerless grace applies only to an absent owner
file or one actually read as empty.

## Cases (`mac/test/network-cache.js`)

- A working observer and a dead owner: absence proven, lock recovered (control).
- A quiet `ps` exit 1 that cannot see even this shell: unknown, lock kept (red on f4da2c33).
- `ps` exit 1 with a denial diagnostic: unknown, lock kept (red on f4da2c33).
- A malformed nonempty owner line: unknown, lock kept (red on f4da2c33).
- An unreadable owner file (`chmod 000`): unknown, lock kept (red on f4da2c33).
- An unreadable claimer: claim kept (control).
- No owner: grace, then taken (control).
- A live owner: kept (control).

All use a TEMP cache and a fake `ps` observer; no system process is signalled. The
unreadable cases are skipped for root, which can read a 000 file. Existing dead-owner
fixtures now use a spawned, exited pid instead of 999999: macOS `ps` diagnoses 999999 as
"process id too large", which is a diagnostic and therefore unknown under this contract.

## Exits

- Red on `f4da2c33`: the four defect tests exit 1 (the build exited 0 because it stole the
  lock); the four controls pass.
- Stock fixture on this branch: `node --test mac/test/network-cache.js` -> exit 0,
  18 pass / 0 fail / 0 skipped.

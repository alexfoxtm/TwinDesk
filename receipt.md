# Shared network cache lease audit

Worktree: `/Users/AleksandrSlobodanyuk/orca/tmp/t3-network-lease`
Branch: `t3-network-lease`
Base/head SHA: `c29b69c91c35a72ba59a476c4e3b06e6230c3e80`

Scope: `network/build.sh` lock section, `mac/test/network-cache.js`, `tools/build/local-build.sh`
cache lease. All fixtures use stub toolchains and a `mkdtemp` cache; no real cache was read,
written or deleted, and no product build, device, signing, CI or version was touched.

## Windows found (base line numbers)

1. **Owner line is unauthenticated.** `network/build.sh:288-289` writes `<pid> <RANDOM>`;
   `:296-299`, `:278`, `:306` trust only `kill -0` on the pid. Any process that can write the
   cache can write a live pid (or `0`/`-1`) into an abandoned lock and hold every build for the
   full wait. `$RANDOM` is not a capability.
2. **`kill -0` failure is read as death, but it also means EPERM.** `:278`, `:299`, `:306`.
   Interleaving: build A of user u1 holds `.lock.KEY`; build B of user u2 reads the owner, gets
   EPERM, claims and runs `rm -rf "$lockdir"` at `:279` while A is live. Both publish, and one
   can `rm -f "$cached"` at `:321` after the other published. **Fixed.**
3. **PID reuse.** `:278`, `:299`, `:306`. A dead owner's pid reused by a long-lived process
   makes the lock look live for ever (`kill -0` succeeds), so every build waits and fails. The
   reverse reuse between the read and the check delays a reclaim. Residual.
4. **Ownerless lock is deleted while its live creator is between mkdir and the owner write.**
   `:287` mkdir, `:289` owner write, `:297-298` two-second grace, `:303` claim, `:277-279`
   delete. A creator preempted >2 s resumes and writes its owner into the lock another build
   just booked. **Partly fixed:** the booking write is now no-clobber (`:289`), so the late
   writer cannot overwrite a booked owner; the 2 s grace steal itself remains by design.
5. **Check-then-delete in `claim_stale`.** `:277-279`. Once the claim can be removed by a third
   process (next item), a claimer preempted between the owner re-read and `rm -rf "$lockdir"`
   can delete a lock re-booked meanwhile. Residual.
6. **Stale claim removal is a stale read.** `:305-307`. B reads claimer C; C removes its claim
   and exits; D creates a new claim before writing its owner; B reads C as dead and deletes
   D's live claim. **Mitigated:** a live-but-unsignalable claimer is no longer dead
   (`process_alive`), and a claim whose owner write failed is not acted on. The stale-read
   delete of a *new* claim remains.
7. **Ownerless claim wedges the lock for ever.** `:272` mkdir, `:276` owner write. A claimer
   killed in between leaves `claim/` with no owner; `:305-310` only removes a claim with a
   non-empty dead owner, so every build sleeps until the wait expires and fails. **Fixed** with
   a grace, then `rmdir` (fails if an owner line appeared meanwhile).
8. **Claim owner PID reuse/EPERM.** Same as 2 and 3 for `:306`. EPERM **fixed**; reuse residual.
9. **`kill -0` accepts `0` and negative pids.** An owner line of `0` or `-1` signals a process
   group and always "succeeds". Spoof variant of 1; residual.

### `tools/build/local-build.sh` cache lease

- **Compile slot has no stale recovery.** `:38-44` mkdir then token write; a kill in between
  leaves an ownerless slot that every later run waits out and fails on. Wedge, not a steal.
- **Lease creation and cache deletion are check-then-act.** `:166-169` leases only if the cache
  exists; `:109-130` re-checks owner (`:115`), leases (`:115`), then scans links (`:120`) and
  `rm -rf` (`:129`). Within this tool the compile slot serializes the two, but a concurrent
  direct `network/build.sh` run takes no lease and publishes no link until after compiling: its
  stage and lock live under the cache while cleanup can prove the cache unlinked and delete it.
- **Lease name collision.** `:167` `$$.$RANDOM`: same pid and RANDOM (subshell/cloned env)
  shares one path; one cleanup `rm -f`s the other's lease, so `cache_has_user` can miss it.
- **Stale leases leak the cache for ever** (`:96-99` treats any lease as a user) and the owner
  marker (`:159`, `:88-91`) is plain `$ROOT` text, spoofable by anything that can write the
  cache. Both are conservative in the safe direction except the marker.

## Fixtures added (`mac/test/network-cache.js`)

- `a live owner this user may not signal is not stolen` - pid 1 (live, EPERM for non-root)
  stands in for another user's build. Before: build exits 0 and takes the lock. After: exits 1
  with `Another build holds`, owner line untouched.
- `an ownerless claim does not wedge two reclaimers` - dead owner `999999`, `claim/` without
  an owner, two builds. Before: both exit 1 `Another build holds`. After: both exit 0, the
  entry resolves, no lock left.
- `a late booking never overwrites a live owner` - a stubbed `mkdir` delays the first lock
  creation after mkdir, a stubbed `sleep` holds the second build's ownerless grace until
  released, and a stubbed `ln` keeps the first owner booked after the second books. Before:
  `a live owner's line was replaced: 41018 ... -> 40794 ...`. After: no replacement, both
  exit 0, entry resolves, no lock left.

## Exits

Before the fix (final tests, original `build.sh`): 3 tests, 0 pass, 3 fail.
After the fix: 3 tests, 3 pass. Full file: 9 tests, 9 pass, 0 fail (69 s).
The pre-existing six tests also pass on the base tree (41 s).

## Fixes kept in `network/build.sh`

1. `process_alive`: `kill -0`, else `ps -p` (a live process we may not signal is alive).
2. Booking writes the owner with `noclobber` and books only on success.
3. A claim whose owner write fails is abandoned; an ownerless claim is dropped after the same
   grace, with `rmdir` so an owner line that appeared meanwhile is never deleted.

Residual windows above are left documented, not silently claimed fixed: PID reuse, the 2 s
ownerless grace, the claim stale-read delete, `0`/`-1` owner lines, and the `local-build.sh`
lease/slot items.

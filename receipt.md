# Receipt: cache lease/removal ordering

- Worktree: `~/orca/tmp/t3-cache-lease-lock2`
- Branch: `t3-cache-lease-lock2`
- Base: `local/release-168-integrated` at `c29b69c9`

## Hole

`tools/build/local-build.sh` removed a cache by checking leases, scanning links,
then deleting, while lease acquisition took no lock. A lease created during the
scan was deleted with the cache. A re-check alone only narrows that window.

## Fix

One per-cache critical section: a `mkdir` lock beside the cache
(`<cache>.lock`, never inside the directory removal deletes), with a bounded
wait (`TWINDESK_CACHE_LOCK_WAIT_SECONDS`, default 300, 1s retries) and release
on exit.

- Lease acquisition takes the lock, re-checks the cache still exists, writes
  the lease, releases.
- Removal takes the lock around every existing proof: owner marker, leases,
  link scan, and a final lease re-check after the scan, then deletes.
- Every existing refusal is unchanged: caller-owned, foreign, unmarked, linked
  or unscannable caches are still never removed.
- A busy lock keeps the cache (removal) or stops the run before it uses an
  unleased cache (lease acquisition). A signal while the lock is held releases
  it and keeps the cache instead of re-entering the section.

## Test

`tools/build/cache-retention.test.sh`: a stub `find` asserts the lock is held,
writes a lease into the cache on its first scan call, then execs the real
`find`; the ios platform runs the route's `local-build.sh` and the cache and
lease must survive.

- Before the fix (base script): `FAIL: lease written during the scan was
  removed with the cache`, exit 1.
- After the fix: `cache retention fixtures passed`, exit 0.
- `bash tools/build/local-build.test.sh`: `local build contract fixtures
  passed` and `ios cache ownership fixtures passed`, exit 0.

`docs/tests.md` has no row for these two build-route scripts, so no doc line
became false; nothing under `docs/` changed.

No real cache removal, build, device, signing, install or push was performed.
Fixture caches live in disposable `mktemp` directories.

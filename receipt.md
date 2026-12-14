# Receipt — iOS per-run cache retention after the Vendor target changes

Branch: `t3/744e68f8` (base `47c63740b64e8c589ab4f9e4579d45c011b05beb`). No push, merge, CI, signing, install, device, or network action. The real Mac was not cleaned: every run used the real `tools/build/local-build.sh` entrypoint inside a disposable checkout with stub tools and temp directories only.

## Answer to the follow-up question

When a new build moves `ios/Vendor/CTwinDeskNetwork.xcframework` to another cache, the old cache may be removed on exit **only if this checkout's own link proves it ours**: it was the link target when the run started, it sits under this slot's scratch root with our `twindesk-network-cache.<commit>.<pid>.<rand>` naming, its owner run has exited, and no link in this checkout points into it any more. A cache no link in this checkout ever pointed at is never swept, and an explicit `TWINDESK_NETWORK_CACHE` is never removed.

## Matrix (new `tools/build/cache-retention.test.sh`)

| Case | Expected |
|---|---|
| Cache A linked, run exits | A kept while still linked |
| Link moves A → B, run exits | B kept (live); A removed (unreferenced own predecessor) |
| Explicit cache U linked, then link moves U → D | U kept even though unreferenced (unknown) |
| Pattern-shaped directory never linked from this checkout | Never removed |
| Own cache with no link into it | Removed on exit |
| Link points at the cache root itself | Kept (exact live target) |
| Link moves H → I while H's owner run is held open | H kept while owner alive; removed at its own exit |

## Defect found and fixed (`tools/build/local-build.sh`)

1. Orphan leak (proven before/after): cleanup only considered this run's cache, so the predecessor cache a moved Vendor link orphaned was kept forever. The fixture failed before the fix at "expected removed: …twindesk-network-cache…" (exit 1) and passes after (exit 0).
2. Exact-target miss (by inspection; covered after the fix): the link scan matched only `<cache>/*`, so a link at the cache itself counted as unreferenced. The scan now matches the cache itself too.

Fix: snapshot the Vendor target before the build; on exit, sweep only that predecessor under the ownership guards above. Nothing else is swept.

## Verification (exit codes read from logs in `~/orca/tmp`)

- Before fix: `bash tools/build/cache-retention.test.sh` → exit 1 (`twindesk-cache-retention-before.log`).
- After fix: exit 0, all matrix rows ok (`twindesk-cache-retention-final.log`).
- Existing `bash tools/build/local-build.test.sh` → exit 0 (`twindesk-local-build-final.log`); that file was not edited.

## Proposed `docs/tests.md` row (in this receipt only, per task instruction)

| iOS network cache retention | The cache the Vendor link moved away from is removed only when this checkout's link proves it ours | A linked cache is kept while linked and an exact live target is kept; an unreferenced own predecessor is removed once the link moves; an explicit cache and a never-linked pattern-shaped directory are kept even unreferenced; a predecessor whose owner run is alive is kept | `tools/build/cache-retention.test.sh` | shell (disposable checkout and stubs) | new |

Files: `tools/build/cache-retention.test.sh` (new), `tools/build/local-build.sh` (minimal fix), this `receipt.md`.

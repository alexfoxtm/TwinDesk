# Receipt: split the Direct pairing test into phases

- Worktree: `t3-366f77d8-b0dfcb58bc96a85f`, branch `t3/366f77d8`
- Base: coordinator `77b8ac40`
- Change: `mac/test/direct-pairing.test.js` only (no version bump, no push)

## What changed

The single test is now one parent test with four named phases, each with its own assertions:

1. `start` - the guest dials loopback, the host opens exactly one pending request for it
   (id, name, 64-hex commitment), nothing paired, guest not authed. Also asserts the
   profile is under `os.tmpdir()`, differs from the real profile
   (`MACSHARE_PROFILE` or `~/Library/Application Support/io.github.alexfoxtm.twindesk`),
   and starts empty.
2. `code shown both sides` - both codes exist, are 6 digits, and are equal; the host
   window view shows the same code; neither side has confirmed/allowed yet.
3. `confirm` - Allow alone records `allowed` but does not finish; the guest then
   confirms (`waiting`), and a `change` listener proves the host saw
   `confirmed` before the pairing finished and connected.
4. `close` - the guest token is 64 hex, the host kept only its SHA-256 hash, the raw
   token never reached `paired.json` on disk, no pending state remains on either side,
   and the guest is authed to the stored host.

The profile is a fresh `mkdtemp` per run (unique per process). Cleanup now waits for
the host sockets to drain before removing it, because the close handlers write
`paired.json` after `server.close()`; the old fixture removed the directory too early.

## Environment

`ws` is not installed in this worktree (`node_modules` is absent), so runs used:

`NODE_PATH=/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-dec11-coordinator-ba-4c6183476d125dfa/node_modules`

macOS, Node v26.15.0. Loopback sockets and synthetic ids only; no real devices,
accounts, pairing settings or permissions.

## Ten runs (final version)

`node --test mac/test/direct-pairing.test.js`, exit code read from each run's log:

| Run | Exit | Phases passed |
| --- | --- | --- |
| 1 | 0 | 4/4 |
| 2 | 0 | 4/4 |
| 3 | 0 | 4/4 |
| 4 | 0 | 4/4 |
| 5 | 0 | 4/4 |
| 6 | 0 | 4/4 |
| 7 | 0 | 4/4 |
| 8 | 0 | 4/4 |
| 9 | 0 | 4/4 |
| 10 | 0 | 4/4 |

No assertion was relaxed. (`node --check` passes.)

## Docs row (kept here, not applied to `docs/tests.md`)

The existing row already covers this test; the phase names are what changed:

| Pair two devices and compare the 6-digit code | `pair` and `pairPhone` in `mac/mesh/test/lib/mesh.js` compare both sides' codes. `mac/test/direct-pairing.test.js` runs the real Direct host and guest (`mac/pairing.js`, `mac/link.js`) on loopback sockets in named phases (start, code shown both sides, confirm, close) and compares both sides' codes | Mesh and Direct only, loopback sockets | A real-device run |

## Leftovers

17 `twindesk-direct-pairing-*` profile directories from earlier runs (before the
cleanup fix) remain in the system temp directory. They were left in place rather than
cleaned, since another lane or session may still own some of them; the fixed fixture
creates no new ones.

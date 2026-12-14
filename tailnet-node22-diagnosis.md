# Embedded tailnet suite under pinned Node 22.24.0

- Worktree: `~/orca/tmp/t3-tailnet-flake`, branch `t3-tailnet-flake`, base `9db270e0` (`build: bump fork build counter to 172`).
- Date: 2026-12-14. Diagnosis only: no code or test change.
- Verdict: the suite exposes a real race in `shared/turn.js`. Node 22's test runner reports it; Node 26's runner hides it. Recommend **fix** (in `shared/turn.js`), not quarantine, not accept-as-env.

## Symptom

`node --test mac/test/embedded-tailnet.test.js` on Node v22.24.0:

```
# tests 6
# pass 4
# fail 0
# cancelled 2
```

The two cancelled tests are `mac/test/embedded-tailnet.test.js:350` ("iOS screen relay requires the exact viewer and never enables Android side channels") and `:382` ("interactive iOS viewer binds Direct input and display requests to one live grant"), each with:

```
failureType: 'cancelledByParent'
error: 'Promise resolution is still pending but the event loop has already resolved'
```

On Node v26.15.0 the same command is 6/6 pass. No assertion ever fails on either version.

## Root cause

The trigger is `shared/turn.js:334`, inside `TurnThread.start()`:

```js
const w = new Worker(__filename, { workerData: ... });
...
w.once('message', (m) => { ... this.port = m.port; resolve(); });
...
w.unref(); // never keeps the app from quitting
```

The worker is unref'ed synchronously, before the readiness message arrives. Both failing tests build a synthetic `EmbeddedMedia` whose only asynchronous work is `await media.start(ctx)` -> `await turn.start()`; nothing else in those tests keeps a ref'ed handle open (no listening socket, no timer before the await). When the last ref'ed handle is gone, the event loop drains and `beforeExit` fires with the `start()` promise still pending.

What differs is the runner, not the test:

- **Node 22.24.0** `lib/internal/test_runner/harness.js` (exit handler, around line 215): on `beforeExit` it calls `root.postRun(new ERR_TEST_FAILURE('Promise resolution is still pending but the event loop has already resolved', kCancelledByParent))` immediately. Pending tests are cancelled.
- **Node 26.15.0** `lib/internal/test_runner/harness.js` (around lines 240-246) added:

  ```js
  if (kill !== true && root.subtestsPromise !== null) {
    // Wait for all subtests to finish, but keep the process alive in case
    // there are no ref'ed handles left.
    const keepAlive = setInterval(() => {}, TIMEOUT_MAX);
    await root.subtestsPromise.promise;
    clearInterval(keepAlive);
  }
  ```

  That keep-alive interval lets the worker's message arrive, so `start()` resolves and the test passes. A probe (`process.getActiveResourcesInfo()` from an unref'ed interval injected with `NODE_OPTIONS=--require`) showed exactly this `Timeout` present in the Node 26 test child and absent in the Node 22 one, whose resources drained to `[]` right after the worker's `MessagePort` appeared.

The first test in the file passes on Node 22 because it holds real listening sockets and WebSockets, so the loop never drains while its TURN worker starts.

## Evidence

Node 22.24.0 was the official `node-v22.24.0-darwin-arm64` tarball; Node 26 is the host `v26.15.0`. `mac/node_modules` is absent from this worktree, so `ws` was reached through `NODE_PATH` pointing at another worktree's install (see caveat).

| Check | Node 22.24.0 | Node 26.15.0 |
|---|---|---|
| Full file, one run | 4 pass, 2 cancelled, 0 fail | 6/6 pass |
| Test at `:350` alone, 5 runs | 5/5 cancelled | 5/5 pass |
| Test at `:382` alone | cancelled | pass |
| Full file, 6 runs in parallel | 6/6 runs: 4 pass, 2 cancelled | - |
| Test at `:350` alone, 8 runs in parallel | - | 8/8 pass |

Outside the test runner, with no other handle (`TurnThread.start()` awaited, result written with `fs.appendFileSync`):

| Script | Node 22.24.0 | Node 26.15.0 |
|---|---|---|
| bare `TurnThread.start()` | exits pending (no result) | exits pending (no result) |
| same + one ref'ed 3 s timer | `RESOLVED port=...` | `RESOLVED port=...` |
| scratch `turn.js` with `w.unref()` moved into the readiness handler | `RESOLVED port=...` | `RESOLVED port=...` |

So the unref'ed worker alone can never settle `start()`; the runner's extra keep-alive is the only reason Node 26 passes, and the worker message always settles it when any ref'ed handle exists.

## Ruled out

- **Resource contention / parallel sweeps:** not the trigger. The failure is deterministic alone (5/5) and in parallel (6/6), and the Node 26 pass is deterministic under 8-way parallel load.
- **Lock/wait timing:** this test takes no lock. The compile slot in `AGENTS.md` applies to builds, not unit tests.
- **Test ordering:** the `:350` test fails alone with `--test-name-pattern`; it does not depend on the earlier tests.
- **`ws` version:** `shared/turn.js` uses only core modules, and the cancelled awaits never reach a WebSocket.

## Recommendation

**Fix `shared/turn.js`.** Keep the worker ref'ed until the readiness message, then unref it (for example call `w.unref()` in the `message` handler before `resolve()`, and on the error/exit paths). That preserves "never keeps the app from quitting" once the relay is up, while making `start()` settle even when nothing else is ref'ed. The scratch patched copy resolves on both versions (table above). Keep the test: it is a valid regression test for this contract, and it passes on Node 22 once the race is fixed. Quarantine would hide a real hang in the relay's startup contract; accept-as-env would only be defensible if Node 22 were not the pinned runtime, and `.node-version` is `22.24.0`.

Optional hardening in the test (not required by the fix): wrap the awaited start in a bounded timeout so a future regression fails as an assertion instead of cancelledByParent.

## Doc note

`docs/tests.md` rows at lines 229, 232, 233 and 234 mark this suite as `existing` coverage. Under the pinned runtime two of its six tests never execute. The owner decides whether the rows or the runtime moves; this round changes neither.

## Caveat

`ws 8.22.0` was used from the only installed `mac/node_modules` on this Mac; `mac/package-lock.json` pins `8.23.0`. The failing paths (`shared/turn.js`, the runner harness) do not involve `ws`, and the first test, which does use `ws`, passes on both versions.

No code change, no push, no device.

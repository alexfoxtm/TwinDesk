# Receipt: reconnect at once when a silent socket is dropped

- Branch: `t3-socket-fix3` (from `00159ce8`)
- Head: `d88f342c1fbe9cf6e90680d10d9881349f0d786c`
- Test: `node shared/test/web-socket-liveness.js` → **exit 0**
- Related Web tests: `shared/test/web-usbc.js`, `shared/test/web-send.js`, `shared/test/web-upload.js` → **exit 0** each
- Mutant (the wait-for-onclose version, the pre-fix `web/app.js` at `00159ce8`): **exit 1**,
  `AssertionError: a new socket is dialed without waiting for onclose (1 !== 2)`

## The finding

`dropSilent` flipped the page offline and called `ws.close()`, relying on `onclose` to redial. A dead
socket can stay `OPEN` and never deliver `onclose` until the browser's handshake or TCP wait ends,
which is exactly the wait the liveness deadline exists to skip. The old fake socket called `onclose`
synchronously inside `close()`, so the stall was untestable.

## The fix

The reconnect path after `ws = null` moved out of `onclose` into `lostSocket(sock, code, silent)`,
guarded by `if (ws !== sock) return` so it runs once per socket. `dropSilent` now, on a dead declare:

- sets `S.conn = 'offline'` when paired,
- nulls the zombie socket's `onopen` and `onmessage` so it cannot open or deliver after the drop,
- calls `lostSocket(dead, 1006, true)` directly, without waiting for `onclose`,
- then calls `close()` (best effort, for the browser's own cleanup).

`onclose` still calls `lostSocket` as a second trigger, but a late one sees `ws !== sock` and is a
no-op. The `silentDrop` flag is gone; `lostSocket` takes `silent` as an argument.

## The test

`StuckSocket.close()` sets `CLOSED` and never calls `onclose`; `harness(source, SocketClass)` lets a
case run the real app on it. After welcome and 15 s of silence it asserts the socket was closed, the
page left Online, a second socket was dialed within the retry window, and three pings were sent.
It then fires the old `onclose` and asserts no third socket. The mutation removes the
`lostSocket(dead, 1006, true)` line and asserts the stuck socket stays unreconnected; the regex
stops matching if the direct path is ever removed, so the test fails rather than silently passing.

## docs/tests.md row

| Web socket liveness | A socket the browser still calls OPEN is declared dead after a whole deadline of missed heartbeats, not left saying Online | After welcome, three heartbeats without a pong close the socket, the page leaves Online, and a new socket is dialed even when the dead socket's close never delivers onclose; a late onclose never dials twice. An answered heartbeat keeps it open. A hidden page's throttled clock never kills it, and one unanswered heartbeat after waking does. With the deadline raised, or with the direct reconnect removed (the mutants), the same scenario keeps the dead socket and stays Online or unreconnected, so removing either turns the test red | `shared/test/web-socket-liveness.js` | unit (the app in a vm, fake clock and sockets) | new |

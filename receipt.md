# TwinDesk Web window lifecycle: test lane

Branch `t3/238d1a4d`, base `235114ce`.

## What is covered today (`shared/test/web-*.js`)

- `web-send.js`: the Send screen's native offers, rendered from `web/app.js` with a DOM stub. No window or socket lifecycle.
- `web-i18n.js`: every English key has a translation. No lifecycle.
- `web-usbc.js`: link filtering, and the screen picker with several fake windows. It already asserts that the newest socket is the device's primary, that a non-owner tab cannot stop or answer for the screen, that closing the owner releases its capture while another tab stays connected, and that a route replacement fences the old request.

## Not covered before this lane

- A device's session when one of two windows closes: the remote session, notification want, and `_devGone` on the last close.
- Reopen with the same session: same device record, same token, chat history replayed.
- Close while a download runs: `webhub._download` resets the item's `got` to 0 when the response closes early (still uncovered; two-test cap).
- `disconnect` closing every window, and `forget` closing sockets. Still uncovered.

## Added: `shared/test/web-windows.js`

1. `secondWindow()`: two windows on one device. Closing one keeps the device, its remote session and its notification want; closing the last ends them (`remoteBus` closed once, want false).
2. `reopen()`: after every window closed, a new window with the same key gets the same welcome token, the one existing device record, the chat history, and `_send` reaches it.

Both use `WebHub._socket` with disposable EventEmitter sockets and a temporary directory: no Electron, no device, no network. Like `web-usbc.js`, the file prints a skip and exits 0 when `ws` cannot be resolved.

## Exits

- `NODE_PATH=<checkout>/node_modules node shared/test/web-windows.js` -> exit 0, `web-windows: a second window keeps the session, the last ends it, reopen reuses it`
- `node shared/test/web-windows.js` (no `ws` in this worktree) -> exit 0, `web-windows: hub skipped (Cannot find module 'ws')`
- With the close handler made unconditional (`_devGone` on every close) -> exit 1, `AssertionError: one window closing does not end the device session` (`1 !== 0`)
- With `chat.all` removed from `_welcome` -> exit 1, `TypeError: Cannot read properties of undefined (reading 'items')`
- `NODE_PATH=<checkout>/node_modules node shared/test/web-usbc.js` -> exit 0
- `node shared/test/web-send.js` -> exit 0
- `node shared/test/web-i18n.js` -> exit 0

Product code was restored after the two failure checks; `git status` shows only the new test file. No product change and no bug found.

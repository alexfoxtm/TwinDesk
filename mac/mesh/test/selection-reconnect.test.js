// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// A device reconnecting under the same id while its old socket is still open: the synchronous
// close of the old ctx must read as a replacement, so the Hub keeps the selected device, while the
// features still see the close and the fast-file view is reset. The production Server, Sessions and
// Hub on loopback sockets.
// Run with: node --test mac/mesh/test/selection-reconnect.test.js
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const P = require('../../../shared/protocol.js');
const { node, close, waitFor, pairPhone, helloPhone, rawConnect } = require('./lib/mesh.js');

test('a reconnect of the selected device keeps the selection', async (t) => {
  const host = await node('Host');
  t.after(() => close(host));
  const a = await pairPhone(host, { name: 'A' });
  const b = await pairPhone(host, { name: 'B' });
  await helloPhone(a.client, a);
  await waitFor(() => host.hub.selectedId === a.id, 'A selected');
  await helloPhone(b.client, b);
  assert.strictEqual(host.hub.selectedId, a.id, 'B connecting does not move the selection');

  const old = host.server.clients.get(a.id);
  old.ws.close = () => {}; // the old close stays pending
  const session = host.hub.sessions.get(a.id);
  let closed = 0;
  session.on('closed', () => { closed += 1; });
  let resets = 0;
  const reset = session.fx.reset.bind(session.fx);
  session.fx.reset = () => { resets += 1; reset(); };

  const next = await rawConnect(host.port);
  next.send({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: a.id, name: 'A', os: P.OS.ANDROID, token: a.token, mesh: 1 });
  await next.until((m) => m.t === P.T.WELCOME || m.t === P.T.ERROR);
  await waitFor(() => host.server.clients.get(a.id) && host.server.clients.get(a.id) !== old, 'the replacement session');

  assert.strictEqual(host.hub.selectedId, a.id, 'the selection stays on the reconnected device');
  assert.ok(closed >= 1, 'the features saw the old session close');
  assert.ok(resets >= 1, 'the fast-file view was reset');
  assert.strictEqual(host.server.sockets.has(old), false, 'the old ctx finished synchronously');
  next.close();
});

// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The ping time takes the light path in Mesh too: a guest link's pong and a host ctx's rtt
// reach the routes and one 'rtt' event, never a whole-state change (mac/rtt-send.js).
// Run with: node mac/mesh/test/rtt-push.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { Link } = require('../link.js');
const { LinkManager } = require('../links.js');
const { Hub } = require('../hub.js');

// A guest link's PONG updates the ping and tells the routes, without a state change.
{
  const link = new Link({
    device: { id: 'mac', name: 'Mac' },
    store: { load: () => ({ macId: 'host', macName: 'Host', address: '127.0.0.1', port: 1, fp: 'f'.repeat(64), token: 't' }), save() {}, clear() {} },
  });
  let changes = 0;
  link.onState(() => changes++);
  const rtts = [];
  link.on('rtt', (rtt) => rtts.push(rtt));
  link._onMessage(JSON.stringify({ t: 'pong', ts: Date.now() - 25 }));
  assert.strictEqual(changes, 0, 'a pong is not a state change');
  assert.strictEqual(rtts.length, 1, 'the routes hear the new ping');
  assert.ok(rtts[0] >= 20, 'the ping is the time since the ping was sent');
  link.destroy();
}

// The link manager carries that ping up; the hub turns it into one 'rtt' event and refreshes
// the routes, for a guest link and for a host ctx, and never emits 'change' for either.
{
  const storage = {
    read: () => [{ macId: 'host', macName: 'Host', address: '127.0.0.1', port: 1, fp: 'f'.repeat(64), token: 't' }],
    write() {},
    remove() {},
  };
  const links = new LinkManager({ device: { id: 'mac', name: 'Mac' }, storage });
  const link = links.list()[0];
  const forwarded = [];
  links.on('rtt', (l, rtt) => forwarded.push([l, rtt]));

  const server = new EventEmitter();
  server.port = 4321;
  server.setPrimary = () => {};
  const hub = new Hub({ device: { id: 'mac', name: 'Mac' }, links, mesh: null, server: null, pairing: null });
  hub.sessions.attachServer = () => {}; // the server wiring itself is not what this checks
  hub.attachHost(server, null);
  const routeRtts = [];
  hub.routes.push({ rtt: (id) => routeRtts.push(id) });
  const pushed = [];
  hub.on('rtt', (m) => pushed.push(m));
  let changes = 0;
  hub.on('change', () => changes++);

  server.emit('rtt', { deviceId: 'host', rttMs: 8 });
  assert.deepStrictEqual(routeRtts, ['host'], 'the route that follows the device hears the ping');
  assert.deepStrictEqual(pushed, [{ deviceId: 'host', rttMs: 8 }], 'one light rtt event');
  assert.strictEqual(changes, 0, 'a host ping does not rebuild the state');

  link.emit('rtt', 7);
  assert.deepStrictEqual(forwarded, [[link, 7]], 'the link manager carries the pong up');
  assert.deepStrictEqual(routeRtts, ['host', 'host'], 'the guest link reaches the same route');
  assert.deepStrictEqual(pushed.at(-1), { deviceId: 'host', rttMs: 7 }, 'and the same light event');
  assert.strictEqual(changes, 0, 'a guest pong does not rebuild the state');

  links.close();
}

console.log('rtt-push: the Mesh ping path stays light (link, link manager, hub)');

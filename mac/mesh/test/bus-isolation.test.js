// TwinDesk — GPL-3.0, see LICENSE.
// A throwing Mac bus handler is logged and skipped. The next handler still runs,
// and _fromDevice returns. The call stays (msg, id, arrived ? busSource : undefined, ws).
// Run with: node --test mac/mesh/test/bus-isolation.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { Hub } = require('../hub');
const { OS } = require('../../../shared/protocol.js');

test('one Mac bus handler throw leaves the next handler and _fromDevice running', () => {
  const host = Object.assign(new EventEmitter(), {
    clients: new Map(), https: new EventEmitter(), socketFor: c => c.ws, setPrimary() {},
    send() { return true; },
  });
  const links = Object.assign(new EventEmitter(), { list: () => [], get: () => null, bindServer() {} });
  const hub = new Hub({ device: { id: 'studio', name: 'Mac Studio' }, links, mesh: null, server: host });
  const ws = { readyState: 1 };
  const peer = { authed: true, deviceId: 'peer', name: 'peer', os: OS.MAC, transport: 'ip', ws, address: '192.0.2.10' };
  host.clients.set(peer.deviceId, peer);
  host.emit('client', peer);
  const session = hub.sessions.get(peer.deviceId);
  assert.equal(session.id, 'peer');

  const calls = [];
  hub.bus.on('note.ping', () => { throw new Error('relay bug'); });
  hub.bus.on('note.ping', function (msg, id, busSource, sock) {
    calls.push({ text: msg.text, id, busSource, sock, argc: arguments.length });
  });
  const routed = [];
  hub.facade.on('message', (msg) => routed.push(msg.text));

  const msg = { t: 'note.ping', text: 'kept' };
  const logs = [];
  const log = console.log;
  console.log = (...args) => { logs.push(args.map(String).join(' ')); };
  let returned;
  try {
    returned = hub._fromDevice(session, msg, { arrived: true, conn: peer, ws });
  } finally {
    console.log = log;
  }

  assert.equal(returned, true);
  assert.deepEqual(calls, [{ text: 'kept', id: 'peer', busSource: peer, sock: ws, argc: 4 }]);
  assert.deepEqual(routed, ['kept']);
  assert.match(logs.join('\n'), /\[bus\] note\.ping from peer: Error: relay bug/);

  const asked = [];
  hub.bus.on('mesh.ask', () => asked.push('called'));
  const stale = hub._fromDevice(session, { t: 'mesh.ask' }, { arrived: true, conn: null, ws: { readyState: 1 } });
  assert.equal(stale, true);
  assert.deepEqual(asked, []);
});

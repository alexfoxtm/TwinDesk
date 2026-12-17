// TwinDesk Drive's mesh ingress (shared/drive-host.js hubAdapter): a bus message that carries a
// socket reaches the adapter only when it is the session's live outbound socket. A missing one
// still runs the old body, and a replaced one (or a session with no outbound) is dropped.
'use strict';

const assert = require('assert');
const { hubAdapter } = require('../drive-host.js');

const handlers = new Map();
const bus = {
  on: (t, fn) => { if (!handlers.has(t)) handlers.set(t, []); handlers.get(t).push(fn); },
  onPeer: () => {},
  send: () => {},
  connectedIds: () => [],
};
const live = { readyState: 1 }; // WebSocket.OPEN
let out = live;
const hub = { bus, sessions: new Map([['B', { outbound: () => out }]]) };

const adapter = hubAdapter(hub, () => null);
const seen = [];
adapter.on('drive.hello', (m, from, source, ws) => seen.push({ m, from, source, ws }));

const fire = (...args) => { for (const fn of handlers.get('drive.hello') || []) fn(...args); };
const msg = { t: 'drive.hello' };

fire(msg, 'B', 'lan', live);
assert.strictEqual(seen.length, 1, 'the live outbound socket reaches the listener');
assert.strictEqual(seen[0].ws, live);

fire(msg, 'B', 'lan');
assert.strictEqual(seen.length, 2, 'a missing ws still runs the old body');

const replaced = { readyState: 1 };
fire(msg, 'B', 'lan', replaced);
assert.strictEqual(seen.length, 2, 'a carried ws that is not the outbound one is dropped');

out = null;
fire(msg, 'B', 'lan', live);
assert.strictEqual(seen.length, 2, 'a carried ws is dropped when outbound is null');

console.log('drive-host-socket: ok');

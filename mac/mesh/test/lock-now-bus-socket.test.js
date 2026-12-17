// TwinDesk — GPL-3.0, see LICENSE.
// Lock together in Mesh: a lock.now carried on the session's outbound socket locks this Mac,
// and so does an injected one with no socket. One carried on a different socket does not,
// because that is not the socket this session would send on (mac/mesh/main.js, shared/hub-route.js).
// Run with: node --test mac/mesh/test/lock-now-bus-socket.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { outboundOf } = require('../../../shared/hub-route.js');

const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');

function loadListener() {
  const start = main.indexOf("hub.bus.on('lock.now'");
  const end = main.indexOf('svc.kvm.onMoveWindow', start);
  assert.ok(start > 0 && end > start, 'the lock.now listener in mac/mesh/main.js');
  const code = main.slice(start, end);
  const handlers = {};
  const locked = [];
  const sessions = new Map();
  const hub = { bus: { on(type, fn) { handlers[type] = fn; } }, sessions };
  const lockSync = { onMessage: (name) => locked.push(name) };
  const isPc = (id) => { const s = sessions.get(id); return !!s && s.connected && s.pc; };
  vm.runInNewContext(code, {
    hub,
    lockSync,
    isPc,
    require(id) {
      if (id === '../../shared/hub-route.js') return { outboundOf };
      throw new Error('unexpected require ' + id);
    },
  });
  assert.equal(typeof handlers['lock.now'], 'function', 'the bus listener is registered');
  return { handler: handlers['lock.now'], sessions, locked };
}

test('a live outbound socket and a missing socket still lock', () => {
  const { handler, sessions, locked } = loadListener();
  const live = { readyState: 1 };
  sessions.set('studio', { connected: true, pc: true, outbound: () => live, displayName: () => 'Mac Studio' });
  handler({ t: 'lock.now' }, 'studio', { ws: live }, live);
  assert.deepEqual(locked, ['Mac Studio'], 'a lock carried on the outbound socket locks');
  handler({ t: 'lock.now' }, 'studio', undefined, undefined);
  assert.deepEqual(locked, ['Mac Studio', 'Mac Studio'], 'an injected lock with no socket locks too');
});

test('a lock carried on a different socket does not lock', () => {
  const { handler, sessions, locked } = loadListener();
  const live = { readyState: 1 };
  sessions.set('studio', { connected: true, pc: true, outbound: () => live, displayName: () => 'Mac Studio' });
  handler({ t: 'lock.now' }, 'studio', { ws: { readyState: 1 } }, { readyState: 1 });
  assert.deepEqual(locked, [], 'the carried socket is not the one this session would send on');
});

test('a lock from something that is not a connected computer does nothing', () => {
  const { handler, sessions, locked } = loadListener();
  const live = { readyState: 1 };
  sessions.set('phone', { connected: true, pc: false, outbound: () => live, displayName: () => 'iPhone' });
  handler({ t: 'lock.now' }, 'phone', { ws: live }, live);
  assert.deepEqual(locked, [], 'a phone is not a computer');
  handler({ t: 'lock.now' }, 'gone', { ws: live }, live);
  assert.deepEqual(locked, [], 'an unknown device is not a session');
});

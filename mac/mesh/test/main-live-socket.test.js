// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// mac/mesh/live-socket.js: a bus message that carries the socket it arrived on runs only while
// that is still the sender's live reply socket. A message with no carried socket (inject) runs as
// before, and a carried one is dropped when there is no live socket. Plain Node, no Electron.
// Run with: node mac/mesh/test/main-live-socket.test.js
'use strict';

const assert = require('assert');
const { staleSocket } = require('../live-socket.js');
const { runTests } = require('./lib/run.js');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const PEER = 'peer';
const LIVE = { socket: 'live' };
const STALE = { socket: 'stale' };
// A bus shaped like hub.bus: replySocket when the hub has one, absent on an older bus.
const bus = (replySocket) => (replySocket === undefined ? {} : { replySocket });

test('a missing carried socket runs as before', () => {
  assert.strictEqual(staleSocket(bus(() => LIVE), PEER, undefined), false, 'no ws is not stale');
  assert.strictEqual(staleSocket(bus(() => null), PEER, null), false, 'a null ws is not stale');
  assert.strictEqual(staleSocket(bus(undefined), PEER, undefined), false, 'no ws on a bus without replySocket');
});

test('the live reply socket runs', () => {
  assert.strictEqual(staleSocket(bus(() => LIVE), PEER, LIVE), false, 'the live socket is not stale');
});

test('a replaced socket is dropped', () => {
  assert.strictEqual(staleSocket(bus(() => LIVE), PEER, STALE), true, 'a replaced socket is stale');
});

test('a carried socket is dropped when the peer has no live socket', () => {
  assert.strictEqual(staleSocket(bus(() => null), PEER, LIVE), true, 'no live socket: the carried one is stale');
});

test('a carried socket is dropped when the bus has no replySocket', () => {
  assert.strictEqual(staleSocket(bus(undefined), PEER, LIVE), true, 'cannot resolve the live socket: the carried one is stale');
});

test('each peer is judged by its own live socket', () => {
  const b = bus((from) => (from === 'a' ? LIVE : null));
  assert.strictEqual(staleSocket(b, 'a', LIVE), false, 'a is live');
  assert.strictEqual(staleSocket(b, 'b', LIVE), true, 'b has no live socket');
});

runTests(tests);

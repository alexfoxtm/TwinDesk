// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The mesh SCREEN_CTL listener in mac/mesh/main.js runs a computer's message only while the socket
// it arrived on is still that device's live reply socket: a reconnect can leave the old socket
// open and the bus still delivers its messages. A message with no carried socket (inject) still
// runs, and the iPhone viewer and host-sharing stop checks keep their own socket comparisons.
// The listener is sliced out of main.js, so this test needs neither Electron nor a booted app.
// Run with: node mac/mesh/test/screen-ctl-live-socket.test.js [main.js]
// The optional main.js path lets a receipt run the same test against a copy of the listener.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');
const { staleSocket } = require('../live-socket.js');
const { runTests } = require('./lib/run.js');

const sourcePath = process.argv[2] || path.join(__dirname, '..', 'main.js');
const main = fs.readFileSync(sourcePath, 'utf8');
const T = 'screen.ctl';
const IOS = 'ios';
const LIVE = { socket: 'live' };
const STALE = { socket: 'stale' };

// The listener with a fake hub: its bus calls a listener (msg, from, source, ws), as mac/mesh/hub.js does.
function loadListener() {
  const start = main.indexOf('hub.bus.on(P.T.SCREEN_CTL');
  const end = main.indexOf('// Two-way switches shared with the other computer', start);
  assert.ok(start >= 0, 'the SCREEN_CTL listener is in mac/mesh/main.js');
  assert.ok(end > start, 'the SCREEN_CTL listener ends before the pair switches');

  const bus = new EventEmitter();
  bus.replySocket = (from) => (from === 'pc' ? LIVE : null);
  const sessions = new Map();
  const byId = new Map();
  const calls = [];
  const stops = [];
  const settings = { sharing: { remote: true } };
  const P = { T: { SCREEN_CTL: T }, OS: { IOS } };

  vm.runInNewContext(main.slice(start, end), {
    P,
    hub: { bus, sessions },
    svc: { stream: { byId } },
    settings,
    staleSocket,
    onScreenCtl: (m, from) => calls.push([m, from]),
  });
  return { bus, sessions, byId, calls, stops, settings };
}

// A connected computer whose live reply socket is `ws`.
function computer(env, ws = LIVE) {
  env.sessions.set('pc', { peerOs: 'macos', inbound: () => ({ ws }) });
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('a computer on its live reply socket reaches onScreenCtl', () => {
  const env = loadListener();
  computer(env);
  env.bus.emit(T, { t: T, share: true }, 'pc', { ws: LIVE }, LIVE);
  assert.deepStrictEqual(env.calls.map(([, from]) => from), ['pc']);
});

test('a computer on a replaced socket does not reach onScreenCtl', () => {
  const env = loadListener();
  computer(env);
  env.bus.emit(T, { t: T, share: true }, 'pc', { ws: STALE }, STALE);
  assert.deepStrictEqual(env.calls, [], 'the reply socket moved on');
});

test('a computer with no carried socket still reaches onScreenCtl', () => {
  const env = loadListener();
  computer(env);
  env.bus.emit(T, { t: T, share: true }, 'pc', {}, undefined);
  assert.deepStrictEqual(env.calls.map(([, from]) => from), ['pc'], 'an inject has no socket to compare');
});

test('host sharing stops only from its live socket', () => {
  const env = loadListener();
  computer(env);
  env.byId.set('pc', {
    hostSharing: true,
    peer: { current: { conn: LIVE } },
    stop: () => env.stops.push('stop'),
  });
  env.bus.emit(T, { t: T, share: false, close: true }, 'pc', { ws: LIVE }, STALE);
  assert.deepStrictEqual(env.stops, [], 'a replaced socket cannot stop the host share');
  env.bus.emit(T, { t: T, share: false, close: true }, 'pc', { ws: LIVE }, LIVE);
  assert.deepStrictEqual(env.stops, ['stop'], 'the live socket still stops it');
});

test('an iPhone viewer is still held to its live socket', () => {
  const env = loadListener();
  env.sessions.set('pc', { peerOs: IOS, inbound: () => ({ ws: LIVE }) });
  env.byId.set('pc', { peer: { current: { conn: LIVE } }, viewer: true });
  env.bus.emit(T, { t: T, share: true }, 'pc', { ws: LIVE }, STALE);
  assert.deepStrictEqual(env.calls, [], 'the iPhone check still drops a replaced socket');
  env.bus.emit(T, { t: T, share: true }, 'pc', { ws: LIVE }, LIVE);
  assert.deepStrictEqual(env.calls.map(([, from]) => from), ['pc'], 'the live iPhone viewer still reaches it');
});

runTests(tests);

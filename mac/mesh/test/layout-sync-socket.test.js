// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The layout and displays listeners take an item only from the sender's live socket
// (mac/mesh/layout-sync.js): a socket replaced after a reconnect can still be open, and the bus
// delivers its messages. A message with no carried socket (inject) still applies, and a carried
// one is dropped when there is no live socket. Plain Node, no Electron.
// Run with: node mac/mesh/test/layout-sync-socket.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const LayoutSync = require('../layout-sync.js');
const { runTests } = require('./lib/run.js');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const SELF = 'self';
const PEER = 'peer';
const LIVE = { socket: 'live' };
const STALE = { socket: 'stale' };

// A bus shaped like hub.bus: an EventEmitter, plus replySocket when the hub has one.
// replySocket: undefined leaves it off the bus, as an older hub has it.
function makeBus(replySocket) {
  const bus = new EventEmitter();
  bus.onPeer = () => {};
  if (replySocket !== undefined) bus.replySocket = replySocket;
  return bus;
}

// A LayoutSync over that bus, with one mesh peer and nothing stored yet.
function make(replySocket) {
  const bus = makeBus(replySocket);
  const settings = { layout: null };
  const kept = { map: null };
  const ls = new LayoutSync({
    bus,
    mesh: { peers: () => [{ id: PEER, mesh: true, send: () => true }], get: () => null },
    selfId: SELF,
    storage: { get: () => settings.layout, set: (l) => { settings.layout = l; } },
    knownIds: () => [PEER],
    displaysStorage: { get: () => kept.map, set: (m) => { kept.map = m; } },
  });
  return { bus, ls };
}

// One layout item from PEER at rev 1 (newer than nothing), and one displays item with one monitor.
const layout = (seq) => ({ t: 'layout', layout: { rev: 1, by: PEER, cells: { [PEER]: { x: 0, y: 0 } } }, o: PEER, s: seq, d: [], h: 0 });
const displays = (seq) => ({ t: 'layout.displays', displays: [{ id: 'd1', x: 0, y: 0, w: 1920, h: 1080 }], o: PEER, s: seq, d: [], h: 0 });

const appliedLayout = (ls) => !!(ls.get() && ls.get().rev === 1);
const appliedDisplays = (ls) => !!(ls.displays[PEER] && ls.displays[PEER].length);

test('the live socket applies a layout and displays', () => {
  const a = make(() => LIVE);
  a.bus.emit('layout', layout(1), PEER, undefined, LIVE);
  assert.strictEqual(appliedLayout(a.ls), true, 'the live socket moves the layout');
  const b = make(() => LIVE);
  b.bus.emit('layout.displays', displays(1), PEER, undefined, LIVE);
  assert.strictEqual(appliedDisplays(b.ls), true, 'the live socket sets the displays');
});

test('a missing ws still applies, even when replySocket returns null', () => {
  const a = make(() => null);
  a.bus.emit('layout', layout(1), PEER);
  assert.strictEqual(appliedLayout(a.ls), true, 'no carried socket: the layout applies');
  const b = make(() => null);
  b.bus.emit('layout.displays', displays(1), PEER);
  assert.strictEqual(appliedDisplays(b.ls), true, 'no carried socket: the displays apply');
});

test('a different ws cannot apply a layout or displays', () => {
  const a = make(() => LIVE);
  a.bus.emit('layout', layout(1), PEER, undefined, STALE);
  assert.strictEqual(appliedLayout(a.ls), false, 'a replaced socket moves no layout');
  assert.strictEqual(a.ls.pool.stats().received, 0, 'the handler was not reached');
  const b = make(() => LIVE);
  b.bus.emit('layout.displays', displays(1), PEER, undefined, STALE);
  assert.strictEqual(appliedDisplays(b.ls), false, 'a replaced socket sets no displays');
  assert.strictEqual(b.ls.dpool.stats().received, 0, 'the handler was not reached');
});

test('a null replySocket drops a carried ws', () => {
  const a = make(() => null);
  a.bus.emit('layout', layout(1), PEER, undefined, LIVE);
  assert.strictEqual(appliedLayout(a.ls), false, 'no live socket: the layout is dropped');
  const b = make(() => null);
  b.bus.emit('layout.displays', displays(1), PEER, undefined, LIVE);
  assert.strictEqual(appliedDisplays(b.ls), false, 'no live socket: the displays are dropped');
});

test('a missing replySocket drops a carried ws', () => {
  const a = make(undefined);
  a.bus.emit('layout', layout(1), PEER, undefined, LIVE);
  assert.strictEqual(appliedLayout(a.ls), false, 'no replySocket: the layout is dropped');
  const b = make(undefined);
  b.bus.emit('layout.displays', displays(1), PEER, undefined, LIVE);
  assert.strictEqual(appliedDisplays(b.ls), false, 'no replySocket: the displays are dropped');
});

runTests(tests);

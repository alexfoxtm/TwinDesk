// TwinDesk — GPL-3.0, see LICENSE.
// Run with env -u NODE_PATH node --test mac/test/mac-backend8-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const Module = require('node:module');
const { OS } = require('../../shared/protocol.js');
const load = Module._load;
Module._load = function (id, ...args) {
  return id === 'electron' ? {} : load.call(this, id, ...args);
};
after(() => { Module._load = load; });

const { Drop } = require('../drop.js');
const { Notifs } = require('../notifs.js');
const { Kvm } = require('../mesh/kvm.js');

test('Direct snapshots keep current icons and ordered transfer totals independent of earlier views', () => {
  const n = Object.assign(Object.create(Notifs.prototype), {
    apps: new Map(), nativePermission: {}, otp: {}, otpShortcut: {},
    history: ['mail', 'missing', '__proto__', 'mail', 'constructor'].map((app, id) => ({ app, id: String(id) })),
    historyIcons: new Map([['constructor', 'c'], ['old', 'x'], ['mail', 'm'], ['__proto__', 'p']]),
  });
  const icons = n.view.historyIcons;
  assert.deepEqual(icons, { mail: 'm', ['__proto__']: 'p', constructor: 'c' });
  assert.deepEqual(Object.keys(icons), ['mail', '__proto__', 'constructor']);
  icons.mail = 'edited';
  n.historyIcons.delete('constructor');
  n.history.splice(2, 1);
  assert.deepEqual(n.view.historyIcons, { mail: 'm' });
  n.historyIcons.clear();
  assert.deepEqual(n.view.historyIcons, {});

  const batch = { kind: 'send', count: 5, done: 1, bytes: 100, doneBytes: 12, at: 42 };
  const loose = Array.from({ length: 7 }, (_, i) => ({ name: String(i), got: i, size: 10 }));
  const drop = Object.assign(Object.create(Drop.prototype), {
    batches: new Map([['b', batch], ['a', batch]]), recent: [],
    active: new Map([
      { batch: 'a', got: 5 }, { batch: 'a', settled: true, got: 7 }, { batch: 'b', discarded: true, got: 8 },
      { folderSync: true, got: 1 }, ...loose.map(r => ({ ...r, batch: 'gone' })),
    ].entries()),
  });
  const v = drop.view;
  assert.deepEqual(v.receiving, loose.slice(0, 5));
  assert.equal(v.receivingMore, 2);
  const row = { batch: 'b', kind: 'send', count: 5, done: 1, bytes: 100, got: 12, at: 42 };
  assert.deepEqual(v.inBatches, [row, { ...row, batch: 'a', got: 17 }]);
  v.inBatches[0].got = 99;
  assert.deepEqual(drop.view.inBatches[0], row);
  drop.batches.clear();
  drop.active.clear();
  assert.deepEqual(drop.view, { ...v, inBatches: [], receiving: [], receivingMore: 0 });
});

test('Mesh normalizes each visible peer once and refreshes reservations after errors and disconnects', (t) => {
  const rule = side => ({ id: 'r', source: { display: '1', side, from: 0, to: 1 },
    target: { display: '2', side: 'top', from: 0, to: 1 }, modifiers: [] });
  const saved = { offline: [rule('left')], self: [rule('top')], mac: [rule('right')], bad: [null] };
  const connected = ['mac', 'bad'];
  const k = Object.assign(Object.create(Kvm.prototype), {
    getSettings: () => ({ kvm: { portalsByPeer: saved } }), helperLocalPortals: true,
    layoutSync: { selfId: 'here' }, hub: { bus: { connectedIds: () => connected }, sessions: new Map([['mac', { peerOs: OS.MAC }]]) },
  });
  const reads = t.mock.method(k, 'rulesFor');
  const [mac, bad, local] = k.portalView().peers;
  assert.equal(reads.mock.calls.length, 4);
  assert.deepEqual(bad.rules, []);
  assert.deepEqual(local.reservedSources, [saved.offline[0].source, saved.mac[0].source]);
  mac.rules[0].source.side = 'bottom';
  assert.equal(local.reservedSources[1].side, 'right');
  Object.defineProperty(saved, 'offline', { configurable: true, get() { throw new Error('interrupted'); } });
  assert.throws(() => k.portalView(), /interrupted/);
  delete saved.offline;
  saved.mac = [rule('bottom')];
  connected.length = 0;
  const remaining = k.portalView().peers;
  assert.deepEqual(remaining.map(p => p.id), ['self']);
  assert.deepEqual(remaining[0].reservedSources, [saved.mac[0].source]);
});

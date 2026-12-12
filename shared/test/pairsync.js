// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume switches between two Macs. Either side can change the pair’s switch.
// Run with: node shared/test/pairsync.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { PairSync: MacSync } = require('../../mac/pairsync.js');
const P = require('../protocol.js');

const apply = (settings) => (f, dir, value) => {
  if (f === 'value' && dir === 'rezume') settings.rezume.on = value;
  if (f === 'rezume' || f === 'clipboard') settings[f][dir === 'out' ? 'send' : 'receive'] = value;
};

const base = (rezume) => ({
  pairSync: {},
  monitor: { pacing: 'fast' }, sharing: { pace: 'fast' },
  kvm: { gestures: true, ble: true, keyboard: true, speed: 1, reverseScroll: false },
  rezume: { on: false, send: true, receive: true, ...rezume },
});

// A hosts and sends each message to B, which delivers it to the real PairSync.
function pcs(a, b, savedA, savedB, only) {
  const bus = { a: new EventEmitter(), b: new EventEmitter() };
  const mk = (me, other, settings, saved, hosting) => {
    if (saved) settings.pairSync.peer = saved;
    const server = bus[me];
    server.current = { deviceId: 'peer', os: P.OS.MAC, role: hosting ? 'guest' : 'host' };
    server.sendToClient = m => bus[other].emit(`t:${m.t}`, JSON.parse(JSON.stringify(m)));
    server.send = (_, m) => server.sendToClient(m);
    const sync = new MacSync({ server, getSettings: () => settings, saveSettings() {}, only, apply: apply(settings) });
    return sync;
  };
  const x = mk('a', 'b', a, savedA, true);
  const y = mk('b', 'a', b, savedB, false);
  bus.b.emit('client', bus.b.current);
  bus.a.emit('client', bus.a.current);
  return { a, b, flip: (s, part) => { Object.assign(s, part); x.check(); y.check(); } };
}

// Off and on, from each side: the other side's switch follows, and the ways stay as they were.
{
  const p = pcs(base(), base());
  assert.strictEqual(p.b.rezume.on, false);
  p.flip(p.b.rezume, { on: true });
  assert.strictEqual(p.a.rezume.on, true, 'on from the guest reaches the host');
  p.flip(p.a.rezume, { on: false });
  assert.strictEqual(p.b.rezume.on, false, 'off from the host reaches the guest');
  assert.ok(p.b.rezume.send && p.b.rezume.receive && p.a.rezume.send && p.a.rezume.receive, 'turning it off leaves the ways on');
  p.flip(p.b.rezume, { on: true });
  assert.strictEqual(p.a.rezume.on, true, 'and on again from the side that was told off');
  p.flip(p.b.rezume, { on: false });
  p.flip(p.a.rezume, { on: true });
  assert.strictEqual(p.b.rezume.on, true, 'on again from the other side too');
}

// A way turned off on one side is the other's opposite way, and doesn't touch the switch.
{
  const p = pcs(base({ on: true }), base({ on: true }));
  p.flip(p.a.rezume, { receive: false });
  assert.strictEqual(p.b.rezume.send, false);
  assert.strictEqual(p.b.rezume.on, true);
  assert.strictEqual(p.a.rezume.on, true);
}

// Turned on while not connected: saved values don't turn it off again, and the host's win.
{
  const saved = { rezume: { out: false, in: false }, values: { rezume: false } };
  const p = pcs(base({ on: true }), base(), saved, saved);
  assert.strictEqual(p.a.rezume.on, true, 'the host keeps its switch');
  assert.strictEqual(p.b.rezume.on, true, 'the guest follows the host');
  assert.ok(p.a.rezume.send && p.a.rezume.receive, 'the saved ways are not restored');
}

// Stuck by the old build (on, both ways off, a saved entry without the switch): both ways come back.
{
  const old = { rezume: { out: false, in: false }, values: {} };
  const p = pcs(base({ on: true, send: false, receive: false }), base({ on: true, send: false, receive: false }), old, old);
  assert.ok(p.a.rezume.send && p.a.rezume.receive && p.b.rezume.send && p.b.rezume.receive);
}

// Both ways off by hand, saved by this build: stays off.
{
  const now = { rezume: { out: false, in: false }, values: { rezume: true } };
  const p = pcs(base({ on: true, send: false, receive: false }), base({ on: true, send: false, receive: false }), now, now);
  assert.ok(!p.a.rezume.send && !p.a.rezume.receive);
}

// An app without ReZume (Multi-device) doesn't sync its switch.
{
  const p = pcs(base(), base(), null, null, ['clipboard']);
  p.flip(p.b.rezume, { on: true });
  assert.strictEqual(p.a.rezume.on, false);
}

// The Mac hosting a phone: the phone's on and off, and all values on connect carry the switch.
{
  const server = new EventEmitter();
  const sent = [];
  server.current = { deviceId: 'phone', os: P.OS.ANDROID, role: 'guest' };
  server.send = (_c, m) => sent.push(m);
  server.sendToClient = (m) => sent.push(m);
  const s = base({ on: true, send: false, receive: false });
  s.pairSync.phone = { rezume: { out: false, in: false }, values: {} };
  const applied = [];
  const sync = new MacSync({ server, getSettings: () => s, saveSettings() {}, apply: (f, d, v) => {
    applied.push([f, d, v]);
    if (f === 'value' && d === 'rezume') s.rezume.on = v;
    if (f === 'rezume') s.rezume[d === 'out' ? 'send' : 'receive'] = v;
  } });
  server.emit('client', server.current);
  assert.ok(s.rezume.send && s.rezume.receive, 'stuck ways healed through the action, so ReZume hears');
  assert.deepStrictEqual(applied.slice(0, 2), [['rezume', 'out', true], ['rezume', 'in', true]]);
  const all = sent.find((m) => m.all).all;
  assert.strictEqual(all.values.rezume, true);
  assert.deepStrictEqual(all.rezume, { out: true, in: true });
  server.emit(`t:${P.T.PAIR_SYNC}`, { key: 'rezume', value: false });
  assert.strictEqual(s.rezume.on, false, 'off from the phone');
  assert.ok(s.rezume.send && s.rezume.receive, 'its ways stay');
  sent.length = 0;
  s.rezume.on = true;
  sync.check();
  assert.deepStrictEqual(sent, [{ t: P.T.PAIR_SYNC, key: 'rezume', value: true }], 'on here reaches the phone');
}

// A phone's Playback pace is the pair's shared value: a listed one follows, an unlisted one is ignored.
{
  const server = new EventEmitter();
  server.current = { deviceId: 'phone', os: P.OS.ANDROID, role: 'guest' };
  server.send = () => {};
  server.sendToClient = () => {};
  const s = base();
  new MacSync({ server, getSettings: () => s, saveSettings() {}, apply: () => {} });
  server.emit('client', server.current);
  server.emit(`t:${P.T.PAIR_SYNC}`, { key: 'pace', value: 'steady' });
  assert.strictEqual(s.sharing.pace, 'steady', 'the phone sets the pair’s playback pace');
  server.emit(`t:${P.T.PAIR_SYNC}`, { key: 'pace', value: 'warp' });
  assert.strictEqual(s.sharing.pace, 'steady', 'an unlisted pace is ignored');
  server.emit(`t:${P.T.PAIR_SYNC}`, { key: 'pace', value: 'smooth' });
  assert.strictEqual(s.sharing.pace, 'smooth', 'another listed pace follows');
}

const meshSettings = () => ({
  pairSync: {},
  clipboard: { send: false, receive: false },
  sharing: { pace: 'fast' },
  kvm: { gestures: true, ble: true, keyboard: true, speed: 1, reverseScroll: false },
});

// One mesh hub node: the facade follows selection; pair.sync on the bus reaches PairSync for every device.
function meshNode(selected, roles) {
  const selectedRef = { id: selected };
  const typeFns = new Map();
  const peerFns = new Map();
  const outbound = {};
  const bus = {
    selectedId: () => selectedRef.id,
    on(type, fn) {
      if (!typeFns.has(type)) typeFns.set(type, []);
      typeFns.get(type).push(fn);
    },
    onPeer(ev, fn) {
      if (!peerFns.has(ev)) peerFns.set(ev, []);
      peerFns.get(ev).push(fn);
    },
    send(id, m) {
      outbound[id] = outbound[id] || [];
      outbound[id].push(JSON.parse(JSON.stringify(m)));
    },
  };
  const settings = meshSettings();
  const server = new EventEmitter();
  server.send = () => {};
  server.sendToClient = () => {};
  const select = (id) => {
    selectedRef.id = id;
    server.current = { deviceId: id, os: P.OS.MAC, role: roles[id] };
    server.emit('client', server.current);
  };
  const sync = new MacSync({
    server, getSettings: () => settings, saveSettings() {}, only: ['clipboard'], apply: apply(settings),
    bus, peerRole: (id) => roles[id], peerOs: () => P.OS.MAC,
  });
  select(selected);
  return {
    settings,
    sync,
    bus,
    select,
    fromBus(fromId, m) {
      const fns = typeFns.get(P.T.PAIR_SYNC) || [];
      for (const fn of fns) fn(m, fromId);
    },
    welcome(id) {
      const fns = peerFns.get('welcome') || [];
      for (const fn of fns) fn(id);
    },
    facadeSync(m) {
      server.emit(`t:${P.T.PAIR_SYNC}`, m);
    },
    outbound,
  };
}

// A flips a switch while another device is selected: stash only; selecting A restores it.
{
  const n = meshNode('C', { A: 'guest', C: 'guest' });
  n.fromBus('A', { t: P.T.PAIR_SYNC, feature: 'clipboard', dir: 'out', on: true });
  assert.strictEqual(n.settings.clipboard.receive, false, 'live switches stay with the selected pair');
  assert.strictEqual(n.settings.pairSync.A.clipboard.in, true);
  n.select('A');
  assert.strictEqual(n.settings.clipboard.receive, true, 'selecting A applies the stashed pair');
}

// Host pushes saved values on the bus when a non-selected guest connects.
{
  const n = meshNode('C', { A: 'guest', C: 'guest' });
  n.settings.pairSync.A = { clipboard: { out: true, in: false }, values: {} };
  n.welcome('A');
  assert.strictEqual(n.outbound.A.length, 1);
  assert.deepStrictEqual(n.outbound.A[0], { t: P.T.PAIR_SYNC, all: n.settings.pairSync.A });
}

// The selected device still uses the facade; the bus path does not double-handle.
{
  const n = meshNode('A', { A: 'guest' });
  n.sync.last = n.sync.values();
  n.fromBus('A', { t: P.T.PAIR_SYNC, feature: 'clipboard', dir: 'out', on: true });
  assert.strictEqual(n.settings.clipboard.receive, false, 'bus ignores the selected device');
  n.facadeSync({ t: P.T.PAIR_SYNC, feature: 'clipboard', dir: 'out', on: true });
  assert.strictEqual(n.settings.clipboard.receive, true);
}

console.log('pairsync: passed');

// TwinDesk two-way switches: a pair.sync from a replaced socket changes nothing.
// A resume keeps the old socket as the session's fallback (ctx.alt), and a newer client
// replaces the old context; both can still deliver a message. Only the live session's own
// socket applies one. A real mac/pairsync.js over a fake transport (an EventEmitter with
// current and send), no Electron, no socket, no real settings file.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const P = require('../../shared/protocol.js');
const { PairSync } = require('../pairsync.js');

const T = P.T;
const open = () => ({ readyState: 1, OPEN: 1 });

const settings = () => ({
  pairSync: {},
  monitor: { pacing: 'fast' },
  sharing: { pace: 'fast' },
  kvm: { gestures: true, ble: true, keyboard: true, speed: 1, reverseScroll: false, syncPads: true },
  rezume: { on: false, send: true, receive: true },
});

const applied = [];
const s = settings();
const server = new EventEmitter();
const live = open();
const old = open();
const ctx = { deviceId: 'peer', os: P.OS.MAC, role: 'guest', authed: true, ws: live, alt: old };
server.current = ctx;
server.send = () => {};
server.sendToClient = () => {};
const sync = new PairSync({
  server,
  getSettings: () => s,
  saveSettings() {},
  apply: (f, dir, v) => {
    applied.push([f, dir, v]);
    if (f === 'value' && dir === 'pace') s.sharing.pace = v;
  },
});
server.emit('client', ctx);

const sync1 = (value, fromCtx, fromWs) => server.emit(`t:${T.PAIR_SYNC}`, { t: T.PAIR_SYNC, key: 'pace', value }, fromCtx, fromWs);

// The fallback socket left by a resume: same context, not the session's socket.
sync1('smooth', ctx, old);
assert.equal(s.sharing.pace, 'fast', 'a replaced socket does not apply a sync');
assert.deepEqual(applied, [], 'and nothing is applied');

// A context a newer client replaced.
const replaced = { deviceId: 'peer', os: P.OS.MAC, role: 'guest', authed: true, ws: open() };
sync1('smooth', replaced, replaced.ws);
assert.equal(s.sharing.pace, 'fast', 'a replaced session does not apply a sync');
assert.deepEqual(applied, []);

// The live session's own socket still applies it.
sync1('steady', ctx, live);
assert.equal(s.sharing.pace, 'steady', 'the live socket applies a sync');
assert.deepEqual(applied, [['value', 'pace', 'steady']]);

// And the fallback is refused after the session moved: no stale value comes back.
sync1('smooth', ctx, old);
assert.equal(s.sharing.pace, 'steady', 'the old socket stays refused');

console.log('pairsync replaced socket: ok');

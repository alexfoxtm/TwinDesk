// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/mesh-mgr.js socket guard: a mesh bus message that carries a ws is handled only when that ws is
// the session's live outbound socket (outboundOf). A missing ws still runs the old body.
// Run: node shared/test/mesh-mgr-socket.test.js
'use strict';

const assert = require('assert');
const { meshMgr } = require('../mesh-mgr.js');
const { T } = require('../mesh-mgr.js');

const types = [T.DEV, T.OFFER, T.CMD, T.RES];
const handlers = new Map();
const bus = {
  on: (t, fn) => { if (!handlers.has(t)) handlers.set(t, []); handlers.get(t).push(fn); },
  onPeer: () => {},
  send: () => true,
  connectedIds: () => [],
};
const live = { readyState: 1 };
const other = { readyState: 1 };
const session = { outbound: () => live };
const sessions = new Map([['B', session]]);

const settings = {};
const mgr = meshMgr({
  bus, sessions, mesh: { peers: () => [] }, selfId: 'A', name: () => 'pc-A',
  settings: () => settings, save: () => {}, isPhone: () => false, devices: () => [],
  local: { can: () => ({}), do: () => {} },
});

// Record which of the four bodies ran; the guard sits in front of these.
const ran = [];
mgr._heardDev = () => ran.push(T.DEV);
mgr._heardOffer = () => ran.push(T.OFFER);
mgr._heardCmd = () => ran.push(T.CMD);
mgr._heardRes = () => ran.push(T.RES);

function deliver(type, ws) {
  ran.length = 0;
  for (const fn of handlers.get(type) || []) fn({ t: type }, 'B', undefined, ws);
  return ran.includes(type);
}

for (const type of types) {
  session.outbound = () => live;
  assert.strictEqual(deliver(type, live), true, type + ': the live socket is handled');
  assert.strictEqual(deliver(type, undefined), true, type + ': a missing ws is handled');
  assert.strictEqual(deliver(type, other), false, type + ': a different carried ws is not');
  session.outbound = () => null;
  assert.strictEqual(deliver(type, live), false, type + ': a carried ws is not when outbound() is null');
}

console.log('mesh-mgr-socket: ok');
process.exit(0);

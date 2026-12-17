// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/rezume-solo.js: a message carried on a socket that is not the peer's live outbound one is
// dropped, before the rz.partner handler and before a link.on handler.
'use strict';
const assert = require('assert');
const { soloLink } = require('../rezume-solo.js');
const P = require('../protocol.js');

const live = { readyState: 1 };
const other = { readyState: 1 };
const handlers = new Map();
const fire = (t, m, from, ws) => {
  for (const fn of handlers.get(t) || []) fn(m, from, null, ws);
};
const bus = {
  connectedIds: () => ['dev'],
  onPeer: () => {},
  on: (t, fn) => { if (!handlers.has(t)) handlers.set(t, []); handlers.get(t).push(fn); },
  send: () => {},
};
const sessions = { get: (id) => (id === 'dev' ? { peerOs: P.OS.MAC, name: 'dev', outbound: () => live } : null) };
let saved = null;
const solo = soloLink({ bus, sessions, partner: { get: () => saved, set: (v) => { saved = v; } } });

// rz.partner
fire(P.T.RZ_PARTNER, { t: P.T.RZ_PARTNER, on: true, at: 1 }, 'dev', live);
assert.deepStrictEqual(saved, { id: 'dev', at: 1 }, 'a live outbound socket runs');
fire(P.T.RZ_PARTNER, { t: P.T.RZ_PARTNER, on: true, at: 2 }, 'dev', other);
assert.deepStrictEqual(saved, { id: 'dev', at: 1 }, 'a different carried ws is dropped for rz.partner');
fire(P.T.RZ_PARTNER, { t: P.T.RZ_PARTNER, on: true, at: 3 }, 'dev');
assert.deepStrictEqual(saved, { id: 'dev', at: 3 }, 'a missing ws keeps the old rz.partner behavior');

// link.on
const got = [];
solo.link.on('rz.offer', (m) => got.push(m));
fire('rz.offer', { n: 1 }, 'dev', live);
assert.deepStrictEqual(got, [{ n: 1 }], 'a live outbound socket runs for on()');
fire('rz.offer', { n: 2 }, 'dev', other);
assert.deepStrictEqual(got, [{ n: 1 }], 'a different carried ws is dropped for on()');
fire('rz.offer', { n: 3 }, 'dev');
assert.deepStrictEqual(got, [{ n: 1 }, { n: 3 }], 'a missing ws keeps the old on() behavior');

console.log('rezume-solo-socket: ok');

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume (shared/rezume.js): a message carried from an old socket is not this session's.
//   A platform that passes no ws at all (the Mac calls fn(m)) still applies policy and offers.
//   A carried ws equal to the live session's (link.current.ws) does too. A different ws does
//   neither, and a carried ws is dropped when nothing is live.
// Run: node shared/test/rezume-link-socket.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../protocol.js');
const { ReZume, normalize } = require('../rezume.js');

const T = P.T;

// One side: link.current is what the platform says is live ({ws} here, or null).
function side(current) {
  const bus = new EventEmitter();
  const sent = [];
  const link = {
    on: (t, fn) => bus.on(t, fn),
    send: (m) => { sent.push(m); return true; },
    peer: () => ({ os: 'win', name: 'PC' }),
    welcome: (fn) => bus.on('welcome', fn),
    closed: (fn) => bus.on('closed', fn),
    current,
  };
  const cfg = normalize({ on: true });
  const h = new ReZume({ link, cfg: () => cfg, detect: async () => null, open: { url() {}, file() {}, phoneApp() {} } });
  return { h, bus, sent, link, cfg };
}

const POLICY = { on: true, web: true, docs: true, apps: true };
const OFFER = { id: 'o1', kind: 'web', url: 'https://example.com/page', title: 'Example' };

const cases = [];
const it = (name, fn) => cases.push([name, fn]);

// ---- a missing ws still runs (the Mac adapter's fn(m)) ----
it('a missing ws still applies policy and offers', () => {
  const s = side(null);
  s.bus.emit(T.RZ_POLICY, POLICY);
  assert.strictEqual(s.h.peerPolicy && s.h.peerPolicy.on, true, 'policy applied');
  s.bus.emit(T.RZ_OFFER, OFFER);
  assert.ok(s.h.view.incoming && s.h.view.incoming.url === OFFER.url, 'offered');
  s.h.shutdown();
});

// ---- a carried ws equal to the live one still runs ----
it('the live ws applies policy and offers', () => {
  const ws = { readyState: 1 };
  const s = side({ ws });
  s.bus.emit(T.RZ_POLICY, POLICY, { ws }, ws);
  assert.strictEqual(s.h.peerPolicy && s.h.peerPolicy.on, true, 'policy applied');
  s.bus.emit(T.RZ_OFFER, OFFER, { ws }, ws);
  assert.ok(s.h.view.incoming && s.h.view.incoming.url === OFFER.url, 'offered');
  s.h.shutdown();
});

// ---- a different ws does neither ----
it('a stale ws neither applies policy nor offers', () => {
  const live = { readyState: 1 };
  const stale = { readyState: 1 };
  const s = side({ ws: live });
  s.bus.emit(T.RZ_POLICY, POLICY, { ws: stale }, stale);
  assert.strictEqual(s.h.peerPolicy, null, 'policy not applied');
  s.bus.emit(T.RZ_OFFER, OFFER, { ws: stale }, stale);
  assert.strictEqual(s.h.view.incoming, null, 'not offered');
  s.h.shutdown();
});

// ---- a carried ws with nothing live is dropped (link.current null) ----
it('a carried ws is dropped when nothing is live', () => {
  const stale = { readyState: 1 };
  const s = side(null);
  s.bus.emit(T.RZ_POLICY, POLICY, {}, stale);
  assert.strictEqual(s.h.peerPolicy, null, 'policy not applied');
  s.bus.emit(T.RZ_OFFER, OFFER, {}, stale);
  assert.strictEqual(s.h.view.incoming, null, 'not offered');
  s.h.shutdown();
});

let failed = 0;
for (const [name, fn] of cases) {
  try { fn(); console.log('ok   ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String((e && e.message) || e).split('\n').join('\n     ')); }
}
console.log('rezume-link-socket: ' + (cases.length - failed) + '/' + cases.length + (failed ? ' (failed)' : ' ok'));
process.exit(failed ? 1 : 0);

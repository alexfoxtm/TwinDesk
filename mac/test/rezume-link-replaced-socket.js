// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume's link listener (mac/main.js, svc.loadRezume): only the live primary socket drives
// ReZume. A resume keeps the session's old socket as the fallback, and a newer client replaces
// the old context; both can still deliver a message. Messages the app injects itself carry no
// ws and are still decided by the live context.
// Offline: the callback is sliced out of mac/main.js and run in a vm with a fake peer.
// Run with: node mac/test/rezume-link-replaced-socket.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// REZUME_MAIN points the same checks at a scratch copy (used to prove a removed guard fails).
const main = fs.readFileSync(process.env.REZUME_MAIN || path.join(__dirname, '../main.js'), 'utf8');

// The `on` entry of the link object, as an expression over a `peer` in the vm context.
function loadOn(peer) {
  const from = main.indexOf('svc.loadRezume = () => {');
  const start = main.indexOf('on: (t, fn) => peer.on(', from);
  const end = main.indexOf('send: (m) => peer.sendToClient(m)', start);
  assert.ok(from > 0 && start > from && end > start, 'the ReZume link on callback');
  const slice = main.slice(start, end).replace(/,\s*$/, '');
  const { on } = vm.runInNewContext(`({ ${slice} })`, { peer });
  return on;
}

function fixture(current) {
  const handlers = {};
  const delivered = [];
  const peer = {
    current,
    on(t, fn) { handlers[t] = fn; },
    deliver(m, ctx, ws) { handlers['t:rz.test'](m, ctx, ws); },
  };
  loadOn(peer)('rz.test', (m) => delivered.push(m));
  return { peer, delivered };
}

const liveWs = { name: 'live' };
const fallbackWs = { name: 'fallback' };
const live = { deviceId: 'peer', authed: true, ws: liveWs };
const { peer, delivered } = fixture(live);
const deliver = (m, ctx, ws) => peer.deliver(m, ctx, ws);
const msg = { t: 'rz.test' };

// A context a newer client replaced, delivering from its own socket.
deliver(msg, { deviceId: 'peer', authed: true, ws: {} }, {});
assert.equal(delivered.length, 0, 'a replaced context delivers nothing');

// The live session's own socket.
deliver(msg, live, liveWs);
assert.equal(delivered.length, 1, 'the live primary delivers');

// The old primary kept as the fallback after a resume: same context, not the session's socket.
deliver(msg, live, fallbackWs);
assert.equal(delivered.length, 1, 'the fallback socket delivers nothing');

// An injected message (no ws) for the live context still acts.
deliver(msg, live);
assert.equal(delivered.length, 2, 'a message with no ws for the live context still delivers');

console.log('rezume link replaced socket: ok');

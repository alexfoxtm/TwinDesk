// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/phonehub.js: the Files Move capability belongs to the outbound socket it was advertised on.
// A fallback socket of the same phone cannot advertise it, and a replaced socket withdraws it until
// the new one announces it again.
// Run: node shared/test/phonehub-files-route.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../protocol.js');
const { PhoneHub } = require('../phonehub.js');

const T = P.T;

function fixture() {
  const sent = [];
  const primary = { readyState: 1 };
  const fallback = { readyState: 1 };
  const ctx = { os: P.OS.IOS, name: 'iPhone', authed: true, deviceId: 'iphone', ws: primary };
  const server = Object.assign(new EventEmitter(), {
    current: ctx,
    outbound: () => ctx.ws,
    sendToClient: (m) => sent.push(m),
  });
  const hub = new PhoneHub({ server, getSettings: () => ({ hub: { files: true, media: true } }), save() {} });
  server.emit('client', ctx);
  const state = (files, ws = ctx.ws, c = ctx) => server.emit(`t:${T.HUB_STATE}`,
    { t: T.HUB_STATE, files, media: { perm: 'ok' }, calls: { perm: 'none' }, messages: { perm: 'none' } }, c, ws);
  const move = () => !!(hub.state && hub.state.files && hub.state.files.move);
  return { sent, primary, fallback, ctx, server, hub, state, move };
}

// Only the current outbound socket may advertise Move.
{
  const f = fixture();
  f.ctx.alt = f.fallback;
  f.state({ perm: 'ok', move: true }, f.fallback);
  assert.strictEqual(f.move(), false, 'a fallback socket alone does not advertise Move');
  f.state({ perm: 'ok', move: true }, f.primary);
  assert.strictEqual(f.move(), true, 'the current outbound socket advertises Move');
  f.state({ perm: 'ok', move: false }, f.fallback);
  assert.strictEqual(f.move(), true, 'a fallback arrival is ignored, not allowed to withdraw it');
  f.state({ perm: 'ok', move: false }, f.primary);
  assert.strictEqual(f.move(), false, 'the current socket can withdraw it');
  console.log('  arrival: only the current outbound socket advertises Move');
}

// A different device's state on its own socket is not this phone's.
{
  const f = fixture();
  const other = { os: P.OS.IOS, name: 'iPad', authed: true, deviceId: 'ipad', ws: { readyState: 1 } };
  f.state({ perm: 'ok', move: true }, other.ws, other);
  assert.strictEqual(f.move(), false, 'another device does not advertise Move for this phone');
  console.log('  device: another phone is not the current route');
}

// Replacing the socket invalidates it until the new one says so again.
{
  const f = fixture();
  f.state({ perm: 'ok', move: true });
  assert.strictEqual(f.move(), true);
  f.ctx.ws = { readyState: 1 };
  f.server.emit('transport', f.ctx);
  assert.strictEqual(f.move(), false, 'a replaced socket keeps no Move advertisement');
  f.state({ perm: 'ok', move: true });
  assert.strictEqual(f.move(), true, 'the new socket advertises it again');
  console.log('  replacement: Move is withdrawn until the new socket advertises it');
}

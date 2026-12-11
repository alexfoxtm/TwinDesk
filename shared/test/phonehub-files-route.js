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

function fixture(os = P.OS.IOS) {
  const sent = [];
  const primary = { readyState: 1 };
  const fallback = { readyState: 1 };
  const ctx = { os, name: os === P.OS.ANDROID ? 'Galaxy' : 'iPhone', authed: true, deviceId: os === P.OS.ANDROID ? 'galaxy' : 'iphone', ws: primary };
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

// A resumed session (the iPhone back on Wi-Fi) must hear a fresh policy: the same session sends no
// new hub.state by itself, so Move would stay withdrawn.
{
  const f = fixture();
  f.state({ perm: 'ok', move: true });
  assert.strictEqual(f.move(), true);
  const policies = () => f.sent.filter((m) => m.t === T.HUB_POLICY).length;
  const before = policies();
  f.ctx.ws = { readyState: 1 };
  f.server.emit('transport', f.ctx);
  assert.strictEqual(f.move(), false, 'the replaced socket keeps no Move');
  assert.strictEqual(policies(), before + 1, 'the replacement route is asked for its state again');
}

// A Move that waited in the window/IPC queue is refused when the phone or session it was shown on
// is no longer the one connected, and never reaches a replacement route.
{
  const f = fixture();
  f.state({ perm: 'ok', move: true });
  const moves = () => f.sent.filter((m) => m.t === T.FS_DO && m.a === 'move').length;
  const ask = (phone) => f.hub.ask({ t: T.FS_DO, a: 'move', path: 'Inbox/a.txt', to: 'Docs', ref: 'fs1', ...(phone ? { phone } : {}) });
  assert.strictEqual(ask({ deviceId: 'iphone', session: 1 }), true, 'the shown phone and session take it');
  assert.strictEqual(moves(), 1);
  assert.strictEqual(ask({ deviceId: 'iphone', session: 0 }), false, 'another session is refused');
  assert.strictEqual(moves(), 1);
  f.ctx.ws = { readyState: 1 };
  f.server.emit('transport', f.ctx); // same session, replacement socket: Move withdrawn
  assert.strictEqual(ask({ deviceId: 'iphone', session: 1 }), false, 'a delayed Move cannot follow the replacement route');
  assert.strictEqual(moves(), 1);
}

// Android keeps its flag-free path: no capability is needed, and a legacy Move without a phone
// still goes out.
{
  const f = fixture(P.OS.ANDROID);
  assert.strictEqual(f.hub.ask({ t: T.FS_DO, a: 'move', path: 'Inbox/a.txt', to: 'Docs', ref: 'fs1' }), true, 'Android moves without an advertisement');
  assert.strictEqual(f.sent.filter((m) => m.t === T.FS_DO && m.a === 'move').length, 1);
  assert.strictEqual(f.hub.ask({ t: T.FS_DO, a: 'move', path: 'Inbox/a.txt', to: 'Docs', ref: 'fs2', phone: { deviceId: 'galaxy', session: 0 } }), false, 'a stale phone is refused there too');
}

console.log('  resume: a replacement route is asked again; a delayed Move is refused');

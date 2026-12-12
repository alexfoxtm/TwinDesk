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
  const settings = { hub: { files: true, media: true } };
  const hub = new PhoneHub({ server, getSettings: () => settings, save() {} });
  server.emit('client', ctx);
  const state = (files, ws = ctx.ws, c = ctx) => server.emit(`t:${T.HUB_STATE}`,
    { t: T.HUB_STATE, files, media: { perm: 'ok' }, calls: { perm: 'none' }, messages: { perm: 'none' } }, c, ws);
  const move = () => !!(hub.state && hub.state.files && hub.state.files.move);
  const policies = () => sent.filter((m) => m.t === T.HUB_POLICY).length;
  const moves = () => sent.filter((m) => m.t === T.FS_DO && m.a === 'move');
  return { sent, primary, fallback, ctx, server, hub, state, move, policies, moves, settings };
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

// Each case below runs on its own, so one failure does not hide the rest.
let failed = 0;
function block(name, fn) {
  try { fn(); } catch (e) { failed += 1; console.error(`fail: ${name}: ${e.message}`); }
}

// An iPhone Move must name the phone and session its listing came from; the phone is not forwarded.
block('iphone', () => {
  const f = fixture();
  f.state({ perm: 'ok', move: true });
  assert.strictEqual(f.hub.ask({ t: T.FS_DO, a: 'move', path: 'Inbox/a.txt', to: 'Docs', ref: 'fs1' }), false, 'an iPhone Move names its phone');
  assert.strictEqual(f.moves().length, 0);
  assert.strictEqual(f.hub.ask({ t: T.FS_DO, a: 'move', path: 'Inbox/a.txt', to: 'Docs', ref: 'fs2', phone: { deviceId: 'iphone', session: 1 } }), true, 'the shown phone and session take it');
  assert.strictEqual(f.moves().length, 1);
  assert.ok(!('phone' in f.moves().at(-1)), 'the phone stays off the wire');
  console.log('  iphone: a Move without its phone is refused');
});

// Two route changes before any answer: every newer socket is asked, not only the first.
block('swaps', () => {
  const f = fixture();
  f.state({ perm: 'ok', move: true });
  assert.strictEqual(f.policies(), 1);
  f.ctx.ws = { readyState: 1 };
  f.server.emit('transport', f.ctx);
  assert.strictEqual(f.policies(), 2, 'the first replacement is asked');
  f.ctx.ws = { readyState: 1 };
  f.server.emit('transport', f.ctx);
  assert.strictEqual(f.policies(), 3, 'the final replacement is asked while the first is outstanding');
  assert.strictEqual(f.hub.filesAskedSocket, f.ctx.ws, 'the last ask went to the final socket');
  console.log('  swaps: each newer route is asked');
});

// A late advertisement from a middle socket changes nothing; the final one is believed.
block('late', () => {
  const f = fixture();
  f.state({ perm: 'ok', move: true });
  const p2 = { readyState: 1 };
  f.ctx.ws = p2;
  f.server.emit('transport', f.ctx);
  const p3 = { readyState: 1 };
  f.ctx.ws = p3;
  f.server.emit('transport', f.ctx);
  f.state({ perm: 'ok', move: true }, p2); // the middle socket answers late
  assert.strictEqual(f.move(), false, 'a middle socket cannot re-advertise Move');
  assert.strictEqual(f.hub.ask({ t: T.FS_DO, a: 'move', path: 'Inbox/a.txt', to: 'Docs', ref: 'fs1', phone: { deviceId: 'iphone', session: 1 } }), false, 'Move is still refused');
  f.state({ perm: 'ok', move: true }, p3);
  assert.strictEqual(f.move(), true, 'the final socket advertises Move');
  assert.strictEqual(f.hub.filesMoveSocket, p3);
  assert.strictEqual(f.hub.ask({ t: T.FS_DO, a: 'move', path: 'Inbox/a.txt', to: 'Docs', ref: 'fs2', phone: { deviceId: 'iphone', session: 1 } }), true, 'then it is dispatched');
  console.log('  late: a middle socket is ignored, the final one is believed');
});

// The first connection never answered: a replacement is still asked.
block('unanswered', () => {
  const f = fixture();
  assert.strictEqual(f.policies(), 1);
  f.ctx.ws = { readyState: 1 };
  f.server.emit('transport', f.ctx);
  assert.strictEqual(f.policies(), 2, 'the replacement is asked even when the first never answered');
  console.log('  unanswered: the replacement is asked');
});

// An unchanged socket is not asked again, a Galaxy is asked nothing extra, and Files off stops it.
block('quiet', () => {
  const same = fixture();
  same.state({ perm: 'ok', move: true });
  const before = same.policies();
  same.server.emit('transport', same.ctx);
  assert.strictEqual(same.policies(), before, 'the same socket is not asked again');

  const galaxy = fixture(P.OS.ANDROID);
  const galaxyBefore = galaxy.policies();
  galaxy.ctx.ws = { readyState: 1 };
  galaxy.server.emit('transport', galaxy.ctx);
  galaxy.ctx.ws = { readyState: 1 };
  galaxy.server.emit('transport', galaxy.ctx);
  assert.strictEqual(galaxy.policies(), galaxyBefore, 'a Galaxy is asked nothing extra');

  const off = fixture();
  off.settings.hub.files = false;
  const offBefore = off.policies();
  off.ctx.ws = { readyState: 1 };
  off.server.emit('transport', off.ctx);
  assert.strictEqual(off.policies(), offBefore, 'Files off: no policy');
  assert.strictEqual(off.hub.ask({ t: T.FS_DO, a: 'move', path: 'Inbox/a.txt', to: 'Docs', ref: 'fs1' }), false, 'and no Move');
  console.log('  quiet: unchanged, Galaxy and Files off ask nothing extra');
});

// A Files answer is attributed to the authenticated phone and session that sent it, and one from
// a replaced socket is dropped: the page can then take a listing only for the owner it asked.
block('listing', () => {
  const f = fixture();
  const got = [];
  f.hub.on('data', (m) => got.push(m));
  const list = (ws = f.ctx.ws) => f.server.emit(`t:${T.FS_LIST}`, { t: T.FS_LIST, path: '', items: [{ name: 'a.txt', dir: false }] }, f.ctx, ws);
  list();
  assert.strictEqual(got.length, 1);
  assert.deepStrictEqual(got.at(-1).phone, { deviceId: 'iphone', session: 1 }, 'a listing carries its phone and session');
  f.server.emit(`t:${T.FS_DONE}`, { t: T.FS_DONE, ok: true, path: '' }, f.ctx, f.ctx.ws);
  assert.deepStrictEqual(got.at(-1).phone, { deviceId: 'iphone', session: 1 }, 'a done carries them too');
  f.server.emit('client', f.ctx); // a new session
  list();
  assert.deepStrictEqual(got.at(-1).phone, { deviceId: 'iphone', session: 2 }, 'the stamp is the current session');
  const old = f.ctx.ws;
  f.ctx.alt = old;
  f.ctx.ws = { readyState: 1 };
  f.server.emit('transport', f.ctx);
  const n = got.length;
  list(old);
  assert.strictEqual(got.length, n, 'a reply from the replaced socket is dropped');
  list(f.ctx.ws);
  assert.strictEqual(got.length, n + 1, 'the current socket’s reply goes on');
  console.log('  listing: the phone and session are stamped, and a replaced socket is dropped');
});

// A listing answer is bound to the hub generation that asked for it: the phone echoes the ask's
// ref, and an answer for a generation this hub has left is dropped even when the socket survived
// (Mesh reselects a still-connected phone). An older phone echoes nothing and keeps the old stamp.
block('generation', () => {
  const f = fixture();
  const got = [];
  f.hub.on('data', (m) => got.push(m));
  const askList = () => { f.hub.ask({ t: T.FS_LIST, path: '' }); return f.sent.filter((m) => m.t === T.FS_LIST).at(-1); };
  const answer = (ref) => f.server.emit(`t:${T.FS_LIST}`,
    { t: T.FS_LIST, path: '', items: [{ name: 'a.txt', dir: false }], ...(ref ? { ref } : {}) }, f.ctx, f.ctx.ws);
  const first = askList();
  assert.ok(typeof first.ref === 'string' && first.ref, 'a listing ask names itself');
  answer(first.ref);
  assert.deepStrictEqual(got.at(-1).phone, { deviceId: 'iphone', session: 1 }, 'the answer carries the asking session');
  f.server.emit('client', f.ctx); // a new hub generation on the same socket
  const n = got.length;
  answer(first.ref);
  assert.strictEqual(got.length, n, 'the earlier generation’s answer is dropped on a surviving socket');
  answer('not-a-ref');
  assert.strictEqual(got.length, n, 'an answer to no ask is dropped');
  const second = askList();
  assert.notStrictEqual(second.ref, first.ref, 'the next ask has its own ref');
  answer(second.ref);
  assert.deepStrictEqual(got.at(-1).phone, { deviceId: 'iphone', session: 2 }, 'the current ask is taken');
  answer('');
  assert.deepStrictEqual(got.at(-1).phone, { deviceId: 'iphone', session: 2 }, 'a ref-less answer keeps the old stamp');
  console.log('  generation: a listing answer follows its ask, not the socket');
});

if (failed) process.exitCode = 1;

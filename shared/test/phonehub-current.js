// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// PhoneHub's replies to the window: fs.list and fs.done reach it only from the phone
// connected now, on the connection it is on now, and only while a socket-backed route has
// a live outbound socket. Media keeps its own rule and its own annotation. A fake event
// emitter and stand-in sockets: no socket, phone, Electron or UI.
// Run: node shared/test/phonehub-current.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../protocol.js');
const { PhoneHub } = require('../phonehub.js');

const T = P.T;
const sock = () => ({ readyState: 1 });
const phoneOf = (ws, deviceId = 'phone-1') => ({ deviceId, name: 'Pixel', os: P.OS.ANDROID, authed: true, ws });

function setup({ outbound = false, calls = false } = {}) {
  const server = new EventEmitter();
  const sent = [];
  server.sendToClient = (m) => sent.push(m);
  const ws = sock();
  const phone = phoneOf(ws);
  server.current = phone;
  // Mesh's Peer has outbound(ctx); a Direct link may not.
  if (outbound) server.outbound = (ctx) => (ctx === server.current ? ctx.ws : null);
  const settings = { hub: { files: true, media: true, calls, messages: false } };
  const hub = new PhoneHub({ server, getSettings: () => settings, save() {} });
  const data = [];
  hub.on('data', (m) => data.push(m));
  hub.started();
  const from = (m, ctx, ws) => server.emit(`t:${m.t}`, m, ctx, ws);
  return { server, hub, phone, ws, data, sent, from };
}

// ---- the main case: the phone connected now, on its live socket ----
function main() {
  for (const outbound of [false, true]) {
    const f = setup({ outbound });
    const list = { t: T.FS_LIST, path: '', items: [{ name: 'a.txt', dir: false }] };
    f.from(list, f.phone, f.ws);
    assert.deepEqual(f.data.at(-1), list, 'a current listing reaches the window unchanged');
    const done = { t: T.FS_DONE, ok: true, path: '' };
    f.from(done, f.phone, f.ws);
    assert.deepEqual(f.data.at(-1), done, 'a current completion reaches the window unchanged');

    // A Mesh route hands a fresh view of the same session carrying the same socket.
    f.from({ t: T.FS_LIST, path: 'Docs', items: [] }, { ...f.phone }, f.ws);
    assert.deepEqual(f.data.at(-1), { t: T.FS_LIST, path: 'Docs', items: [] }, 'a fresh view of the same socket is current');

    // Media keeps its annotation on a current reply.
    f.from({ t: T.MEDIA_LIST, kind: 'all', items: [] }, f.phone, f.ws);
    assert.deepEqual(f.data.at(-1), { t: T.MEDIA_LIST, kind: 'all', items: [], phone: { deviceId: f.phone.deviceId, session: f.hub.view.session } },
      'a current media reply is still annotated for the page');
  }
}

// ---- the failure case: a socket the phone has replaced, another phone, or no phone ----
function failure() {
  for (const outbound of [false, true]) {
    const f = setup({ outbound });
    const old = f.phone;
    const oldWs = f.ws;
    const newWs = sock();
    const replacement = phoneOf(newWs);
    f.server.current = replacement;
    f.server.emit('client', replacement);

    const before = f.data.length;
    f.from({ t: T.FS_LIST, path: '', items: [{ name: 'old.txt' }] }, old, oldWs);
    f.from({ t: T.FS_DONE, ok: true, path: '' }, old, oldWs);
    assert.equal(f.data.length, before, 'a listing and completion from the replaced socket reach nothing');
    f.from({ t: T.MEDIA_LIST, items: [] }, old, oldWs);
    assert.equal(f.data.length, before, 'media drops the retired socket the same way');

    f.from({ t: T.FS_LIST, path: '', items: [] }, replacement, newWs);
    assert.equal(f.data.length, before + 1, 'the replacement phone itself is heard');

    const other = phoneOf(sock(), 'phone-2');
    f.from({ t: T.FS_DONE, ok: true }, other, other.ws);
    assert.equal(f.data.length, before + 1, 'another phone reaches nothing');

    f.server.current = null;
    f.from({ t: T.FS_LIST, path: '', items: [] }, replacement, newWs);
    assert.equal(f.data.length, before + 1, 'with no phone nothing reaches the window');
  }
}

// ---- a released or closing connection: a socket-backed route has no live outbound ----
function closing() {
  for (const why of ['a closing socket', 'a null outbound', 'a released session']) {
    const f = setup({ outbound: true });
    if (why === 'a closing socket') f.ws.readyState = 2; // CLOSING: close() has begun
    if (why === 'a released session') f.phone.released = true;
    // What the routes return: the socket while it is live, else null.
    f.server.outbound = (ctx) => (ctx === f.server.current && ctx.released !== true && ctx.ws.readyState === 1 && ctx.ws.released !== true ? ctx.ws : null);
    if (why === 'a null outbound') f.server.outbound = () => null;

    const before = f.data.length;
    f.from({ t: T.FS_LIST, path: '', items: [{ name: 'late.txt' }] }, f.phone, f.ws);
    f.from({ t: T.FS_DONE, ok: true, path: '' }, f.phone, f.ws);
    assert.equal(f.data.length, before, `a listing and completion with ${why} reach nothing`);

    // Photos keeps the rule it had; only Files gained the live check.
    f.from({ t: T.MEDIA_LIST, items: [] }, f.phone, f.ws);
    assert.equal(f.data.length, before + 1, `Photos still hears the current phone with ${why}`);
  }
}

// ---- a truly socketless link: no outbound() at all, the session itself is the address ----
function socketless() {
  const f = setup({ outbound: false });
  const bare = { deviceId: 'phone-3', name: 'Pixel', os: P.OS.ANDROID, authed: true }; // no socket
  f.server.current = bare;
  const list = { t: T.FS_LIST, path: '', items: [] };
  f.from(list, bare);
  assert.deepEqual(f.data.at(-1), list, "a socketless link still delivers its session's own reply");
}

// ---- a call state: only the phone connected now, on its current socket, is shown ----
function calls() {
  for (const outbound of [false, true]) {
    const f = setup({ outbound, calls: true });
    const old = f.phone;
    const oldWs = f.ws;
    const newWs = sock();
    const replacement = phoneOf(newWs);
    f.server.current = replacement;
    f.server.emit('client', replacement);

    f.from({ t: T.CALL_STATE, state: 'ringing', number: '555-0100' }, old, oldWs);
    assert.equal(f.hub.call, null, 'a call state from the replaced socket is not shown');
    const other = phoneOf(sock(), 'phone-2');
    f.from({ t: T.CALL_STATE, state: 'ringing', number: '555-0111' }, other, other.ws);
    assert.equal(f.hub.call, null, "another phone's call state is not shown");
    f.from({ t: T.CALL_STATE, state: 'ringing', number: '555-0199' }, replacement, newWs);
    assert.equal(f.hub.call && f.hub.call.number, '555-0199', "the replacement phone's own call state is shown");

    // The same socket can still change Calls, the window's phone state, and the call replies.
    f.from({ t: T.HUB_SET, what: 'calls', on: false }, old, oldWs);
    assert.equal(f.hub.settings.calls, true, 'a replaced socket does not turn Calls off');
    f.from({ t: T.HUB_SET, what: 'calls', on: false }, other, other.ws);
    assert.equal(f.hub.settings.calls, true, 'another phone does not turn Calls off');
    let unpaired = 0;
    f.hub.audio = { unpair() { unpaired++; }, phone() {}, stop() {} };
    f.from({ t: T.HUB_STATE, calls: { perm: 'ok', sims: [{ id: 'sim-a', label: 'A' }] }, bt: {} }, replacement, newWs);
    f.from({ t: T.HUB_STATE, calls: { perm: 'none', sims: [{ id: 'sim-stale', label: 'S' }] }, bt: { forget: true } }, old, oldWs);
    assert.equal(f.hub.state && f.hub.state.calls.perm, 'ok', 'a replaced socket does not replace the window\'s call permission');
    assert.deepEqual(f.hub.state.calls.sims.map((s) => s.id), ['sim-a'], 'a replaced socket does not replace the SIMs');
    assert.equal(unpaired, 0, 'a replaced socket does not unpair call audio');
    const beforeReplies = f.data.length;
    f.from({ t: T.CALL_LOG, items: [{ number: '555-0100' }] }, old, oldWs);
    f.from({ t: T.CALL_DONE, ok: true }, old, oldWs);
    f.from({ t: T.CONTACTS, items: [{ name: 'Old' }] }, other, other.ws);
    assert.equal(f.data.length, beforeReplies, 'a replaced socket\'s call log, finished call and contacts reach nothing');
    f.from({ t: T.CALL_LOG, items: [{ number: '555-0199' }] }, replacement, newWs);
    assert.equal(f.data.length, beforeReplies + 1, "the replacement phone's own call log is shown");
    f.from({ t: T.HUB_SET, what: 'calls', on: false }, replacement, newWs);
    assert.equal(f.hub.settings.calls, false, 'the replacement phone can still turn Calls off');
  }
}

// ---- a Bluetooth unpair: only the phone connected now, on its current socket, may do it ----
function btUnpair() {
  for (const outbound of [false, true]) {
    const f = setup({ outbound, calls: true });
    const old = f.phone;
    const oldWs = f.ws;
    const newWs = sock();
    const replacement = phoneOf(newWs);
    f.server.current = replacement;
    f.server.emit('client', replacement);
    let unpaired = 0;
    f.hub.audio = { unpair() { unpaired++; }, phone() {}, stop() {}, view: { address: '' } };
    f.hub.btSettings = () => {};
    f.from({ t: T.HUB_BT, unpair: true }, old, oldWs);
    assert.equal(unpaired, 0, 'a replaced socket does not unpair call audio');
    const other = phoneOf(sock(), 'phone-2');
    f.from({ t: T.HUB_BT, unpair: true }, other, other.ws);
    assert.equal(unpaired, 0, "another phone does not unpair call audio");
    f.from({ t: T.HUB_BT, unpair: true }, replacement, newWs);
    assert.equal(unpaired, 1, "the replacement phone's own unpair still runs");
    clearInterval(f.hub.pairTimer);
  }
  // A socketless link's own session still unpairs; another phone's does not.
  const f = setup({ outbound: false });
  const bare = { deviceId: 'phone-3', name: 'Pixel', os: P.OS.ANDROID, authed: true };
  f.server.current = bare;
  let unpaired = 0;
  f.hub.audio = { unpair() { unpaired++; }, phone() {}, stop() {}, view: { address: '' } };
  f.hub.btSettings = () => {};
  const stranger = { deviceId: 'phone-4', name: 'Other', os: P.OS.ANDROID, authed: true };
  f.from({ t: T.HUB_BT, unpair: true }, stranger);
  assert.equal(unpaired, 0, "a socketless link ignores another phone's unpair");
  f.from({ t: T.HUB_BT, unpair: true }, bare);
  assert.equal(unpaired, 1, "a socketless link's own unpair still runs");
  clearInterval(f.hub.pairTimer);
}

// ---- a folder offer or share switch: only the phone connected now, on its current socket ----
function share() {
  const fake = () => ({
    offers: [], served: [], hosts: 0,
    started() {}, stopped() {},
    onOffer(m) { this.offers.push(m); },
    host() { this.hosts++; },
    act(a, r) { this.served.push([a, r]); },
  });
  const offer = { t: T.SHARE_OFFER, on: true, port: 1234, secret: 'a'.repeat(16), name: 'Pixel' };
  for (const outbound of [false, true]) {
    const f = setup({ outbound });
    const s = fake();
    f.hub.share = s;
    const old = f.phone;
    const oldWs = f.ws;
    const newWs = sock();
    const replacement = phoneOf(newWs);
    f.server.current = replacement;
    f.server.emit('client', replacement);

    f.from(offer, old, oldWs);
    f.from({ t: T.SHARE_SET, serve: true }, old, oldWs);
    assert.equal(s.offers.length, 0, 'a replaced socket does not offer a folder');
    assert.equal(s.hosts, 0, 'a replaced socket does not host a folder');
    assert.equal(s.served.length, 0, 'a replaced socket does not turn serve on');

    const other = phoneOf(sock(), 'phone-2');
    f.from(offer, other, other.ws);
    f.from({ t: T.SHARE_SET, serve: true }, other, other.ws);
    assert.equal(s.offers.length, 0, 'another phone does not offer a folder');
    assert.equal(s.hosts, 0, 'another phone does not host a folder');
    assert.equal(s.served.length, 0, 'another phone does not turn serve on');

    f.from(offer, replacement, newWs);
    assert.deepEqual(s.offers.at(-1), offer, "the replacement phone's own offer is passed on");
    assert.equal(s.hosts, 1, "the replacement phone's own offer hosts the folder");
    f.from({ t: T.SHARE_SET, serve: true }, replacement, newWs);
    assert.deepEqual(s.served.at(-1), ['serve', { on: true }], "the replacement phone's own switch turns serve on");
  }

  // A truly socketless link: its own session still offers and switches; another phone does not.
  const f = setup({ outbound: false });
  const s = fake();
  f.hub.share = s;
  const bare = { deviceId: 'phone-3', name: 'Pixel', os: P.OS.ANDROID, authed: true };
  f.server.current = bare;
  const stranger = { deviceId: 'phone-4', name: 'Other', os: P.OS.ANDROID, authed: true };
  f.from(offer, stranger);
  f.from({ t: T.SHARE_SET, serve: true }, stranger);
  assert.equal(s.offers.length + s.served.length + s.hosts, 0, "a socketless link ignores another phone's offer and switch");
  f.from(offer, bare);
  f.from({ t: T.SHARE_SET, serve: true }, bare);
  assert.equal(s.offers.length, 1, "a socketless link's own offer is passed on");
  assert.equal(s.hosts, 1, "a socketless link's own offer hosts the folder");
  assert.deepEqual(s.served.at(-1), ['serve', { on: true }], "a socketless link's own switch turns serve on");
}

// A link with no socket still accepts its own session's switch, and nobody else's.
function socketlessSwitch() {
  const f = setup({ outbound: false, calls: true });
  const bare = { deviceId: 'phone-3', name: 'Pixel', os: P.OS.ANDROID, authed: true };
  f.server.current = bare;
  f.from({ t: T.HUB_SET, what: 'calls', on: false }, bare);
  assert.equal(f.hub.settings.calls, false, "a socketless link's own switch still applies");
  f.hub.settings.calls = true;
  const stranger = { deviceId: 'phone-4', name: 'Other', os: P.OS.ANDROID, authed: true };
  f.from({ t: T.HUB_SET, what: 'calls', on: false }, stranger);
  assert.equal(f.hub.settings.calls, true, 'a socketless link ignores another phone\'s switch');
}

main();
failure();
closing();
socketless();
calls();
btUnpair();
socketlessSwitch();
share();
console.log('phonehub replies: the current phone and socket are delivered; a replaced socket, another phone, no phone and a released or closing connection are dropped; a call state follows the same rule; a replaced socket cannot turn Calls off, replace the window state, or deliver a call reply; a Bluetooth unpair from a replaced socket or another phone does not unpair call audio, while the phone connected now can; a folder offer or share switch from a replaced socket or another phone neither offers, hosts nor turns serve on, while the phone connected now can; Photos and a socketless link keep their rules');

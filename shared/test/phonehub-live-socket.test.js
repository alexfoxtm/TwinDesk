// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A message that carries a socket the phone has since replaced changes nothing in PhoneHub:
// hub.state, hub.set, hub.bt, call.state, share.offer, share.set, media.new and Photo backup's
// answers (media.index, media.has, media.backup, media.changed) are ignored when the carried
// socket is not the live phone's. A listener called without a socket (an in-process caller)
// keeps its old body. A fake event emitter and stand-in sockets: no socket, phone, Electron or UI.
// Run: node shared/test/phonehub-live-socket.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../protocol.js');
const { PhoneHub } = require('../phonehub.js');

const T = P.T;
const sock = () => ({ readyState: 1 });
const phoneOf = (ws, deviceId = 'phone-1') => ({ deviceId, name: 'Pixel', os: P.OS.ANDROID, authed: true, ws });

function setup() {
  const server = new EventEmitter();
  server.sendToClient = () => {};
  const ws = sock();
  const phone = phoneOf(ws);
  server.current = phone;
  const settings = { hub: { calls: true, messages: true, media: true, files: true, mediaAlerts: true } };
  const alerts = [];
  const hub = new PhoneHub({ server, getSettings: () => settings, save() {}, mediaAlert: (a) => alerts.push(a) });
  hub.started();
  const from = (m, ctx, socket) => server.emit(`t:${m.t}`, m, ctx, socket);
  return { server, hub, settings, alerts, phone, ws, from };
}

// The phone reconnects: a new session object carries a new socket. The old pair still delivers
// its late messages on the old socket.
function replace(f) {
  const oldPhone = f.phone, oldWs = f.ws;
  const newWs = sock();
  const newPhone = phoneOf(newWs);
  f.server.current = newPhone;
  return { oldPhone, oldWs, newPhone, newWs };
}

// ---- hub.state: no state, no unpair, no backup pass from a replaced socket ----
function state() {
  const f = setup();
  const { oldPhone, oldWs, newPhone, newWs } = replace(f);
  let kicks = 0, unpairs = 0;
  f.hub.backup = { kick: () => { kicks++; } };
  f.hub.audio = { phone() {}, unpair: () => { unpairs++; } };
  const emit = (m, ctx, ws) => f.from({ t: T.HUB_STATE, ...m }, ctx, ws);

  emit({ messages: { perm: 'ok' }, media: { perm: 'ok', alerts: true } }, newPhone, newWs);
  assert.equal(f.hub.view.perm.messages.perm, 'ok', 'the live socket sets the state');
  assert.equal(kicks, 1, 'and starts a backup pass');

  emit({ messages: { perm: 'none' }, bt: { forget: true } }, oldPhone, oldWs);
  assert.equal(f.hub.view.perm.messages.perm, 'ok', 'a state from the replaced socket changes nothing');
  assert.equal(kicks, 1, 'and starts no backup pass');
  assert.equal(unpairs, 0, 'and does not unpair');

  emit({ messages: { perm: 'partial' } }, newPhone, null);
  assert.equal(f.hub.view.perm.messages.perm, 'partial', 'a state with no socket runs as before');
}

// ---- hub.set: a switch from a replaced socket is not kept ----
function set() {
  const f = setup();
  const { oldPhone, oldWs, newPhone, newWs } = replace(f);
  const emit = (m, ctx, ws) => f.from({ t: T.HUB_SET, ...m }, ctx, ws);

  emit({ what: 'messages', on: false }, newPhone, newWs);
  assert.equal(f.settings.hub.messages, false, 'the live socket sets the switch');
  emit({ what: 'messages', on: true }, oldPhone, oldWs);
  assert.equal(f.settings.hub.messages, false, 'a switch from the replaced socket changes nothing');
  emit({ what: 'messages', on: true }, newPhone, null);
  assert.equal(f.settings.hub.messages, true, 'a switch with no socket runs as before');
}

// ---- hub.bt: Forget from a replaced socket is not acted on ----
function bt() {
  const f = setup();
  const { oldPhone, oldWs, newPhone, newWs } = replace(f);
  let unasked = 0;
  f.hub.on('unasked', () => { unasked++; });
  const emit = (ctx, ws) => f.from({ t: T.HUB_BT, unpair: true }, ctx, ws);

  emit(newPhone, newWs);
  assert.equal(unasked, 1, 'the live socket forgets');
  emit(oldPhone, oldWs);
  assert.equal(unasked, 1, 'Forget from the replaced socket changes nothing');
  emit(newPhone);
  assert.equal(unasked, 2, 'Forget with no socket runs as before');
}

// ---- call.state: a call from a replaced socket is not shown ----
function call() {
  const f = setup();
  const { oldPhone, oldWs, newPhone, newWs } = replace(f);
  const emit = (number, ctx, ws) => f.from({ t: T.CALL_STATE, state: 'ringing', number, dir: 'in' }, ctx, ws);

  emit('111', newPhone, newWs);
  assert.equal(f.hub.view.call.number, '111', 'the live socket shows the call');
  emit('999', oldPhone, oldWs);
  assert.equal(f.hub.view.call.number, '111', 'a call from the replaced socket changes nothing');
  emit('222', newPhone);
  assert.equal(f.hub.view.call.number, '222', 'a call with no socket runs as before');
}

// ---- share.offer and share.set: a replaced socket neither offers nor switches ----
function share() {
  const f = setup();
  const { oldPhone, oldWs, newPhone, newWs } = replace(f);
  const seen = { offer: 0, host: 0, serve: [] };
  f.hub.share = { onOffer: () => seen.offer++, host: () => seen.host++, act: (a, o) => seen.serve.push([a, o]) };

  const offer = (ctx, ws) => f.from({ t: T.SHARE_OFFER, from: 'phone' }, ctx, ws);
  offer(newPhone, newWs);
  assert.deepEqual([seen.offer, seen.host], [1, 1], 'the live socket offers');
  offer(oldPhone, oldWs);
  assert.deepEqual([seen.offer, seen.host], [1, 1], 'an offer from the replaced socket changes nothing');
  offer(newPhone);
  assert.deepEqual([seen.offer, seen.host], [2, 2], 'an offer with no socket runs as before');

  const serve = (on, ctx, ws) => f.from({ t: T.SHARE_SET, serve: on }, ctx, ws);
  serve(true, newPhone, newWs);
  assert.deepEqual(seen.serve, [['serve', { on: true }]], 'the live socket switches sharing');
  serve(false, oldPhone, oldWs);
  assert.deepEqual(seen.serve, [['serve', { on: true }]], 'a switch from the replaced socket changes nothing');
  serve(false, newPhone);
  assert.deepEqual(seen.serve, [['serve', { on: true }], ['serve', { on: false }]], 'a switch with no socket runs as before');
}

// ---- media.new: no new-photo notification from a replaced socket ----
function mediaNew() {
  const f = setup();
  const { oldPhone, oldWs, newPhone, newWs } = replace(f);
  f.from({ t: T.HUB_STATE, media: { perm: 'ok', alerts: true } }, newPhone, newWs);
  const emit = (ctx, ws) => f.from({ t: T.MEDIA_NEW, photos: 2, videos: 0 }, ctx, ws);

  emit(newPhone, newWs);
  assert.equal(f.alerts.length, 1, 'the live socket alerts');
  // A view with no socket of its own, carried on the replaced socket: the old body would take it.
  emit({ ...oldPhone, ws: undefined }, oldWs);
  assert.equal(f.alerts.length, 1, 'media.new from the replaced socket changes nothing');
  emit(newPhone);
  assert.equal(f.alerts.length, 2, 'media.new with no socket runs as before');
}

// ---- Photo backup's answers: only the live socket reaches the backup ----
function backupAnswers() {
  const f = setup();
  const { oldPhone, oldWs, newPhone, newWs } = replace(f);
  const got = [];
  f.hub.backup = { onAnswer: (m) => got.push(m) };
  for (const t of [T.MEDIA_INDEX, T.MEDIA_HAS, T.MEDIA_BACKUP, T.MEDIA_CHANGED]) {
    const emit = (ctx, ws) => f.from({ t }, ctx, ws);
    emit(newPhone, newWs);
    assert.equal(got.length, 1, `${t} from the live socket is heard`);
    emit(oldPhone, oldWs);
    assert.equal(got.length, 1, `${t} from the replaced socket changes nothing`);
    emit(newPhone, null);
    assert.equal(got.length, 2, `${t} with no socket runs as before`);
    got.length = 0;
  }
}

state();
set();
bt();
call();
share();
mediaNew();
backupAnswers();
console.log('phonehub live socket: hub.state, hub.set, hub.bt, call.state, share.offer, share.set, media.new and Photo backup\'s answers act only on the live phone\'s socket; a listener with no socket keeps its old body');

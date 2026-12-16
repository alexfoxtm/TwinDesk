// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/notifs.js in Direct mode: a message from a socket that is no longer the live session
// must change nothing. A replaced socket's notif.policy must not change what the peer
// accepts, and its notif must not be kept or shown. The live session's own messages still
// apply, on its primary socket and on the one it moved to.
// Synthetic contexts and a stub server, Electron stubbed: no device and no real notification.
// Run: node mac/test/notif-replaced-socket.js
'use strict';

const assert = require('assert');
const Module = require('module');
const { EventEmitter } = require('events');

const shown = [];
class FakeNotification extends EventEmitter {
  static isSupported() { return true; }
  constructor(opts) { super(); this.opts = opts; shown.push(this); }
  show() {}
  close() { this.emit('close'); }
}
const electronStub = {
  Notification: FakeNotification,
  nativeImage: {},
  globalShortcut: { register: () => true, unregister: () => {} },
  app: { getLocale: () => 'en' },
};
const load = Module._load;
Module._load = function (id, ...args) { return id === 'electron' ? electronStub : load.call(this, id, ...args); };
const P = require('../../shared/protocol.js');
const { Notifs } = require('../notifs.js');
Module._load = load;

const T = P.T;
const socket = () => ({ readyState: 1, OPEN: 1 });
const context = (name, deviceId = 'phone', ws = socket()) =>
  ({ name, deviceId, pairId: 'pair-1', authed: true, os: P.OS.ANDROID, ws });

function fixture() {
  shown.length = 0;
  const server = Object.assign(new EventEmitter(), {
    current: null,
    sent: [],
    sendToClient(m) { this.sent.push(m); return true; },
  });
  server.outbound = (ctx) => (ctx && ctx.ws) || null;
  const helper = Object.assign(new EventEmitter(), { running: false, request: () => Promise.resolve({}) });
  const settings = { notifs: { receive: true, send: true, otpCopy: false, style: 'system' }, hub: {}, ui: { language: 'en' } };
  const notifs = new Notifs({ server, helper, getSettings: () => settings, saveSettings: () => {} });
  return { server, helper, settings, notifs };
}

// A is live, then B replaces it. Same device id on purpose: only the session and its socket
// tell them apart (mac/server.js authenticate marks the taken-over context released).
function replaced() {
  const f = fixture();
  const A = context('A');
  f.server.current = A;
  f.notifs.peerAccepts = true;
  const B = context('B');
  A.released = true;
  f.server.current = B;
  return { ...f, A, B };
}

const policy = (server, m, ctx, ws) => server.emit(`t:${T.NOTIF_POLICY}`, m, ctx, ws);
const post = (server, m, ctx, ws) => server.emit(`t:${T.NOTIF}`, m, ctx, ws);

// A replaced socket cannot change what the peer accepts.
{
  const { server, notifs, A } = replaced();
  policy(server, { accept: false }, A, A.ws);
  assert.strictEqual(notifs.peerAccepts, true, 'a replaced socket does not change the peer’s policy');
  policy(server, { accept: false }, A, A.ws);
  assert.strictEqual(notifs.peerAccepts, true, 'not even when it says it twice');
}

// A replaced socket cannot show a notification or keep its row.
{
  const { server, notifs, A } = replaced();
  post(server, { id: 'n1', app: 'mail', title: 'Late' }, A, A.ws);
  assert.strictEqual(notifs.history, undefined, 'a replaced socket keeps no row');
  assert.strictEqual(shown.length, 0, 'and shows no notification');
}

// The live session still applies, on its primary socket and on the one it moved to.
{
  const { server, notifs, B } = replaced();
  B.alt = socket(); // the session moved: same session, another path
  policy(server, { accept: false }, B, B.ws);
  assert.strictEqual(notifs.peerAccepts, false, 'the live session’s policy applies');
  policy(server, { accept: true }, B, B.alt);
  assert.strictEqual(notifs.peerAccepts, true, 'also on its promoted socket');
  post(server, { id: 'live', app: 'mail', title: 'Live' }, B, B.ws);
  assert.strictEqual(notifs.history.length, 1, 'the live session’s notification is kept');
  assert.strictEqual(shown.length, 1, 'and shown');
}

// A late post does not replace the live row or close its toast.
{
  const { server, notifs, A, B } = replaced();
  post(server, { id: 'same', app: 'mail', title: 'Live' }, B, B.ws);
  const liveToast = shown[shown.length - 1];
  post(server, { id: 'same', app: 'mail', title: 'Late' }, A, A.ws);
  assert.strictEqual(notifs.history.length, 1, 'one row');
  assert.strictEqual(notifs.history[0].title, 'Live', 'the late post does not replace the live row');
  assert.strictEqual(shown.length, 1, 'nor show a second notification');
  assert.ok(notifs.live.includes(liveToast), 'nor close the live toast');
}

console.log('notif replaced socket: ok');

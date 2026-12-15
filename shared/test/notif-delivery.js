// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A post or notif.gone from a delivery context that is no longer the live session never
// touches the live one: no row replaced, no toast shown or closed, no code copied, no
// button or Reply routed. The same phone and pairing after a reconnect are not enough.
// An injected message (no socket), the session's fallback socket and a guest link stay.
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');

// Stub Electron before loading the Mac notifs module.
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
  ipcMain: { handle() {}, on() {} },
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1000, height: 800 } }) },
  nativeTheme: {},
};
const load = Module._load;
Module._load = function (id, ...args) { return id === 'electron' ? electronStub : load.call(this, id, ...args); };

const T = require('../../shared/protocol.js').T;

function fixture() {
  shown.length = 0;
  const server = new EventEmitter();
  const sent = [];
  const copied = [];
  let ctx = { deviceId: 'phone', pairId: 'pair-1' };
  let sock = {};
  server.current = ctx;
  server.outbound = () => sock;
  server.sendToClient = (m) => { sent.push(m); return true; };
  const helper = new EventEmitter();
  helper.running = false;
  helper.request = () => Promise.resolve({});
  const settings = { notifs: { receive: true, otpCopy: true }, hub: {}, ui: { language: 'en' } };
  const { Notifs } = require('../../mac/notifs.js');
  const notifs = new Notifs({ server, helper, getSettings: () => settings, saveSettings: () => {} });
  notifs.copyOtp = (code) => { copied.push(code); return true; };
  const post = (m, at) => {
    const where = at || { ctx, sock };
    server.emit(`t:${T.NOTIF}`, m, where.ctx, where.sock);
  };
  const gone = (id, at) => {
    const where = at || { ctx, sock };
    server.emit('t:notif.gone', { id }, where.ctx, where.sock);
  };
  const reconnect = (next = { deviceId: 'phone', pairId: 'pair-1' }, nextSock = {}) => {
    ctx = next;
    sock = nextSock;
    server.current = ctx;
    return { ctx, sock };
  };
  const toast = () => shown[shown.length - 1];
  const row = (id) => notifs.history.find((h) => h.id === id);
  const live = (n) => notifs.live.includes(n);
  return { server, notifs, sent, copied, post, gone, reconnect, toast, row, live, settings, get ctx() { return ctx; }, get sock() { return sock; } };
}

function main() {
  // A reconnect of the same phone and pairing retires the old context: its delayed post and
  // gone must not replace the new row, show or close the new toast, copy its code or route.
  {
    const f = fixture();
    f.post({ id: 'n1', app: 'mail', title: 'New', body: 'Your code is 111111', actions: ['Read'] });
    assert.strictEqual(f.row('n1').title, 'New', 'the first post is the row');
    const old = { ctx: f.ctx, sock: f.sock };
    f.reconnect({ deviceId: 'phone', pairId: 'pair-1' }, {});
    f.post({ id: 'n1', app: 'mail', title: 'Newer', body: 'Your code is 222222', actions: ['Read'] });
    const freshRow = f.row('n1');
    const freshToast = f.toast();
    assert.strictEqual(freshRow.title, 'Newer', 'the live session replaces the row');
    const shownBefore = shown.length;
    const copiedBefore = f.copied.length;

    f.post({ id: 'n1', app: 'mail', title: 'Old', body: 'Your code is 333333', actions: ['Archive'] }, old);
    assert.strictEqual(f.row('n1'), freshRow, 'a late post does not replace the live row');
    assert.strictEqual(f.row('n1').title, 'Newer', 'the late post’s title never shows');
    assert.strictEqual(shown.length, shownBefore, 'a late post shows no toast');
    assert.strictEqual(f.copied.length, copiedBefore, 'a late post copies no stale code');

    f.gone('n1', old);
    assert.strictEqual(f.row('n1'), freshRow, 'a late gone does not remove the live row');
    assert.ok(f.live(freshToast), 'a late gone does not close the live toast');

    freshToast.emit('action', {}, 1); // [Copy the code, Read]
    assert.deepStrictEqual(f.sent, [{ t: 'notif.act', id: 'n1', i: 0 }], 'the live toast still routes its own action');
  }

  // The session's fallback socket is still that session: it shows, and its button routes.
  {
    const f = fixture();
    const alt = {};
    f.ctx.alt = alt;
    f.post({ id: 'fb1', app: 'mail', title: 'Fallback', actions: ['Read'] }, { ctx: f.ctx, sock: alt });
    const t = f.toast();
    assert.ok(f.row('fb1'), 'a post over the fallback socket is kept');
    t.emit('action', {}, 0);
    assert.deepStrictEqual(f.sent, [{ t: 'notif.act', id: 'fb1', i: 0 }], 'the fallback toast routes its action');
  }

  // Injected (no socket) into the live session: shown, and its button goes to the live socket.
  {
    const f = fixture();
    f.post({ id: 'inj1', app: 'mail', title: 'Injected', actions: ['Read'] }, { ctx: f.ctx, sock: undefined });
    const t = f.toast();
    assert.ok(f.row('inj1'), 'an injected post is kept');
    t.emit('action', {}, 0);
    assert.deepStrictEqual(f.sent, [{ t: 'notif.act', id: 'inj1', i: 0 }], 'an injected toast routes on the live session');
  }

  // A guest link is the current context too (Peer.current is the link's): kept and routed.
  {
    const f = fixture();
    const guest = { deviceId: 'host-mac', pairId: 'pair-guest', role: 'host' };
    const guestWs = {};
    f.reconnect(guest, guestWs);
    f.post({ id: 'g1', app: 'mail', title: 'Guest', actions: ['Read'] }, { ctx: guest, sock: guestWs });
    f.toast().emit('action', {}, 0);
    assert.deepStrictEqual(f.sent, [{ t: 'notif.act', id: 'g1', i: 0 }], 'a guest link routes its action');
  }

  // No live outbound socket: the toast still shows, but it has no origin, so it sends nothing.
  {
    const f = fixture();
    f.server.outbound = () => null;
    f.post({ id: 'ms1', app: 'mail', title: 'No path', actions: ['Read'] });
    const t = f.toast();
    assert.ok(f.row('ms1'), 'the post is kept');
    t.emit('action', {}, 0);
    assert.deepStrictEqual(f.sent, [], 'a toast with no origin socket sends nothing');
  }

  // Native Reply: offered on the live outbound socket, retired by a reconnect, never on a
  // fallback-delivered post (the reply binds the live outbound socket).
  {
    const f = fixture();
    const chat = { id: 'rp1', app: 'com.google.android.apps.messaging', title: 'Chat', reply: true, messagePeer: '+12025550100', messageAt: 1, replyVersion: 'v1' };
    f.post(chat);
    const item = f.row('rp1');
    assert.strictEqual(item.reply, true, 'native Reply is offered on the live socket');
    assert.strictEqual(f.notifs.reply('rp1', 'hello', 'phone', item.replySession, item), true);
    assert.deepStrictEqual(f.sent[f.sent.length - 1], { t: 'notif.reply', id: 'rp1', text: 'hello', replyVersion: 'v1' });

    f.reconnect({ deviceId: 'phone', pairId: 'pair-1' }, {});
    assert.strictEqual(f.notifs.reply('rp1', 'late', 'phone', item.replySession, item), false, 'a reconnect retires the old Reply');

    const alt = {};
    f.ctx.alt = alt;
    f.post({ ...chat, id: 'rp2' }, { ctx: f.ctx, sock: alt });
    assert.strictEqual(f.row('rp2').reply, false, 'a fallback-delivered post offers no Reply');
  }

  console.log('notif-delivery ok');
}

try {
  main();
} finally {
  Module._load = load;
}

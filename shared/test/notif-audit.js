// TwinDesk — GPL-3.0, see LICENSE.
// The notification pool's edges, on the real Mac modules with Electron's Notification (and the
// pop-up's window) faked at their edge:
//  - a malformed peer message changes nothing and throws nothing (Direct and Multi-device);
//  - text cut to a cap never splits an emoji or a right-to-left letter from its mark;
//  - a one-time code is kept only for an authorized phone, expires, and leaves with its notification;
//  - Multi-device carries a picture, an avatar and a progress bar as Direct does, updates a shown
//    progress in place (native and pop-up), counts another device's same-ID progress as its own,
//    and shows a notification that comes by two routes once;
//  - a gone removes its origin's row; a reply is sent once and refused once its offer is replaced.
// Run: node shared/test/notif-audit.js
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');

const shown = [];
const ipc = { on: new Map(), handle: new Map() };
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
  clipboard: { writeText() {}, readText: () => '' },
  ipcMain: { handle(ch, fn) { ipc.handle.set(ch, fn); }, on(ch, fn) { ipc.on.set(ch, fn); } },
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1000, height: 800 } }) },
  nativeTheme: {},
};
electronStub.BrowserWindow = class FakeWindow {
  constructor() { this.webContents = { send() {}, focus() {} }; this._handlers = {}; }
  setAlwaysOnTop() {} setVisibleOnAllWorkspaces() {} loadFile() {}
  on(ev, fn) { (this._handlers[ev] = this._handlers[ev] || []).push(fn); }
  close() { for (const fn of this._handlers.closed || []) { try { fn(); } catch {} } }
  isDestroyed() { return false; }
  setBounds() {} showInactive() {} setFocusable() {} focus() {}
};
const load = Module._load;
Module._load = function (id, ...args) { return id === 'electron' ? electronStub : load.call(this, id, ...args); };

const P = require('../protocol.js');
const { Mesh } = require('../mesh.js');
const { Notifs: DirectNotifs } = require('../../mac/notifs.js');
const { Notifs: MeshNotifs } = require('../../mac/mesh/notifs.js');

const T = P.T;
const PNG = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(28)]).toString('base64');

function direct() {
  shown.length = 0;
  const server = new EventEmitter();
  const sent = [];
  let ctx = { deviceId: 'phone', pairId: 'pair-1', os: P.OS.ANDROID, name: 'Phone' };
  let sock = {};
  server.current = ctx;
  server.outbound = () => sock;
  server.sendToClient = (m) => { sent.push(m); return true; };
  const helper = new EventEmitter();
  helper.running = false;
  helper.request = () => Promise.resolve({});
  const settings = { notifs: { receive: true, send: true, otpCopy: false, style: 'system' }, hub: {}, ui: { language: 'en' } };
  const notifs = new DirectNotifs({ server, helper, getSettings: () => settings, saveSettings: () => {} });
  notifs.peerAccepts = true;
  const post = (m, where) => server.emit(`t:${T.NOTIF}`, m, (where || {}).ctx || ctx, (where || {}).sock !== undefined ? (where || {}).sock : sock);
  const gone = (m, where) => server.emit('t:notif.gone', m, (where || {}).ctx || ctx, (where || {}).sock !== undefined ? (where || {}).sock : sock);
  const reconnect = (next, nextSock = {}) => { ctx = next; sock = nextSock; server.current = ctx; };
  const row = (id) => (notifs.history || []).find((h) => h.id === id);
  return { server, notifs, sent, settings, post, gone, reconnect, row };
}

function mesh() {
  shown.length = 0;
  const sent = [];
  const connected = new Set(['phone', 'other']);
  const m = new Mesh({ selfId: 'mac' });
  m.addPeer({ id: 'phone', name: 'Phone', os: P.OS.ANDROID, send: () => true });
  m.addPeer({ id: 'other', name: 'Other', os: P.OS.MAC, mesh: true, send: () => true });
  const bus = new EventEmitter();
  const peerHandlers = new Map();
  bus.onPeer = (event, fn) => { if (!peerHandlers.has(event)) peerHandlers.set(event, []); peerHandlers.get(event).push(fn); };
  bus.peer = (event, id) => { for (const fn of peerHandlers.get(event) || []) fn(id); };
  bus.connectedIds = () => [...connected];
  bus.send = (id, msg) => { sent.push({ id, msg }); return connected.has(id); };
  const sockets = new Map([['phone', {}], ['other', {}]]);
  bus.replySocket = (id) => (connected.has(id) ? sockets.get(id) : null);
  const settings = { notifs: { receive: true, send: true, style: 'system' }, ui: { language: 'en' } };
  const notifs = new MeshNotifs({ bus, mesh: m, helper: new EventEmitter(), getSettings: () => settings, Notification: FakeNotification,
    pairIdOf: (id) => 'pair-' + id });
  const post = (msg, from = 'phone', ws) => bus.emit(T.NOTIF, msg, from, {}, ws === undefined ? sockets.get(from) : ws);
  return { notifs, bus, mesh: m, sent, settings, connected, sockets, post };
}

const failures = [];
function check(name, fn) {
  try { fn(); }
  catch (e) { failures.push(`${name}: ${e.message}`); }
}

const lastToast = () => shown[shown.length - 1];
const liveList = (n) => (n.live instanceof Set ? [...n.live] : n.live);

// ---- malformed messages ------------------------------------------------------------------
check('Direct: a malformed notif, gone or policy changes nothing', () => {
  const f = direct();
  f.post(undefined); f.post(null);
  f.gone(null);
  f.server.emit(`t:${T.NOTIF_POLICY}`, null);
  assert.strictEqual(shown.length, 0);
  assert.strictEqual(f.notifs.history, undefined, 'nothing was kept');
  assert.strictEqual(f.notifs.peerAccepts, true, 'the policy was not changed by a non-object');
});
check('Multi-device: a malformed notif, gone or policy changes nothing', () => {
  const f = mesh();
  f.post(undefined); f.post(null);
  f.bus.emit('notif.gone', null, 'phone');
  f.bus.emit(T.NOTIF_POLICY, null, 'phone');
  assert.strictEqual(shown.length, 0);
  assert.strictEqual(f.notifs.history, undefined, 'nothing was kept');
});

// ---- cut text ----------------------------------------------------------------------------
const loneHighSurrogate = (s) => { const c = s.charCodeAt(s.length - 1); return c >= 0xd800 && c <= 0xdbff; };
check('Direct: a title cut at the cap keeps an emoji and a right-to-left mark whole', () => {
  const f = direct();
  f.notifs._local({ app: 'mail', appName: 'Mail', title: 'a'.repeat(499) + '😀', body: 'b' });
  const one = f.sent.find((m) => m.t === T.NOTIF);
  assert.ok(!loneHighSurrogate(one.title), 'the emoji is not cut in half');
  assert.strictEqual(one.title, 'a'.repeat(499), 'the whole emoji is left out at the cap');
  f.notifs._local({ app: 'mail', appName: 'Mail', title: 'a'.repeat(499) + 'مَ', body: 'b' });
  const two = f.sent.filter((m) => m.t === T.NOTIF).pop();
  assert.strictEqual(two.title, 'a'.repeat(499), 'the Arabic letter and its mark stay together');
});
check('Multi-device: a title cut at the cap keeps an emoji whole', () => {
  const f = mesh();
  f.mesh.get('phone').notifPool = true;
  f.mesh.get('phone').send = (m) => { f.sent.push({ id: 'phone', msg: m }); return true; };
  f.notifs._local({ app: 'mail', appName: 'Mail', title: 'a'.repeat(499) + '😀', body: 'b' });
  const one = f.sent.find((x) => x.msg.t === T.NOTIF).msg;
  assert.ok(!loneHighSurrogate(one.title), 'the emoji is not cut in half');
  assert.strictEqual(one.title, 'a'.repeat(499));
});

// ---- one-time code -----------------------------------------------------------------------
check('A one-time code: hidden app no offer, expiry, gone, and only the live phone', () => {
  const f = direct();
  f.settings.notifs.phoneApps = { 'com.bank': { mode: 'hide' } };
  f.post({ id: 'o0', app: 'com.bank', title: 'Bank', body: 'Your code is 111111' });
  assert.strictEqual(f.notifs.view.otp, null, 'a hidden app keeps no offer');
  f.settings.notifs.phoneApps = {};
  let now = Date.now();
  f.notifs.otp.now = () => now;
  f.post({ id: 'o1', app: 'com.bank', title: 'Bank', body: 'Your code is 482913', at: now });
  assert.strictEqual(f.notifs.view.otp.code, '482913', 'the code is offered');
  now += 121000;
  assert.strictEqual(f.notifs.view.otp, null, 'and expires after two minutes');
  now = Date.now();
  f.post({ id: 'o2', app: 'com.bank', title: 'Bank', body: 'Your code is 482913', at: now });
  f.gone({ id: 'o2' });
  assert.strictEqual(f.notifs.view.otp, null, 'gone from the phone clears it');
  f.post({ id: 'o3', app: 'com.bank', title: 'Bank', body: 'Your code is 777777', at: now });
  f.reconnect({ deviceId: 'phone', pairId: 'pair-2', os: P.OS.ANDROID, name: 'Phone' }, {});
  assert.strictEqual(f.notifs.view.otp, null, 'a new session does not inherit the old offer');
});

// ---- Multi-device rich fields and progress -----------------------------------------------
check('Multi-device keeps a picture, an avatar and a progress bar in its row', () => {
  const f = mesh();
  f.post({ id: 'r1', app: 'chat', title: 'Hi', pic: PNG, avatar: PNG, live: { v: 2, max: 10 } });
  const item = f.notifs.history[0];
  assert.strictEqual(item.pic, PNG, 'picture kept');
  assert.strictEqual(item.avatar, PNG, 'avatar kept');
  assert.deepStrictEqual(item.live, { v: 2, max: 10, ind: false, done: false }, 'progress kept');
});
check('Multi-device: a native progress update neither adds a toast nor closes the shown one', () => {
  const f = mesh();
  f.post({ id: 'pg', app: 'files', title: 'Copying', live: { v: 1, max: 10 } });
  const first = lastToast();
  assert.ok(liveList(f.notifs).includes(first));
  f.post({ id: 'pg', app: 'files', title: 'Copying', live: { v: 2, max: 10 } });
  assert.strictEqual(shown.length, 1, 'no second toast for the update');
  assert.ok(liveList(f.notifs).includes(first), 'the first toast stays while the transfer runs');
  assert.deepStrictEqual(f.notifs.history[0].live, { v: 2, max: 10, ind: false, done: false }, 'the row has the newest progress');
  f.post({ id: 'pg', app: 'files', title: 'Copying', live: { v: 10, max: 10, done: true } });
  assert.strictEqual(shown.length, 2, 'its end shows once');
  assert.ok(!liveList(f.notifs).includes(first), 'and the first toast is replaced then');
});
check('Multi-device: two devices posting one ID each get their first progress', () => {
  const f = mesh();
  f.post({ id: 'same', app: 'files', title: 'Copying', live: { v: 1, max: 10 } }, 'phone');
  f.post({ id: 'same', app: 'files', title: 'Copying', live: { v: 1, max: 10 } }, 'other');
  assert.strictEqual(shown.length, 2, 'the second device’s same-ID progress is not taken for an update');
});
check('Multi-device pop-up: a progress update fills the same window in place', () => {
  const f = mesh();
  f.settings.notifs.style = 'twindesk';
  f.post({ id: 'lp', app: 'files', title: 'Copying', live: { v: 1, max: 10 } });
  const win = f.notifs.pop.wins.find((w) => w.id === 'lp');
  assert.ok(win && win.item.live, 'the window has the progress');
  f.post({ id: 'lp', app: 'files', title: 'Copying', live: { v: 5, max: 10 } });
  assert.strictEqual(f.notifs.pop.wins.filter((w) => w.id === 'lp').length, 1, 'one window');
  assert.strictEqual(f.notifs.pop.wins.find((w) => w.id === 'lp').item.live.v, 5, 'filled in place');
  f.notifs.pop.closeAll();
});
check('Multi-device: the same notification by two routes shows once', () => {
  const f = mesh();
  const m = { id: 'dup', app: 'mail', title: 'x', body: 'b', o: 'phone', s: 5, d: [], h: 0 };
  f.post(m, 'phone');
  f.post(m, 'other');
  assert.strictEqual(f.notifs.history.length, 1, 'one row');
  assert.strictEqual(shown.length, 1, 'one toast');
});

// ---- gone, reply --------------------------------------------------------------------------
check('Direct and Multi-device: a gone removes its origin’s row and closes its toast', () => {
  const d = direct();
  d.post({ id: 'g1', app: 'mail', title: 'x' });
  d.gone({ id: 'g1' });
  assert.strictEqual(d.row('g1'), undefined);
  assert.strictEqual(liveList(d.notifs).filter((n) => n.tdId === 'g1').length, 0);
  const m = mesh();
  m.post({ id: 'g1', app: 'mail', title: 'x' });
  m.bus.emit('notif.gone', { id: 'g1' }, 'phone');
  assert.strictEqual(m.notifs.history.length, 0);
  assert.strictEqual(liveList(m.notifs).filter((n) => n.tdId === 'g1').length, 0);
});
check('Multi-device: a gone after a reconnect still clears the row shown before it', () => {
  const f = mesh();
  f.post({ id: 'away', app: 'mail', title: 'Before the gap' });
  f.connected.delete('phone');
  f.bus.peer('closed', 'phone');
  f.connected.add('phone');
  f.sockets.set('phone', {});
  f.bus.peer('welcome', 'phone');
  f.bus.emit('notif.gone', { id: 'away' }, 'phone');
  assert.strictEqual(f.notifs.history.length, 0, 'the row from the earlier session is gone');
});
check('A reply is sent once, then refused once its notification is replaced', () => {
  const f = mesh();
  const chat = (v) => ({ id: 'rp', app: 'com.google.android.apps.messaging', title: 'Chat', reply: true, messagePeer: '+12025550100', messageAt: 1, replyVersion: v });
  f.post(chat('v1'));
  const item = f.notifs.history[0];
  assert.strictEqual(f.notifs.reply('rp', 'hello', 'phone', item.replySession, item), true);
  assert.deepStrictEqual(f.sent.filter((x) => x.msg.t === 'notif.reply').map((x) => x.msg.replyVersion), ['v1']);
  f.post(chat('v2'));
  assert.strictEqual(f.notifs.reply('rp', 'late', 'phone', item.replySession, item), false, 'a replaced offer is refused, its words kept by the caller');
  assert.strictEqual(f.sent.filter((x) => x.msg.t === 'notif.reply').length, 1);
  const fresh = f.notifs.history[0];
  f.connected.delete('phone');
  assert.strictEqual(f.notifs.reply('rp', 'while away', 'phone', fresh.replySession, fresh), false, 'a phone that left is refused');
  assert.strictEqual(f.sent.filter((x) => x.msg.t === 'notif.reply').length, 1, 'and nothing is sent');
});

// ---- leave --------------------------------------------------------------------------------
check('Direct: the switch off, a hidden app, Forget and a re-pair all keep nothing', () => {
  const f = direct();
  f.settings.notifs.receive = false;
  f.post({ id: 'off', app: 'mail', title: 'x' });
  assert.strictEqual(f.row('off'), undefined, 'receive off keeps no row');
  assert.strictEqual(shown.length, 0, 'and shows no toast');
  f.settings.notifs.receive = true;
  f.settings.notifs.phoneApps = { mail: { mode: 'hide' } };
  f.post({ id: 'hid', app: 'mail', title: 'x' });
  assert.strictEqual(f.row('hid'), undefined, 'a hidden app keeps no row');
  assert.strictEqual(shown.length, 0);
  f.settings.notifs.phoneApps = {};
  const old = { ctx: f.server.current, sock: {} };
  f.server.current = null;
  f.server.emit('closed', old.ctx);
  f.post({ id: 'late', app: 'mail', title: 'x' }, old);
  assert.strictEqual(f.row('late'), undefined, 'a post after Forget keeps no row');
  assert.strictEqual(shown.length, 0);
  f.reconnect({ deviceId: 'phone', pairId: 'pair-2', os: P.OS.ANDROID, name: 'Phone' }, {});
  f.post({ id: 'old', app: 'mail', title: 'x' }, old);
  assert.strictEqual(f.row('old'), undefined, 'a post from before a re-pair keeps no row');
  assert.strictEqual(shown.length, 0);
});
check('Multi-device: the switch off, a pair consent off and an app hidden from a device keep nothing', () => {
  const off = mesh();
  off.settings.notifs.receive = false;
  off.post({ id: 'off', app: 'mail', title: 'x' });
  assert.strictEqual((off.notifs.history || []).length, 0, 'receive off keeps no row');
  assert.strictEqual(shown.length, 0);
  const consent = mesh();
  consent.notifs.consent = { get: () => false };
  consent.post({ id: 'pc', app: 'mail', title: 'x' });
  assert.strictEqual((consent.notifs.history || []).length, 0, 'a pair that does not share keeps no row');
  assert.strictEqual(shown.length, 0);
  const fromApps = mesh();
  fromApps.settings.notifs.fromApps = { phone: { mail: 'Mail' } };
  fromApps.post({ id: 'fa', app: 'mail', title: 'x' });
  assert.strictEqual((fromApps.notifs.history || []).length, 0, 'an app hidden from that device keeps no row');
  assert.strictEqual(shown.length, 0);
});

// ---- bounds -------------------------------------------------------------------------------
check('A flood keeps the history and the app list at their caps', () => {
  const f = direct();
  for (let i = 0; i < 500; i++) f.post({ id: 'n' + i, app: 'mail', title: 't' + i });
  assert.strictEqual(f.notifs.history.length, 50);
  for (let i = 0; i < 500; i++) f.notifs._local({ app: 'app' + i, appName: 'A' + i, title: 't', body: 'b' });
  assert.ok(f.notifs.apps.size <= 200, `the app list grew to ${f.notifs.apps.size}`);
});

Module._load = load;
if (failures.length) {
  for (const f of failures) console.error('FAIL ' + f);
  process.exit(1);
}
console.log('notif-audit: ok');

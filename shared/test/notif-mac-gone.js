// TwinDesk — GPL-3.0, see LICENSE.
// A notification this Mac sent is taken back from the devices that got it: the helper reports a
// record that left Notification Center as `notifGone`, and Direct and Multi-device send
// notif.gone only for an id they sent, only to those peers, and only while the peer still takes
// our notifications. A reconnect, Forget, or a peer's notifications off sends nothing.
// Run: node shared/test/notif-mac-gone.js
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');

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
  clipboard: { writeText() {}, readText: () => '' },
  ipcMain: { handle() {}, on() {} },
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1000, height: 800 } }) },
  nativeTheme: {},
};
const load = Module._load;
Module._load = function (id, ...args) { return id === 'electron' ? electronStub : load.call(this, id, ...args); };

const P = require('../protocol.js');
const { Mesh } = require('../mesh.js');
const { Notifs: DirectNotifs } = require('../../mac/notifs.js');
const { Notifs: MeshNotifs } = require('../../mac/mesh/notifs.js');

const T = P.T;

function direct() {
  const server = new EventEmitter();
  const toPeer = [];
  const ctx = { deviceId: 'phone', pairId: 'pair-1', os: P.OS.ANDROID, name: 'Phone' };
  server.current = ctx;
  server.outbound = () => ({});
  server.sendToClient = (m) => { toPeer.push(m); return true; };
  const helper = new EventEmitter();
  helper.running = false;
  helper.request = () => Promise.resolve({});
  const settings = { notifs: { receive: true, send: true }, hub: {}, ui: { language: 'en' } };
  const notifs = new DirectNotifs({ server, helper, getSettings: () => settings, saveSettings: () => {} });
  server.emit(`t:${T.NOTIF_POLICY}`, { accept: true });
  const local = (id, app = 'mail') => notifs._local({ id, app, appName: 'Mail', title: 't' + id, body: 'b' });
  const helperGone = (id) => helper.emit('event', 'notifGone', { id });
  return { notifs, server, helper, settings, toPeer, local, helperGone };
}

function mesh() {
  const gone = [];
  const published = [];
  const connected = new Set(['phone', 'other']);
  const m = new Mesh({ selfId: 'mac' });
  for (const id of ['phone', 'other']) {
    m.addPeer({ id, name: id, os: id === 'phone' ? P.OS.ANDROID : P.OS.MAC, mesh: true, send: (msg) => { published.push({ id, msg }); return true; } });
  }
  const bus = new EventEmitter();
  const peerHandlers = new Map();
  bus.onPeer = (event, fn) => { if (!peerHandlers.has(event)) peerHandlers.set(event, []); peerHandlers.get(event).push(fn); };
  bus.peer = (event, id) => { for (const fn of peerHandlers.get(event) || []) fn(id); };
  bus.connectedIds = () => [...connected];
  bus.send = (id, msg) => { gone.push({ id, msg }); return connected.has(id); };
  bus.replySocket = () => ({});
  const helper = new EventEmitter();
  helper.running = false;
  helper.request = () => Promise.resolve({});
  const settings = { notifs: { receive: true, send: true }, ui: { language: 'en' } };
  const notifs = new MeshNotifs({ bus, mesh: m, helper, getSettings: () => settings, Notification: FakeNotification });
  const accept = (id, on) => bus.emit(T.NOTIF_POLICY, { accept: on }, id);
  accept('phone', true); accept('other', true);
  const local = (id) => notifs._local({ id, app: 'mail', appName: 'Mail', title: 't' + id, body: 'b' });
  const helperGone = (id) => helper.emit('event', 'notifGone', { id });
  return { notifs, bus, mesh: m, connected, settings, gone, published, local, helperGone, accept };
}

// ---- Direct --------------------------------------------------------------------------------
{
  const f = direct();
  f.local('10');
  assert.strictEqual(f.toPeer.filter((m) => m.t === T.NOTIF).length, 1);
  f.helperGone('10');
  assert.deepStrictEqual(f.toPeer.filter((m) => m.t === 'notif.gone'), [{ t: 'notif.gone', id: '10' }], 'the id sent is taken back');
  f.helperGone('10');
  assert.strictEqual(f.toPeer.filter((m) => m.t === 'notif.gone').length, 1, 'once');

  f.local('11');
  f.server.emit(`t:${T.NOTIF_POLICY}`, { accept: false });
  f.helperGone('11');
  assert.strictEqual(f.toPeer.filter((m) => m.t === 'notif.gone').length, 1, 'a peer not showing them now gets nothing');
  f.server.emit(`t:${T.NOTIF_POLICY}`, { accept: true });

  f.local('12');
  f.server.current = null;
  f.server.emit('closed', { deviceId: 'phone' });
  f.helperGone('12');
  assert.strictEqual(f.toPeer.filter((m) => m.t === 'notif.gone').length, 1, 'a disconnect clears the record');

  // A gone for something never sent (send was off when it was posted) sends nothing.
  const g = direct();
  g.settings.notifs.send = false;
  g.local('13');
  g.settings.notifs.send = true;
  g.helperGone('13');
  assert.strictEqual(g.toPeer.filter((m) => m.t === 'notif.gone').length, 0);
}

// ---- Multi-device --------------------------------------------------------------------------
{
  const f = mesh();
  f.local('m1');
  assert.deepStrictEqual(f.published.map((x) => x.id).sort(), ['other', 'phone'], 'both peers got it');
  f.helperGone('m1');
  assert.deepStrictEqual(f.gone.map((x) => x.id).sort(), ['other', 'phone'], 'both hear its removal');
  assert.ok(f.gone.every((x) => x.msg.t === 'notif.gone' && x.msg.id === 'm1'));

  f.local('m2');
  f.bus.peer('closed', 'phone');
  f.helperGone('m2');
  assert.deepStrictEqual(f.gone.filter((x) => x.msg.id === 'm2').map((x) => x.id), ['other'], 'a closed device gets nothing');

  f.local('m3');
  f.accept('other', false);
  f.helperGone('m3');
  assert.deepStrictEqual(f.gone.filter((x) => x.msg.id === 'm3'), [], 'a device that stopped taking them gets nothing');

  f.accept('other', true);
  f.local('m4');
  f.bus.peer('forgotten', 'other');
  f.helperGone('m4');
  assert.deepStrictEqual(f.gone.filter((x) => x.msg.id === 'm4'), [], 'a forgotten device gets nothing');

  // A malformed helper event changes nothing.
  f.helperGone(null);
}

Module._load = load;
console.log('notif-mac-gone: ok');

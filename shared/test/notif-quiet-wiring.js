// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A sounding notification shown on the Mac holds media quiet until it clears, in Direct
// and Mesh: sound-shown -> onNotifShown, sound-gone -> onNotifGone. A later toast with the
// same id keeps the hold until that later toast is gone; an old 60 s timer never decrements
// the new toast. Silent toasts never hold.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const Module = require('module');

const root = path.join(__dirname, '..', '..');

// Both mains must subscribe the shown/gone events to CallPause. A CallPause-only test is
// not enough for the wiring sentence.
for (const file of ['mac/main.js', 'mac/mesh/main.js']) {
  const src = fs.readFileSync(path.join(root, file), 'utf8');
  assert.match(src, /notifs\.on\('sound-shown', \(id\) => callPause\.onNotifShown\(id\)\)/, `${file} passes sound-shown to onNotifShown`);
  assert.match(src, /notifs\.on\('sound-gone', \(id\) => callPause\.onNotifGone\(id\)\)/, `${file} passes sound-gone to onNotifGone`);
}

// Stub Electron before loading the Mac notifs modules.
const shownDirect = [];
class DirectNotification extends EventEmitter {
  static isSupported() { return true; }
  constructor(opts) { super(); this.opts = opts; shownDirect.push(this); }
  show() {}
  close() { this.emit('close'); }
}
const electronStub = {
  Notification: DirectNotification,
  nativeImage: {},
  globalShortcut: { register: () => true, unregister: () => {} },
  app: { getLocale: () => 'en' },
};
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return electronStub;
  return load.call(this, id, ...args);
};

const timers = [];
const origSetTimeout = global.setTimeout;
const origClearTimeout = global.clearTimeout;
global.setTimeout = (fn, ms, ...rest) => {
  const t = { fn, ms, cleared: false, unref() {} };
  timers.push(t);
  return t;
};
global.clearTimeout = (t) => {
  if (t && typeof t === 'object' && 'fn' in t) { t.cleared = true; return; }
  return origClearTimeout(t);
};

function directFixture() {
  shownDirect.length = 0;
  timers.length = 0;
  const server = new EventEmitter();
  server.current = { deviceId: 'phone' };
  server.outbound = () => ({});
  server.sendToClient = () => true;
  const helper = new EventEmitter();
  helper.running = false;
  helper.request = () => Promise.resolve({});
  const settings = { notifs: { receive: true }, hub: {}, ui: { language: 'en' } };
  const { Notifs } = require('../../mac/notifs.js');
  const notifs = new Notifs({ server, helper, getSettings: () => settings, saveSettings: () => {} });
  return { notifs, server };
}

function meshFixture() {
  timers.length = 0;
  const { Mesh } = require('../../shared/mesh.js');
  const P = require('../../shared/protocol.js');
  const mesh = new Mesh({ selfId: 'mac' });
  mesh.addPeer({ id: 'phone', name: 'Phone', os: P.OS.ANDROID, send: () => true });
  const bus = new EventEmitter();
  bus.onPeer = () => {};
  bus.connectedIds = () => ['phone'];
  bus.send = () => true;
  const sockets = new Map([['phone', {}]]);
  bus.replySocket = () => sockets.get('phone');
  const shownMesh = [];
  class MeshNotification extends EventEmitter {
    static isSupported() { return true; }
    constructor(opts) { super(); this.opts = opts; shownMesh.push(this); }
    show() {}
    close() { this.emit('close'); }
  }
  const helper = new EventEmitter();
  helper.running = false;
  helper.request = () => Promise.resolve({});
  const settings = { notifs: { receive: true }, hub: {}, ui: { language: 'en' } };
  const { Notifs } = require('../../mac/mesh/notifs.js');
  const notifs = new Notifs({ bus, mesh, helper, getSettings: () => settings, Notification: MeshNotification });
  return { notifs, bus, shownMesh, P };
}

try {
  // Direct: sounding emits sound-shown, silent emits neither sound-shown nor sound.
  {
    const { notifs, server } = directFixture();
    const got = [];
    notifs.on('sound-shown', (id) => got.push(['shown', id]));
    notifs.on('sound-gone', (id) => got.push(['gone', id]));
    notifs.on('sound', () => got.push(['sound']));
    const T = require('../../shared/protocol.js').T;
    server.emit(`t:${T.NOTIF}`, { id: 's1', app: 'mail', title: 'Hello', body: 'world', sounded: true }, server.current, {});
    assert.deepStrictEqual(got.filter(([k]) => k !== 'sound'), [['shown', 's1']], 'sounding toast emits sound-shown');
    const n1 = shownDirect[shownDirect.length - 1];
    const oldTimers = [...timers];
    server.emit(`t:${T.NOTIF}`, { id: 's1', app: 'mail', title: 'Hello again', body: 'world', sounded: true }, server.current, {});
    assert.deepStrictEqual(got.filter(([k]) => k !== 'sound'), [['shown', 's1']], 're-post of the same id adds one hold, no second shown event');
    // Close the first toast: the second keeps the hold.
    n1.emit('close');
    assert.deepStrictEqual(got.filter(([k]) => k !== 'sound'), [['shown', 's1']], 'closing the first of two keeps the hold');
    // Its old 60 s timer must not decrement the new toast.
    for (const t of oldTimers) t.fn();
    assert.deepStrictEqual(got.filter(([k]) => k !== 'sound'), [['shown', 's1']], 'an old timer never releases the new toast');
    const n2 = shownDirect[shownDirect.length - 1];
    n2.emit('close');
    assert.deepStrictEqual(got.filter(([k]) => k !== 'sound'), [['shown', 's1'], ['gone', 's1']], 'the last close releases the hold');
    // Silent never holds.
    const before = got.length;
    server.emit(`t:${T.NOTIF}`, { id: 'quiet', app: 'mail', title: 'Quiet', body: 'no sound' }, server.current, {});
    assert.strictEqual(got.length, before, 'a silent toast never emits sound-shown');
    const nq = shownDirect[shownDirect.length - 1];
    nq.emit('close');
    assert.strictEqual(got.length, before, 'closing a silent toast never emits sound-gone');
    // Phone-gone releases each toast once, and never early for a later toast.
    server.emit(`t:${T.NOTIF}`, { id: 'g1', app: 'mail', title: 'A', body: 'one', sounded: true }, server.current, {});
    server.emit(`t:${T.NOTIF}`, { id: 'g1', app: 'mail', title: 'B', body: 'two', sounded: true }, server.current, {});
    const shownCount = got.filter(([k, id]) => k === 'shown' && id === 'g1').length;
    assert.strictEqual(shownCount, 1, 're-post counts once');
    notifs.gone('g1');
    const goneCount = got.filter(([k, id]) => k === 'gone' && id === 'g1').length;
    assert.strictEqual(goneCount, 1, 'gone releases the hold exactly once');
  }

  // Mesh: same events for a sounding toast only.
  {
    const { notifs, bus, shownMesh, P } = meshFixture();
    const got = [];
    notifs.on('sound-shown', (id) => got.push(['shown', id]));
    notifs.on('sound-gone', (id) => got.push(['gone', id]));
    bus.emit(P.T.NOTIF, { id: 'm1', app: 'mail', title: 'Hello', body: 'world', sounded: true }, 'phone');
    assert.deepStrictEqual(got, [['shown', 'm1']], 'mesh sounding toast emits sound-shown');
    const n1 = shownMesh[shownMesh.length - 1];
    const oldTimers = [...timers];
    bus.emit(P.T.NOTIF, { id: 'm1', app: 'mail', title: 'Hello again', body: 'world again', sounded: true }, 'phone');
    assert.deepStrictEqual(got, [['shown', 'm1']], 'mesh re-post adds one hold');
    n1.emit('close');
    assert.deepStrictEqual(got, [['shown', 'm1']], 'mesh closing the first of two keeps the hold');
    for (const t of oldTimers) t.fn();
    assert.deepStrictEqual(got, [['shown', 'm1']], 'mesh old timer never releases the new toast');
    const n2 = shownMesh[shownMesh.length - 1];
    n2.emit('close');
    assert.deepStrictEqual(got, [['shown', 'm1'], ['gone', 'm1']], 'mesh last close releases the hold');
    const before = got.length;
    bus.emit(P.T.NOTIF, { id: 'mq', app: 'mail', title: 'Quiet', body: 'no sound' }, 'phone');
    assert.strictEqual(got.length, before, 'mesh silent toast never emits sound-shown');
    const nq = shownMesh[shownMesh.length - 1];
    nq.emit('close');
    assert.strictEqual(got.length, before, 'mesh silent close never emits sound-gone');
  }

  console.log('notif-quiet-wiring ok');
} finally {
  Module._load = load;
  global.setTimeout = origSetTimeout;
  global.clearTimeout = origClearTimeout;
}

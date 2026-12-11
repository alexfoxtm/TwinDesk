// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone notification that sounded, shown in Multi-device on Windows or Linux, emits 'sound'
// so shared/callpause.js pauses what plays here for it (docs/capabilities.md notif row). A silent
// one never does. Direct mode already does this in windows/notifs.js and linux/notifs.js.
'use strict';
const assert = require('assert');
const path = require('path');
const { EventEmitter } = require('events');
const Module = require('module');

const root = path.join(__dirname, '..', '..');

// Stub Electron before loading the Windows and Linux Mesh notifs modules.
const shown = [];
class FakeNotification extends EventEmitter {
  static isSupported() { return true; }
  constructor(opts) { super(); this.opts = opts; shown.push(this); }
  show() {}
  close() { this.emit('close'); }
}
const electronStub = { Notification: FakeNotification };
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return electronStub;
  return load.call(this, id, ...args);
};

function fixture(modulePath) {
  const P = require(path.join(root, 'shared', 'protocol.js'));
  const { Mesh } = require(path.join(root, 'shared', 'mesh.js'));
  const mesh = new Mesh({ selfId: 'pc' });
  mesh.addPeer({ id: 'phone', name: 'Phone', os: P.OS.ANDROID, send: () => true });
  const bus = new EventEmitter();
  bus.onPeer = () => {};
  bus.connectedIds = () => ['phone'];
  bus.send = () => true;
  const sockets = new Map([['phone', {}]]);
  bus.replySocket = () => sockets.get('phone');
  const helper = new EventEmitter();
  helper.running = false;
  helper.request = () => Promise.resolve({});
  const settings = { notifs: { receive: true }, hub: {}, ui: { language: 'en' } };
  const Notifs = require(modulePath);
  const notifs = new Notifs({
    bus, mesh, helper, settings,
    getSettings: () => settings,
    save: () => {},
    saveSettings: () => {},
    onChange: () => {},
    Notification: FakeNotification,
  });
  return { notifs, bus, P };
}

try {
  for (const [name, modulePath] of [
    ['Windows', path.join(root, 'windows', 'mesh', 'notifs.js')],
    ['Linux', path.join(root, 'linux', 'mesh', 'notifs.js')],
  ]) {
    const { notifs, bus, P } = fixture(modulePath);
    const got = [];
    notifs.on('sound', () => got.push('sound'));
    bus.emit(P.T.NOTIF, { id: 's1', app: 'mail', title: 'Hello', body: 'world', sounded: true }, 'phone');
    assert.deepStrictEqual(got, ['sound'], `${name} Mesh emits sound for a sounded phone notification`);
    got.length = 0;
    bus.emit(P.T.NOTIF, { id: 'q1', app: 'mail', title: 'Quiet', body: 'no sound' }, 'phone');
    assert.deepStrictEqual(got, [], `${name} Mesh never emits sound for a silent one`);
    for (const sounded of ['true', 1]) {
      got.length = 0;
      // Its own title: a repeated app/title/body is dropped by the guard before the sound check.
      bus.emit(P.T.NOTIF, { id: `q-${String(sounded)}`, app: 'mail', title: `Malformed ${JSON.stringify(sounded)}`, body: 'no sound', sounded }, 'phone');
      assert.deepStrictEqual(got, [], `${name} Mesh never emits sound when sounded is ${JSON.stringify(sounded)}`);
    }
    // An app set to Hide emits no sound even when it sounded on the phone (hide check is before emit).
    notifs.settings.notifs.phoneApps = { 'hidden-app': { mode: 'hide', name: 'Hidden' } };
    got.length = 0;
    bus.emit(P.T.NOTIF, { id: 'h1', app: 'hidden-app', title: 'Hidden hello', body: 'hidden world', sounded: true }, 'phone');
    assert.deepStrictEqual(got, [], `${name} Mesh never emits sound for a hidden app even when sounded`);
    got.length = 0;
    bus.emit(P.T.NOTIF, { id: 's2', app: 'mail', title: 'Hello again', body: 'world again', sounded: true }, 'phone');
    assert.deepStrictEqual(got, ['sound'], `${name} Mesh still emits sound for a shown sounded notification`);
  }
  console.log('mesh-notif-sound ok');
} finally {
  Module._load = load;
}

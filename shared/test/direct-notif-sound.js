// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Windows and Linux Direct mode emit 'sound' for a phone notification only when its sounded
// field is the boolean true; an absent field, the string 'true' or the number 1 emits nothing.
// An app set to Hide, or receive off, emits nothing and keeps no history even when sounded is
// true (shared/callpause.js pauses what plays here for it). Run with: node shared/test/direct-notif-sound.js
'use strict';
const assert = require('assert');
const path = require('path');
const { EventEmitter } = require('events');
const Module = require('module');

const root = path.join(__dirname, '..', '..');

// Stub Electron before loading the Windows and Linux Direct notifs modules.
class FakeNotification extends EventEmitter {
  static isSupported() { return true; }
  constructor(opts) { super(); this.opts = opts; }
  show() {}
  close() { this.emit('close'); }
}
const electronStub = {
  Notification: FakeNotification,
  nativeImage: { createFromDataURL: () => ({ isEmpty: () => true }) },
};
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return electronStub;
  return load.call(this, id, ...args);
};

function fixture(modulePath, notifsCfg) {
  const P = require(path.join(root, 'shared', 'protocol.js'));
  const link = new EventEmitter();
  const socket = {};
  link.status = { state: 'connected' };
  link.current = { deviceId: 'phone' };
  link.send = () => true;
  link.outbound = () => null;
  const helper = new EventEmitter();
  helper.running = false;
  helper.request = () => Promise.resolve({});
  const settings = { notifs: { receive: true, style: 'none', ...notifsCfg } };
  const Notifs = require(modulePath);
  const notifs = new Notifs({
    link, helper, settings,
    peerName: () => 'Phone',
    onChange: () => {},
    save: () => {},
  });
  return { notifs, link, socket, P };
}

try {
  for (const [name, modulePath] of [
    ['Windows', path.join(root, 'windows', 'notifs.js')],
    ['Linux', path.join(root, 'linux', 'notifs.js')],
  ]) {
    const { notifs, link, socket, P } = fixture(modulePath);
    const got = [];
    notifs.on('sound', () => got.push('sound'));
    link.emit(P.T.NOTIF, { id: 's1', app: 'mail', title: 'Hello', body: 'world', sounded: true }, socket);
    assert.deepStrictEqual(got, ['sound'], `${name} Direct emits sound for a sounded phone notification`);
    got.length = 0;
    link.emit(P.T.NOTIF, { id: 'q1', app: 'mail', title: 'Quiet', body: 'no sound' }, socket);
    assert.deepStrictEqual(got, [], `${name} Direct never emits sound for a silent one`);
    for (const sounded of ['true', 1]) {
      got.length = 0;
      link.emit(P.T.NOTIF, { id: `q-${String(sounded)}`, app: 'mail', title: 'Quiet', body: 'no sound', sounded }, socket);
      assert.deepStrictEqual(got, [], `${name} Direct never emits sound when sounded is ${JSON.stringify(sounded)}`);
    }
    // An app set to Hide keeps nothing and sounds nothing, even when it sounded on the phone.
    {
      const h = fixture(modulePath, { phoneApps: { mail: { mode: 'hide', name: 'Mail' } } });
      const hid = [];
      h.notifs.on('sound', () => hid.push('sound'));
      h.link.emit(h.P.T.NOTIF, { id: 'h1', app: 'mail', title: 'Hidden', body: 'world', sounded: true }, h.socket);
      assert.deepStrictEqual(hid, [], `${name} Direct emits no sound for a sounded notification from an app set to Hide`);
      assert.deepStrictEqual(h.notifs.history || [], [], `${name} Direct keeps no history for an app set to Hide`);
    }
    // Notification receive off: a sounded notification stays silent too.
    {
      const o = fixture(modulePath, { receive: false });
      const off = [];
      o.notifs.on('sound', () => off.push('sound'));
      o.link.emit(o.P.T.NOTIF, { id: 'r1', app: 'mail', title: 'Hello', body: 'world', sounded: true }, o.socket);
      assert.deepStrictEqual(off, [], `${name} Direct emits no sound for a sounded notification when receive is off`);
      assert.deepStrictEqual(o.notifs.history || [], [], `${name} Direct keeps no history when receive is off`);
    }
  }
  console.log('direct-notif-sound ok');
} finally {
  Module._load = load;
}

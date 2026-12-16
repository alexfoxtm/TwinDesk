// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/kvm.js in one-to-one: kvm.take, kvm.link and kvm.layout come from whichever socket sent them,
// and a replaced socket may still be open. Only the live session (ctx === server.current) may take,
// link or change the layout; dropping one guard would let the old socket do it after a reconnect.
// A real Kvm is built with a fake server, helper and settings; no device, Electron or network.
// Run: node mac/test/kvm-replaced-socket.js
'use strict';

const assert = require('assert');
const Module = require('module');
const { EventEmitter } = require('events');

const settings = {
  kvm: {
    pcSide: 'right', along: null, mouse: true, keyboard: true, driveOther: true, beDriven: true,
    linked: true, linkedBy: {}, portalsOn: false, portalsByPeer: {}, ble: true, syncPads: false,
    resistancePx: 120, crossingModifier: '', stayFullscreen: false, speed: 1, reverseScroll: false,
    scrollSpeed: 1, gestures: true, shakeHome: false,
  },
  keys: { hotkey: 'AltRight', lockKeys: 'F14', emergencyKeys: '', modMap: { on: false, keys: {} } },
};

// Electron's screen (the crossing map reads it) and store (nothing is written from here).
// kvm.js requires electron when a Kvm is built, so the stub is installed around each of those.
const electron = {
  screen: { on() {}, getPrimaryDisplay: () => ({ id: 1 }), getAllDisplays: () => [] },
  BrowserWindow: class {},
};
function withStubs(fn) {
  const load = Module._load;
  Module._load = function (id, ...args) {
    if (id === 'electron') return electron;
    if (id === './store') return { saveSettings() {} };
    return load.call(this, id, ...args);
  };
  try { return fn(); } finally { Module._load = load; }
}

const P = require('../../shared/protocol.js');
const { Kvm } = withStubs(() => require('../kvm.js'));

const LIVE = { name: 'Live', deviceId: 'live', os: 'mac', transport: 'ip' };
const REPLACED = { name: 'Replaced', deviceId: 'replaced', os: 'mac', transport: 'ip' };

function makeKvm() {
  const sent = [];
  const server = new EventEmitter();
  server.current = LIVE;
  server.sendToClient = (m) => { sent.push(m); return true; };
  const helper = new EventEmitter();
  helper.running = false;
  helper.send = () => {};
  helper.request = () => Promise.resolve({});
  const fileSend = new EventEmitter();
  fileSend.dragOn = false;
  fileSend.peerDrag = false;
  const kvm = withStubs(() => new Kvm({
    server, helper,
    getSettings: () => settings,
    clipboard: { sendIfChanged() {} },
    input: { releaseAll() {} },
    drop: { dragIn: {}, armDrag() {} },
    fileSend,
  }));
  return { kvm, server, sent };
}

// kvm.take: driving, so every take it handles is answered with a refusal.
{
  const { kvm, server, sent } = makeKvm();
  kvm.mode = 'driving';
  server.emit(`t:${P.T.KVM_TAKE}`, { t: P.T.KVM_TAKE, route: 1 }, LIVE);
  assert.ok(sent.some((m) => m.t === P.T.KVM_REFUSE), 'the live session’s take reaches the handler');
  sent.length = 0;
  server.emit(`t:${P.T.KVM_TAKE}`, { t: P.T.KVM_TAKE, route: 2 }, REPLACED);
  assert.strictEqual(sent.length, 0, 'a replaced socket cannot take');
}

// kvm.link: off, then on again from the live session.
{
  settings.kvm.linked = true;
  const { kvm, server } = makeKvm();
  server.emit(`t:${P.T.KVM_LINK}`, { t: P.T.KVM_LINK, on: false }, REPLACED);
  assert.strictEqual(kvm.linked, true, 'a replaced socket cannot unlink');
  server.emit(`t:${P.T.KVM_LINK}`, { t: P.T.KVM_LINK, on: false }, LIVE);
  assert.strictEqual(kvm.linked, false, 'the live session can unlink');
  settings.kvm.linked = true;
}

// kvm.layout: the other computer's side and place along it.
{
  settings.kvm.pcSide = 'right';
  settings.kvm.along = null;
  const { server } = makeKvm();
  const msg = { t: P.T.KVM_LAYOUT, pcSide: 'right', along: 5 };
  server.emit(`t:${P.T.KVM_LAYOUT}`, msg, REPLACED);
  assert.strictEqual(settings.kvm.pcSide, 'right', 'a replaced socket cannot change the layout');
  assert.strictEqual(settings.kvm.along, null);
  server.emit(`t:${P.T.KVM_LAYOUT}`, msg, LIVE);
  assert.strictEqual(settings.kvm.pcSide, 'left', 'the live session can change the layout');
  assert.strictEqual(settings.kvm.along, -5);
}

console.log('kvm replaced socket: only the live session takes, links or lays out');

// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// A phone message changes the mesh phone bridge only when its view arrived on the live outbound
// socket (#32). The mesh route delivers t: events as (message, view): view.conn is the socket the
// message arrived on, or null when that socket is not an ingress. A reconnect replaces the
// session's socket, and the old one can still deliver, so every listener that matches by device id
// alone (phone.input, adb.pair, phone.mirror.state, phone.sound.state, phone.sound, phone.mic,
// phone.mic.state) ignores such a view. Both conns null keep the old behaviour.
// Electron and the native screen are stubbed: no Electron launch and no device.
// Run: node mac/mesh/test/phone-bridge-live-socket.test.js
'use strict';

const assert = require('node:assert/strict');
const os = require('node:os');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const P = require('../../../shared/protocol.js');
const { runTests } = require('./lib/run.js');

const T = P.T;
const ANDROID = P.OS.ANDROID;
const IOS = P.OS.IOS;

// What NativeScreen.state received: the mirror tests read it.
const mirrorStates = [];
// Kept for the whole run: the bridge asks for electron's user data path when it is constructed.
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return { app: { getPath: () => os.tmpdir() } };
  if (request === '../../shared/nativescreen.js') return { NativeScreen: { state: (m) => mirrorStates.push(m) } };
  return realLoad.call(this, request, parent, isMain);
};
const { PhoneBridge } = require('../phone-bridge.js');

const socket = (name) => ({ name, readyState: 1, OPEN: 1 });
const view = (deviceId, os, conn, extra) => ({ deviceId, os, conn, ...extra });

// One bridge over a stub route (`server.current` is the live view) and a stub phone hub.
function make() {
  const server = new EventEmitter();
  let current = null;
  Object.defineProperty(server, 'current', { get: () => current });
  server.sendToClient = () => true;
  server.inject = () => {};
  const phone = new EventEmitter();
  phone.adb = null;
  phone.info = null;
  const bridge = new PhoneBridge({
    server,
    phone,
    getSettings: () => ({ phone: {}, audio: {} }),
    clipboard: null,
    adb: { available: false },
  });
  return { bridge, server, setCurrent: (v) => { current = v; } };
}

const tests = [
  ['phone.input on a replaced socket is ignored, on the live one it applies', () => {
    const h = make();
    const live = socket('live');
    const replaced = socket('replaced');
    h.setCurrent(view('ph1', ANDROID, live));
    h.server.emit(`t:${T.PHONE_INPUT}`, { t: T.PHONE_INPUT, on: true }, view('ph1', ANDROID, replaced));
    assert.equal(h.bridge.phoneInput, false, 'the replaced socket does not turn the input on');
    h.server.emit(`t:${T.PHONE_INPUT}`, { t: T.PHONE_INPUT, on: true }, view('ph1', ANDROID, live));
    assert.equal(h.bridge.phoneInput, true, 'the live socket turns it on');
  }],

  ['phone.input with both conns null runs as before', () => {
    const h = make();
    h.setCurrent(view('ph1', ANDROID, null));
    h.server.emit(`t:${T.PHONE_INPUT}`, { t: T.PHONE_INPUT, on: true }, view('ph1', ANDROID, null));
    assert.equal(h.bridge.phoneInput, true, 'nothing to compare: the message applies');
  }],

  ['adb.pair on a replaced socket is ignored, on the live one it pairs', () => {
    const h = make();
    const live = socket('live');
    const replaced = socket('replaced');
    h.setCurrent(view('ph1', ANDROID, live, { address: '192.168.1.5' }));
    const pairs = [];
    h.bridge.pair = (code, where) => pairs.push({ code, where });
    h.server.emit(`t:${T.ADB_PAIR}`, { t: T.ADB_PAIR, code: '123456', port: 5555 }, view('ph1', ANDROID, replaced, { address: '192.168.1.5' }));
    assert.deepEqual(pairs, [], 'the replaced socket does not pair');
    h.server.emit(`t:${T.ADB_PAIR}`, { t: T.ADB_PAIR, code: '123456', port: 5555 }, view('ph1', ANDROID, live, { address: '192.168.1.5' }));
    assert.deepEqual(pairs, [{ code: '123456', where: '192.168.1.5:5555' }], 'the live socket pairs');
  }],

  ['phone.mirror.state on a replaced socket is ignored, on the live one it reaches the screen', () => {
    const h = make();
    const live = socket('live');
    const replaced = socket('replaced');
    h.setCurrent(view('ph1', ANDROID, live));
    mirrorStates.length = 0;
    h.server.emit(`t:${T.PHONE_MIRROR_STATE}`, { t: T.PHONE_MIRROR_STATE, on: true }, view('ph1', ANDROID, replaced));
    assert.deepEqual(mirrorStates, [], 'the replaced socket does not reach the screen');
    h.server.emit(`t:${T.PHONE_MIRROR_STATE}`, { t: T.PHONE_MIRROR_STATE, on: true }, view('ph1', ANDROID, live));
    assert.deepEqual(mirrorStates, [{ t: T.PHONE_MIRROR_STATE, on: true }], 'the live socket reaches it');
  }],

  ['phone.sound.state on a replaced socket is ignored, on the live one it applies', () => {
    const h = make();
    const live = socket('live');
    const replaced = socket('replaced');
    h.setCurrent(view('ph1', ANDROID, live));
    h.server.emit(`t:${T.PHONE_SOUND_STATE}`, { t: T.PHONE_SOUND_STATE, on: true }, view('ph1', ANDROID, replaced));
    assert.equal(h.bridge.netSound.on, false, 'the replaced socket does not change the sound');
    h.server.emit(`t:${T.PHONE_SOUND_STATE}`, { t: T.PHONE_SOUND_STATE, on: true }, view('ph1', ANDROID, live));
    assert.equal(h.bridge.netSound.on, true, 'the live socket changes it');
  }],

  ['phone.sound on a replaced socket is ignored, on the live one it plays', () => {
    const h = make();
    const live = socket('live');
    const replaced = socket('replaced');
    h.setCurrent(view('ph1', ANDROID, live));
    const played = [];
    h.bridge.views = { netAudio: (m) => played.push(m) };
    h.bridge.netSound.asked = true;
    h.server.emit(`t:${T.PHONE_SOUND}`, { t: T.PHONE_SOUND, data: 'old' }, view('ph1', ANDROID, replaced));
    assert.deepEqual(played, [], 'the replaced socket plays nothing');
    h.server.emit(`t:${T.PHONE_SOUND}`, { t: T.PHONE_SOUND, data: 'live' }, view('ph1', ANDROID, live));
    assert.deepEqual(played, [{ t: T.PHONE_SOUND, data: 'live' }], 'the live socket plays');
  }],

  ['phone.mic on a replaced socket is ignored, on the live one it plays', () => {
    const h = make();
    const live = socket('live');
    const replaced = socket('replaced');
    h.setCurrent(view('ip1', IOS, live));
    const played = [];
    h.bridge.views = { netMicAudio: (m) => played.push(m) };
    h.server.emit(`t:${T.PHONE_MIC}`, { t: T.PHONE_MIC, data: 'old' }, view('ip1', IOS, replaced));
    assert.deepEqual(played, [], 'the replaced iPhone plays nothing');
    h.server.emit(`t:${T.PHONE_MIC}`, { t: T.PHONE_MIC, data: 'live' }, view('ip1', IOS, live));
    assert.deepEqual(played, [{ t: T.PHONE_MIC, data: 'live' }], 'the live iPhone plays');
  }],

  ['phone.mic.state on a replaced socket is ignored, on the live one it applies', () => {
    const h = make();
    const live = socket('live');
    const replaced = socket('replaced');
    h.setCurrent(view('ip1', IOS, live));
    h.server.emit(`t:${T.PHONE_MIC_STATE}`, { t: T.PHONE_MIC_STATE, on: true }, view('ip1', IOS, replaced));
    assert.equal(h.bridge.iosMic.on, false, 'the replaced iPhone does not change iosMic');
    h.server.emit(`t:${T.PHONE_MIC_STATE}`, { t: T.PHONE_MIC_STATE, on: true }, view('ip1', IOS, live));
    assert.equal(h.bridge.iosMic.on, true, 'the live iPhone changes it');
  }],
];

runTests(tests);

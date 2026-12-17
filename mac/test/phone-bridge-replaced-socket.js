// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/phone-bridge.js in one-to-one: _currentPhone matches the phone by object identity and
// device id, so a message carried on a replaced socket would still pass it while the same phone
// object is current. The Android handlers (phone.input, adb.pair, phone.mirror.state,
// phone.sound.state, phone.sound) must also drop a carried ws that is not the current phone's
// socket. A message with no ws (an injected one) keeps today's result, and a carried ws is
// dropped when current is null or has no ws.
// A real PhoneBridge with a fake server and no device, Electron or network.
// Run: node mac/test/phone-bridge-replaced-socket.js
'use strict';

const assert = require('assert');
const Module = require('module');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-phone-bridge-socket-'));
const mirrorStates = [];
// Electron's app path (the known-phones file) and the native screen window (nothing opens here).
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === '../shared/nativescreen.js' && parent && parent.filename.endsWith('/mac/phone-bridge.js')) {
    return { NativeScreen: { state: (m) => mirrorStates.push(m), closeAll() {} } };
  }
  if (request === 'electron') return { app: { getPath: () => userData } };
  return realLoad.call(this, request, parent, isMain);
};
const { PhoneBridge } = require('../phone-bridge.js');
const P = require('../../shared/protocol.js');
process.on('exit', () => fs.rmSync(userData, { recursive: true, force: true }));

const SOCKET = { name: 'socket-a' }; // the current phone's socket
const OTHER = { name: 'socket-b' }; // an old socket of the same session

function harness() {
  const server = new EventEmitter();
  server.current = null;
  server.sendToClient = () => true;
  server.inject = () => {};
  const phoneHub = new EventEmitter();
  phoneHub.info = null;
  phoneHub.adb = null;
  const settings = { phone: {}, audio: {}, clipboard: {} };
  const bridge = new PhoneBridge({ server, phone: phoneHub, getSettings: () => settings, clipboard: null });
  const sounds = [];
  bridge.views = {
    list: () => [], cameraState: () => null,
    netAudio: (m) => sounds.push(m),
    sound() {}, mic() {}, netMic() {}, netSound() {}, screenWithSound: false, closeAll() {},
  };
  const paired = [];
  bridge.pair = (code, where) => paired.push({ code, where });
  const current = { deviceId: 'phone-a', name: 'Phone A', os: P.OS.ANDROID, transport: 'ip', address: '10.0.0.2', ws: SOCKET };
  server.current = current;
  server.emit('client', current); // binds the phone: _boundId = 'phone-a'
  clearTimeout(bridge.kickTimer);
  clearInterval(bridge.pollTimer);
  bridge.pollTimer = null;
  return { server, bridge, current, paired, sounds };
}

const emit = (server, t, m, ctx, ws) => server.emit(`t:${t}`, m, ctx, ws);

// phone.input: the current phone's socket turns the input path on.
{
  const { server, bridge, current } = harness();
  bridge.phoneInput = false;
  emit(server, P.T.PHONE_INPUT, { on: true }, current, SOCKET);
  assert.strictEqual(bridge.phoneInput, true, 'the current phone’s socket turns input on');
  bridge.phoneInput = false;
  emit(server, P.T.PHONE_INPUT, { on: true }, current);
  assert.strictEqual(bridge.phoneInput, true, 'a missing ws keeps today’s result');
  bridge.phoneInput = false;
  emit(server, P.T.PHONE_INPUT, { on: true }, current, OTHER);
  assert.strictEqual(bridge.phoneInput, false, 'another socket cannot turn input on');
  current.ws = undefined;
  emit(server, P.T.PHONE_INPUT, { on: true }, current, SOCKET);
  assert.strictEqual(bridge.phoneInput, false, 'a carried ws with no current socket is dropped');
}

// adb.pair: the pairing code only from the current phone's socket.
{
  const { server, bridge, current, paired } = harness();
  emit(server, P.T.ADB_PAIR, { code: '123456', port: 37001 }, current, SOCKET);
  assert.deepStrictEqual(paired, [{ code: '123456', where: '10.0.0.2:37001' }], 'the current phone’s socket pairs');
  emit(server, P.T.ADB_PAIR, { code: '123456', port: 37001 }, current);
  assert.strictEqual(paired.length, 2, 'a missing ws keeps today’s result');
  emit(server, P.T.ADB_PAIR, { code: '654321', port: 37002 }, current, OTHER);
  assert.strictEqual(paired.length, 2, 'another socket cannot pair');
  current.ws = undefined;
  emit(server, P.T.ADB_PAIR, { code: '111111', port: 37003 }, current, SOCKET);
  assert.strictEqual(paired.length, 2, 'a carried ws with no current socket is dropped');
}

// phone.mirror.state: only the current phone's socket reaches its window.
{
  const { server, current } = harness();
  const state = { on: true, w: 1, h: 1 };
  mirrorStates.length = 0;
  emit(server, P.T.PHONE_MIRROR_STATE, state, current, SOCKET);
  assert.strictEqual(mirrorStates.length, 1, 'the current phone’s socket reaches the window');
  emit(server, P.T.PHONE_MIRROR_STATE, state, current);
  assert.strictEqual(mirrorStates.length, 2, 'a missing ws keeps today’s result');
  emit(server, P.T.PHONE_MIRROR_STATE, state, current, OTHER);
  assert.strictEqual(mirrorStates.length, 2, 'another socket cannot reach the window');
  current.ws = undefined;
  emit(server, P.T.PHONE_MIRROR_STATE, state, current, SOCKET);
  assert.strictEqual(mirrorStates.length, 2, 'a carried ws with no current socket is dropped');
}

// phone.sound.state: only the current phone's socket changes the sound state.
{
  const { server, bridge, current } = harness();
  const state = (ws) => emit(server, P.T.PHONE_SOUND_STATE, { on: true }, current, ws);
  bridge.netSound.on = false;
  state(SOCKET);
  assert.strictEqual(bridge.netSound.on, true, 'the current phone’s socket changes the sound state');
  bridge.netSound.on = false;
  state();
  assert.strictEqual(bridge.netSound.on, true, 'a missing ws keeps today’s result');
  bridge.netSound.on = false;
  state(OTHER);
  assert.strictEqual(bridge.netSound.on, false, 'another socket cannot change the sound state');
  current.ws = undefined;
  state(SOCKET);
  assert.strictEqual(bridge.netSound.on, false, 'a carried ws with no current socket is dropped');
}

// phone.sound: only the current phone's socket plays into the window.
{
  const { server, bridge, current, sounds } = harness();
  bridge.netSound.asked = true;
  const sound = (ws) => emit(server, P.T.PHONE_SOUND, { chunk: 'x' }, current, ws);
  sound(SOCKET);
  assert.strictEqual(sounds.length, 1, 'the current phone’s socket plays');
  sound();
  assert.strictEqual(sounds.length, 2, 'a missing ws keeps today’s result');
  sound(OTHER);
  assert.strictEqual(sounds.length, 2, 'another socket cannot play');
  current.ws = undefined;
  sound(SOCKET);
  assert.strictEqual(sounds.length, 2, 'a carried ws with no current socket is dropped');
}

// current null: a carried ws has no current phone socket to match.
{
  const { server, bridge, current } = harness();
  server.current = null;
  bridge.phoneInput = false;
  emit(server, P.T.PHONE_INPUT, { on: true }, current, SOCKET);
  assert.strictEqual(bridge.phoneInput, false, 'a carried ws with no current phone is dropped');
}

console.log('phone bridge replaced socket: a stale socket cannot act for the current phone');

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Multi-device audio and mirror state: mac/mesh/phone-bridge.js accepts phone.mirror.state,
// phone.sound.state, phone.sound, phone.mic and phone.mic.state only from the phone this bridge
// drives. A mesh view is a new object for every message, so the match is the live device id
// (drives()), never object identity. drives() counts an Android phone; an iPhone's current view is
// matched by id too, so its mirror state and microphone keep working. The iPhone's microphone is
// still iOS-only and its mirror state still needs the live socket.
// Offline: Electron, adb, scrcpy and the native screen are stubs.
// Run with: node mac/test/phone-bridge-audio-owner.js
// Mutation check: PHONE_BRIDGE=../mesh/phone-bridge-copy.js node mac/test/phone-bridge-audio-owner.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');

const mirror = [];
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-mesh-phone-audio-'));
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  const file = (parent && parent.filename) || '';
  const fromBridge = /\/mesh\/phone-bridge[^/]*\.js$/.test(file);
  if (request === 'electron') return { app: { getPath: () => userData } };
  if (fromBridge && request === '../scrcpy') {
    return { Session: class {}, ACTION: { MOVE: 2, HOVER_MOVE: 7, HOVER_EXIT: 10 } };
  }
  if (fromBridge && request === '../../shared/nativescreen.js') {
    return { NativeScreen: { state(m, server) { mirror.push({ m, server }); } } };
  }
  return realLoad.call(this, request, parent, isMain);
};
const { PhoneBridge } = require(process.env.PHONE_BRIDGE || '../mesh/phone-bridge.js');
const P = require('../../shared/protocol.js');
process.on('exit', () => fs.rmSync(userData, { recursive: true, force: true }));

function fixture() {
  const server = new EventEmitter();
  server.current = null;
  server.sendToClient = () => {};
  server.inject = () => {};
  const phone = new EventEmitter();
  phone.info = null;
  phone.adb = null;
  const adb = {
    available: true,
    wake() {},
    devices: async () => [],
    connect: async () => ({ ok: false, text: '' }),
    disconnect: async () => ({ ok: true, text: '' }),
    mdns: async () => [],
    shell: async () => ({ out: '', err: '' }),
    run: async () => ({ code: 0, out: '', err: '' }),
    pair: async () => ({ ok: false, text: '' }),
  };
  const settings = { phone: {}, audio: {}, kvm: {} };
  const bridge = new PhoneBridge({ server, phone, getSettings: () => settings, clipboard: null, adb });
  bridge.adb = adb;
  const audio = [];
  const mic = [];
  bridge.views = { netAudio: (m) => audio.push(m), netMicAudio: (m) => mic.push(m) };
  clearInterval(bridge.pollTimer);
  clearTimeout(bridge.kickTimer);
  return { bridge, server, phone, audio, mic, settings };
}

const phoneCtx = (id, osName = P.OS.ANDROID, extra = {}) => ({ deviceId: id, os: osName, ...extra });
const send = (server, type, m, ctx) => server.emit(`t:${type}`, m, ctx);

// An Android phone is current: only its own fresh view is accepted for the Android messages,
// and an iPhone's microphone is not taken meanwhile.
{
  const f = fixture();
  const current = phoneCtx('phone-a');
  f.server.current = current;

  mirror.length = 0;
  send(f.server, P.T.PHONE_MIRROR_STATE, { on: true }, { ...current });
  assert.equal(mirror.length, 1, 'the driven Android phone’s mirror state is delivered');
  send(f.server, P.T.PHONE_MIRROR_STATE, { on: true }, phoneCtx('phone-b'));
  assert.equal(mirror.length, 1, 'another phone’s mirror state changes nothing');
  send(f.server, P.T.PHONE_MIRROR_STATE, { on: true }, phoneCtx('phone-a', P.OS.MAC));
  assert.equal(mirror.length, 1, 'mirror state stays a phone’s message');

  send(f.server, P.T.PHONE_SOUND_STATE, { on: true, waiting: true, error: 'no' }, { ...current });
  assert.deepEqual(f.bridge.netSound, { asked: false, on: true, waiting: true, error: 'no' });
  send(f.server, P.T.PHONE_SOUND_STATE, { on: false }, phoneCtx('phone-b'));
  assert.equal(f.bridge.netSound.on, true, 'another phone’s sound state changes nothing');
  send(f.server, P.T.PHONE_SOUND_STATE, { on: false }, phoneCtx('phone-a', P.OS.IOS));
  assert.equal(f.bridge.netSound.on, true, 'sound state stays an Android phone’s message');

  f.bridge.netSound.asked = true;
  send(f.server, P.T.PHONE_SOUND, { p: ['a'] }, { ...current });
  assert.equal(f.audio.length, 1, 'the driven phone’s sound reaches its window');
  send(f.server, P.T.PHONE_SOUND, { p: ['b'] }, phoneCtx('phone-b'));
  assert.equal(f.audio.length, 1, 'another phone’s sound reaches nothing');
  send(f.server, P.T.PHONE_SOUND, { p: ['c'] }, phoneCtx('phone-a', P.OS.IOS));
  assert.equal(f.audio.length, 1, 'sound stays an Android phone’s message');
  f.bridge.netSound.asked = false;
  send(f.server, P.T.PHONE_SOUND, { p: ['d'] }, { ...current });
  assert.equal(f.audio.length, 1, 'sound nobody asked for is dropped');

  send(f.server, P.T.PHONE_MIC, { p: ['e'] }, phoneCtx('phone-a', P.OS.IOS));
  assert.equal(f.mic.length, 0, 'an iPhone’s microphone is not taken while an Android phone is current');
}

// An iPhone is current: its own fresh view is accepted for the microphone and for mirror state on
// its live socket only. Another socket of the same iPhone, another iPhone, and an Android context,
// change nothing.
{
  const f = fixture();
  const live = {}; // the socket the iPhone's session is on now
  const current = { ...phoneCtx('iphone-a', P.OS.IOS), conn: live };
  f.server.current = current;

  mirror.length = 0;
  send(f.server, P.T.PHONE_MIRROR_STATE, { on: true }, { ...current });
  assert.equal(mirror.length, 1, 'the driven iPhone’s mirror state is delivered on its live socket');
  send(f.server, P.T.PHONE_MIRROR_STATE, { on: true }, { ...current, conn: {} });
  assert.equal(mirror.length, 1, 'another socket of the same iPhone delivers no mirror state');
  send(f.server, P.T.PHONE_MIRROR_STATE, { on: true }, { deviceId: current.deviceId, os: current.os });
  assert.equal(mirror.length, 1, 'an iPhone’s mirror state without its live socket changes nothing');
  send(f.server, P.T.PHONE_MIRROR_STATE, { on: true }, { ...current, deviceId: 'iphone-b' });
  assert.equal(mirror.length, 1, 'another iPhone’s mirror state changes nothing');
  send(f.server, P.T.PHONE_MIRROR_STATE, { on: true }, { os: P.OS.IOS, conn: live });
  assert.equal(mirror.length, 1, 'mirror state with no device id changes nothing');

  send(f.server, P.T.PHONE_MIC, { p: ['a'] }, { ...current });
  assert.equal(f.mic.length, 1, 'the driven iPhone’s microphone is delivered');
  send(f.server, P.T.PHONE_MIC, { p: ['b'] }, { ...current, deviceId: 'iphone-b' });
  assert.equal(f.mic.length, 1, 'another iPhone’s microphone reaches nothing');
  send(f.server, P.T.PHONE_MIC, { p: ['c'] }, phoneCtx('iphone-a', P.OS.ANDROID));
  assert.equal(f.mic.length, 1, 'the microphone stays an iPhone’s message');

  send(f.server, P.T.PHONE_MIC_STATE, { on: true, error: 'x' }, { ...current });
  assert.deepEqual(f.bridge.iosMic, { asked: false, on: true, error: 'x' });
  send(f.server, P.T.PHONE_MIC_STATE, { on: false }, { ...current, deviceId: 'iphone-b' });
  assert.equal(f.bridge.iosMic.on, true, 'another iPhone’s microphone state changes nothing');
  send(f.server, P.T.PHONE_MIC_STATE, { on: false }, phoneCtx('iphone-a', P.OS.ANDROID));
  assert.equal(f.bridge.iosMic.on, true, 'the microphone state stays an iPhone’s message');

  f.bridge.netSound.asked = true;
  send(f.server, P.T.PHONE_SOUND, { p: ['d'] }, phoneCtx('iphone-a', P.OS.ANDROID));
  assert.equal(f.audio.length, 0, 'an Android phone’s sound is not taken while an iPhone is current');
  send(f.server, P.T.PHONE_SOUND_STATE, { on: true }, phoneCtx('iphone-a', P.OS.ANDROID));
  assert.equal(f.bridge.netSound.on, false, 'an Android phone’s sound state changes nothing while an iPhone is current');
}

// No phone current: nothing is delivered.
{
  const f = fixture();
  mirror.length = 0;
  send(f.server, P.T.PHONE_MIRROR_STATE, { on: true }, phoneCtx('phone-a', P.OS.IOS, { conn: {} }));
  assert.equal(mirror.length, 0, 'with no phone current no mirror state is delivered');
  f.bridge.netSound.asked = true;
  send(f.server, P.T.PHONE_SOUND, { p: ['a'] }, phoneCtx('phone-a'));
  assert.equal(f.audio.length, 0, 'with no phone current no sound is played');
  send(f.server, P.T.PHONE_MIC, { p: ['b'] }, phoneCtx('phone-a', P.OS.IOS));
  assert.equal(f.mic.length, 0, 'with no phone current no microphone is played');
}

console.log('mesh phone audio owner ok');

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone's microphone (phone.mic / phone.mic.state): only its live primary socket may play
// audio here or change iosMic. A replaced iPhone, or a resumed session's fallback socket, must
// do neither, while a message with no ws from the live iPhone still applies.
// Electron, adb and the phone hub are stubbed: no Electron launch and no device.
// Run: node mac/test/phone-mic-replaced-socket.js
'use strict';

const assert = require('node:assert/strict');
const os = require('node:os');
const Module = require('module');
const { EventEmitter } = require('events');

const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return { app: { getPath: () => os.tmpdir() } };
  if (request === './adb') return { Adb: class {} };
  if (request === './embedded-adb') return { EmbeddedAdb: class { constructor() {} } };
  if (request === './scrcpy') return { Session: class {}, ACTION: {} };
  return realLoad.call(this, request, parent, isMain);
};
const P = require('../../shared/protocol.js');
const { PhoneBridge } = require('../phone-bridge.js');

const socket = (name) => ({ name, readyState: 1, OPEN: 1 });
const ios = (ws, extra) => ({ os: P.OS.IOS, ws, ...extra });

const server = new EventEmitter();
server.current = null;
server.sendToClient = () => true;
server.inject = () => {};
const phone = new EventEmitter(); // the phone hub
phone.adb = null;
phone.info = null;
const bridge = new PhoneBridge({
  server,
  phone,
  getSettings: () => ({ phone: {}, audio: {} }),
  clipboard: null,
});
Module._load = realLoad;
const played = [];
bridge.views = {
  netMicAudio: (m) => played.push(m),
  list: () => [],
  closeAll() {},
  releaseAppPanel() {},
  sound() {},
  mic() {},
  netSound() {},
  netMic() {},
};

const mic = (m, ctx, ws) => (ws === undefined ? server.emit(`t:${P.T.PHONE_MIC}`, m, ctx) : server.emit(`t:${P.T.PHONE_MIC}`, m, ctx, ws));
const state = (m, ctx, ws) => (ws === undefined ? server.emit(`t:${P.T.PHONE_MIC_STATE}`, m, ctx) : server.emit(`t:${P.T.PHONE_MIC_STATE}`, m, ctx, ws));

// The live iPhone on its primary socket: mic audio plays and iosMic follows.
const primary = socket('primary');
const alt = socket('alt');
const live = ios(primary);
server.current = live;
mic({ on: true }, live, primary);
assert.deepEqual(played, [{ on: true }], 'the live iPhone’s mic plays');
state({ on: true }, live, primary);
assert.equal(bridge.iosMic.on, true, 'the live iPhone changes iosMic');

// A replaced iPhone (its context is still around, its socket is not the session's) does nothing.
played.length = 0;
const replaced = ios(socket('replaced'));
mic({ on: true }, replaced, replaced.ws);
state({ on: false, error: 'replaced' }, replaced, replaced.ws);
assert.deepEqual(played, [], 'a replaced iPhone plays nothing');
assert.deepEqual(bridge.iosMic, { asked: false, on: true, error: '' }, 'a replaced iPhone does not change iosMic');

// The resumed session's fallback socket is the same context, another socket: nothing either.
mic({ on: true }, live, alt);
state({ on: false, error: 'fallback' }, live, alt);
assert.deepEqual(played, [], 'a fallback socket plays nothing');
assert.deepEqual(bridge.iosMic, { asked: false, on: true, error: '' }, 'a fallback socket does not change iosMic');

// A message with no ws for the live iPhone still applies.
mic({ on: true }, live);
assert.deepEqual(played, [{ on: true }], 'no ws from the live iPhone still plays');
state({ on: false }, live);
assert.equal(bridge.iosMic.on, false, 'no ws from the live iPhone still changes iosMic');

// A non-iOS context does nothing, even on the live socket.
played.length = 0;
const android = { os: P.OS.ANDROID, ws: primary };
mic({ on: true }, android, primary);
state({ on: true, error: 'android' }, android, primary);
assert.deepEqual(played, [], 'a non-iOS context plays nothing');
assert.deepEqual(bridge.iosMic, { asked: false, on: false, error: '' }, 'a non-iOS context does not change iosMic');

// With no session current, an unreleased context still acts; a released one does not.
server.current = null;
const unreleased = ios(socket('unreleased'), { released: false });
mic({ on: true }, unreleased, unreleased.ws);
state({ on: true }, unreleased);
assert.deepEqual(played, [{ on: true }], 'with no live session an unreleased context still plays');
assert.equal(bridge.iosMic.on, true, 'with no live session an unreleased context still changes iosMic');
played.length = 0;
const released = ios(socket('released'), { released: true });
mic({ on: true }, released, released.ws);
state({ on: false }, released, released.ws);
assert.deepEqual(played, [], 'a released context plays nothing');
assert.equal(bridge.iosMic.on, true, 'a released context does not change iosMic');

console.log('phone mic replaced socket: only the live iPhone socket plays or changes iosMic');

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Regression tests for:
//   - PhoneInput throttled move retention & flush (on timer / UP / stop)
//   - NativeScreen Quick Settings simple action & cleanup
//   - Bridge mouse injection (HOVER_EXIT + FINGER -2 for left touch on scrcpy / NativeScreen)
//   - Launcher sends only ALL_APPS in both ADB and Accessibility modes
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PhoneInput, POINTER_FINGER } = require('../phoneinput.js');
const { NativeScreen } = require('../nativescreen.js');
const P = require('../protocol.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ACTION = { DOWN: 0, UP: 1, MOVE: 2, HOVER_MOVE: 7, HOVER_EXIT: 10 };
const ANDROID_ALL_APPS = 284;

async function testThrottledMoveRetention() {
  const sent = [];
  const input = new PhoneInput((m) => sent.push(m));

  input.mouse(ACTION.DOWN, 10, 20, 1080, 2400, 1, 1);
  input.mouse(ACTION.MOVE, 30, 40, 1080, 2400, 0, 1); // sent immediately (lastMove was 0)
  input.mouse(ACTION.MOVE, 50, 60, 1080, 2400, 0, 1); // throttled
  input.mouse(ACTION.MOVE, 90, 100, 1080, 2400, 0, 1); // overwrites pending throttled move

  assert.deepStrictEqual(sent, [
    { t: P.T.PHONE_IN, a: 'd', x: 10, y: 20 },
    { t: P.T.PHONE_IN, a: 'm', x: 30, y: 40 },
  ], 'only first move passes immediately while newer moves are retained');

  await wait(45);
  assert.deepStrictEqual(sent, [
    { t: P.T.PHONE_IN, a: 'd', x: 10, y: 20 },
    { t: P.T.PHONE_IN, a: 'm', x: 30, y: 40 },
    { t: P.T.PHONE_IN, a: 'm', x: 90, y: 100 },
  ], 'latest throttled move flushes on timer');

  // Pending move inside window flushes before UP so drag endpoint is never dropped.
  input.mouse(ACTION.MOVE, 120, 140, 1080, 2400, 0, 1);
  input.mouse(ACTION.MOVE, 150, 180, 1080, 2400, 0, 1);
  input.mouse(ACTION.UP, 150, 180, 1080, 2400, 1, 0);
  assert.deepStrictEqual(sent.slice(-2), [
    { t: P.T.PHONE_IN, a: 'm', x: 150, y: 180 },
    { t: P.T.PHONE_IN, a: 'u', x: 150, y: 180 },
  ], 'pending move flushes before UP');

  // stop() cancels any queued move timer cleanly.
  await wait(40);
  const countBeforeStop = sent.length;
  input.mouse(ACTION.DOWN, 10, 10, 1080, 2400, 1, 1);
  input.mouse(ACTION.MOVE, 20, 20, 1080, 2400, 0, 1);
  input.mouse(ACTION.MOVE, 30, 30, 1080, 2400, 0, 1);
  input.stop();
  await wait(45);
  assert.strictEqual(sent.length, countBeforeStop + 2, 'stop cancels pending throttled move');
}

function testQueuedMoveOwner() {
  const sent = [];
  let owner = {};
  const input = new PhoneInput((m, target) => sent.push({ m, target }), () => owner);
  input.lastMove = Date.now() + 1000; // keep the whole burst inside the throttle window
  input.mouse(ACTION.MOVE, 1, 2);
  const queued = input.pendingMove;
  const latest = owner = {};
  input.mouse(ACTION.MOVE, 3, 4);
  assert.strictEqual(input.pendingMove, queued);
  owner = {};
  input.mouse(ACTION.UP, 5, 6, 1080, 2400, 1, 0);
  assert.deepStrictEqual(sent.map(({ m }) => [m.a, m.x, m.y]), [['m', 3, 4], ['u', 5, 6]]);
  assert.strictEqual(sent[0].target, latest);
  assert.strictEqual(sent[1].target, owner);
  assert.strictEqual(input.moveTimer, null);
}

function testNativeScreenSimpleAndStop() {
  const sent = [];
  const server = new EventEmitter();
  server.current = { os: P.OS.ANDROID };
  server.sendToClient = (m) => sent.push(m);
  const ns = new NativeScreen(server, {});
  ns.simple(6); // EXPAND_SETTINGS
  assert.ok(sent.some((m) => m.t === P.T.PHONE_IN && m.a === 'qs'), 'EXPAND_SETTINGS forwards Quick Settings action');

  ns.input.mouse(ACTION.DOWN, 5, 5, 100, 100, 1, 1);
  ns.input.mouse(ACTION.MOVE, 15, 15, 100, 100, 0, 1);
  ns.input.mouse(ACTION.MOVE, 25, 25, 100, 100, 0, 1);
  const beforeClose = sent.length;
  ns.stop();
  assert.strictEqual(ns.input.pendingMove, null, 'NativeScreen.stop clears PhoneInput pendingMove');
  assert.strictEqual(ns.input.moveTimer, null, 'NativeScreen.stop clears PhoneInput moveTimer');
  assert.ok(sent.length >= beforeClose, 'stop completes cleanly');
}

function testBridgeMouseAndLauncherModes() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-bridge-test-'));
  const realLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return { app: { getPath: () => userData }, BrowserWindow: class {}, screen: {}, clipboard: {} };
    return realLoad.call(this, request, parent, isMain);
  };
  try {
    for (const dir of ['mac', path.join('mac', 'mesh')]) {
      const { PhoneBridge } = require(path.join(__dirname, '..', '..', dir, 'phone-bridge.js'));
      const server = new EventEmitter();
      server.current = { deviceId: 'ph-1', name: 'Moto G64', os: P.OS.ANDROID, transport: 'ip', address: '172.25.197.119' };
      const sent = [];
      server.sendToClient = (m) => sent.push(m);
      server.inject = () => {};
      const phone = new EventEmitter();
      phone.info = { sdk: 35, caps: ['mirror.native'], display: { w: 1080, h: 2400, dpi: 400 } };
      phone._reset = () => {};
      const settings = { phone: { input: 'adb', inputPicked: true, hover: true }, audio: {}, kvm: {} };

      const adbCalls = [];
      const adbStub = {
        available: true,
        wake() {},
        stop() {},
        close() {},
        async shell(serial, cmd) {
          adbCalls.push({ serial, cmd });
          return { code: 0, out: '' };
        },
      };

      const bridge = new PhoneBridge({ server, phone, getSettings: () => settings, clipboard: null });
      bridge.adb = adbStub;
      bridge.views = new Proxy({ closeAll() {}, list: () => [] }, { get: (t, k) => (k in t ? t[k] : () => {}) });
      server.emit('client', server.current);

      // 1. ADB mode mouse injection: HOVER_EXIT + FINGER (-2) touch down/move/up for Notification Shade, Quick Center & PiP
      const events = [];
      bridge.serial = '172.25.197.119:5555';
      bridge.state = 'ready';
      bridge.control = {
        closed: false,
        stop() { this.closed = true; },
        mouse(action, x, y, w, h, ab, btns) { events.push({ kind: 'mouse', action, x, y, ab, btns }); },
        touch(action, pid, x, y, w, h, p) { events.push({ kind: 'touch', action, pid, x, y, p }); },
        tap(key) { events.push({ kind: 'tap', key }); },
        backOrScreenOn() {},
      };
      bridge.kvm = { mouse: true, x: 540, y: 12, buttons: 0, route: 'r1' };

      bridge._hover(); // HOVER_MOVE (-1 via mouse)
      bridge._button({ t: P.T.K_DOWN, b: 0 }); // left down -> HOVER_EXIT + FINGER DOWN
      bridge.kvm.x = 540;
      bridge.kvm.y = 650;
      bridge._hover(); // drag -> FINGER MOVE
      bridge._button({ t: P.T.K_UP, b: 0 }); // left up -> FINGER UP

      assert.deepStrictEqual(events, [
        { kind: 'mouse', action: ACTION.HOVER_MOVE, x: 540, y: 12, ab: 0, btns: 0 },
        { kind: 'mouse', action: ACTION.HOVER_EXIT, x: 540, y: 12, ab: 0, btns: 0 },
        { kind: 'touch', action: ACTION.DOWN, pid: POINTER_FINGER, x: 540, y: 12, p: 1 },
        { kind: 'touch', action: ACTION.MOVE, pid: POINTER_FINGER, x: 540, y: 650, p: 1 },
        { kind: 'touch', action: ACTION.UP, pid: POINTER_FINGER, x: 540, y: 650, p: 0 },
      ], `${dir}: ADB left-click exits hover and injects FINGER (-2) for SystemUI/PiP`);

      // The fork keeps the same ALL_APPS key on both routes. PR #468's Home fallback
      // would navigate away from the open app even when the drawer is unavailable.
      events.length = 0;
      adbCalls.length = 0;
      phone.info.sdk = 29;
      bridge._gesture({ g: 'launcher', phase: 'end' });
      assert.deepStrictEqual(events, [{ kind: 'tap', key: ANDROID_ALL_APPS }], `${dir}: ADB sends only ALL_APPS`);
      assert.deepStrictEqual(adbCalls, [], `${dir}: ADB launcher makes no shell calls`);

      settings.phone.input = 'phone';
      bridge.phoneInput = true;
      sent.length = 0;
      bridge._gesture({ g: 'launcher', phase: 'end' });
      assert.deepStrictEqual(sent, [1, 0].map((d) => (
        { t: P.T.PHONE_IN, a: 'k', d, k: ANDROID_ALL_APPS, m: 0 }
      )), `${dir}: Accessibility sends only ALL_APPS`);

      // Ensure _stopAll stops throttled move timer cleanly
      bridge.input.mouse(ACTION.DOWN, 1, 1, 100, 100, 1, 1);
      bridge.input.mouse(ACTION.MOVE, 5, 5, 100, 100, 0, 1);
      bridge.input.mouse(ACTION.MOVE, 9, 9, 100, 100, 0, 1);
      server.current = null;
      bridge._stopAll('');
      clearTimeout(bridge.kickTimer);
      clearTimeout(bridge.pointerTimer);
      assert.strictEqual(bridge.input.pendingMove, null, `${dir}: _stopAll clears PhoneInput pendingMove`);
    }
  } finally {
    Module._load = realLoad;
    fs.rmSync(userData, { recursive: true, force: true });
  }
}

(async () => {
  await testThrottledMoveRetention();
  testQueuedMoveOwner();
  testNativeScreenSimpleAndStop();
  testBridgeMouseAndLauncherModes();
  console.log('phoneinput + bridge launcher/mouse tests ok');
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

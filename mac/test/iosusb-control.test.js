// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A cabled iPhone on iOS 27 (mac/iosusb.js with ios-control's helper): the phone window's input as
// the helper's commands, and the H.265 codec string the window's decoder gets from the helper's
// config packet (an iPhone SE's, as it sent it).
// Run with: node --test mac/test/iosusb-control.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const { IosUsbScreen } = require('../../shared/iosusb.js');
const { ACTION, TYPE } = require('../scrcpy');
const { ANDROID } = require('../android-keys.js');

// VPS, SPS and PPS from an iPhone SE on iOS 27.2.1 (750×1334, coded as 752×1344).
const SE_CONFIG = Buffer.from('0000000140010c01ffff016000000300b000000300000300780cc09000000001420101016000000300b00000030000030078a005e20054162033b914862e7f13f0bfa1bf50ffaa08fd5413faaa0afd55417faaaa0cfd5554a6e040404010000000014401c072f05b24', 'hex');

function screen() {
  const s = new IosUsbScreen({ id: 'udid', control: true });
  const sent = [];
  s.controlled = true;
  s.proc = { stdin: { write: (l) => sent.push(JSON.parse(l)), end() {} }, kill() {} };
  return { s, sent };
}

// The window's left button (phoneview-renderer.js's FINGER: scrcpy's generic finger).
const FINGER = -2;

test('the mouse is one finger, across the picture', () => {
  const { s, sent } = screen();
  s.touch(ACTION.HOVER_MOVE, -1, 10, 10, 750, 1334);
  s.touch(ACTION.MOVE, FINGER, 10, 10, 750, 1334); // no finger down yet
  s.touch(ACTION.DOWN, FINGER, 375, 667, 750, 1334);
  s.touch(ACTION.MOVE, 1, 0, 0, 750, 1334); // a second finger: one at a time
  s.touch(ACTION.MOVE, FINGER, 750, 1334, 750, 1334);
  s.touch(ACTION.UP, FINGER, 900, 1400, 750, 1334);
  assert.deepStrictEqual(sent, [
    { op: 'touch', s: 'down', x: 0.5, y: 0.5 },
    { op: 'touch', s: 'move', x: 1, y: 1 },
    { op: 'touch', s: 'up', x: 1, y: 1 },
  ]);
});

test('keys go by their place, buttons by name, Recents is two presses of home', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { s, sent } = screen();
  assert.strictEqual(s.keyCode('KeyA', true), true);
  s.keyCode('ShiftLeft', false);
  assert.strictEqual(s.keyCode('Fn', true), false);
  s.tap(ANDROID.HOME);
  s.tap(ANDROID.POWER);
  s.tap(ANDROID.BACK); // iOS has none
  s.tap(ANDROID.APP_SWITCH);
  t.mock.timers.tick(200);
  assert.deepStrictEqual(sent, [
    { op: 'key', u: 0x04, s: 'down' },
    { op: 'key', u: 0xe1, s: 'up' },
    { op: 'button', b: 'home', s: 'press' },
    { op: 'button', b: 'lock', s: 'press' },
    { op: 'button', b: 'home', s: 'press' },
    { op: 'button', b: 'home', s: 'press' },
  ]);
});

test('text is typed key by key, Shift around capitals; a keyframe only for RESET_VIDEO', () => {
  const { s, sent } = screen();
  s.text('Hi!é');
  s.simple(TYPE.ROTATE);
  s.simple(TYPE.RESET_VIDEO);
  assert.deepStrictEqual(sent.map((m) => m.op === 'key' ? `${m.u.toString(16)}${m.s === 'down' ? 'v' : '^'}` : m.op), [
    'e1v', 'bv', 'b^', 'e1^', // H
    'cv', 'c^', // i
    'e1v', '1ev', '1e^', 'e1^', // !
    'keyframe',
  ]);
});

test('the wheel is a short drag from the pointer, the content following it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { s, sent } = screen();
  s.scroll(375, 667, 750, 1334, 0, 2); // up: the finger moves down
  // Each move schedules the next one relative to the current clock.
  for (let i = 0; i < 300; i++) t.mock.timers.tick(1);
  assert.strictEqual(sent[0].s, 'down');
  assert.deepStrictEqual({ x: sent[0].x, y: sent[0].y }, { x: 0.5, y: 0.5 });
  const up = sent[sent.length - 1];
  assert.strictEqual(up.s, 'up');
  assert.ok(Math.abs(up.y - 0.62) < 1e-9 && up.x === 0.5, JSON.stringify(up));
  s.stop();
});

test('without the helper running, input goes nowhere', () => {
  const s = new IosUsbScreen({ id: '' });
  s.proc = { stdin: { write: () => assert.fail('wrote'), end() {} }, kill() {} };
  s.touch(ACTION.DOWN, -1, 1, 1, 2, 2);
  s.tap(ANDROID.HOME);
});

test("the window's decoder gets an hvc1 codec string from the helper's config", () => {
  const code = fs.readFileSync(path.join(__dirname, '../phoneview-renderer.js'), 'utf8');
  const hevcCodecOf = new Function(`${code.slice(code.indexOf('function hevcCodecOf'), code.indexOf('let rail = null'))}; return hevcCodecOf;`)();
  assert.strictEqual(hevcCodecOf(new Uint8Array(SE_CONFIG)), 'hvc1.1.6.L120.B0');
  assert.strictEqual(hevcCodecOf(new Uint8Array([0, 0, 0, 1, 0x67, 0x42, 0xe0, 0x1f, 0, 0])), null); // H.264's SPS
});


// Exercise the production window creation and input dispatch without opening Electron.
function viewer(options) {
  const source = fs.readFileSync(path.join(__dirname, '../phoneview.js'), 'utf8');
  const open = source.slice(source.indexOf('  _open({'), source.indexOf('\n  _send(v,'));
  const input = source.slice(source.indexOf('  _input(v, m)'), source.indexOf('\n  _swipe(', source.indexOf('  _input(v, m)')));
  const controls = source.slice(source.indexOf('  _controls(hasNavigation) {'), source.indexOf('\n  _chromeHeight('));
  assert.ok(open.startsWith('  _open({') && input.startsWith('  _input(v, m)') && controls.startsWith('  _controls(hasNavigation) {'));
  class Window extends EventEmitter {
    constructor() {
      super();
      this.webContents = new EventEmitter();
    }
    loadFile(_file, details) { this.query = details.query; }
    isDestroyed() { return false; }
  }
  const context = vm.createContext({
    BrowserWindow: Window, KeyState: class {}, path, __dirname: path.join(__dirname, '..'),
    P: require('../../shared/protocol.js'), T: require('../../shared/protocol.js').T,
    TYPE, ACTION, ANDROID, nextId: 1, quitting: false,
    handleIPad: () => false, stopIPad() {}, setImmediate() {},
    iosPhoneWindow: require('../../shared/phone-scroll.js').iosPhoneWindow,
  });
  vm.runInContext(`class Views { ${open} ${input} ${controls} }; this.Views = Views;`, context);
  const sent = [];
  const views = Object.assign(new context.Views(), {
    bridge: { serial: 'phone' }, server: { current: { deviceId: 'phone' } },
    views: new Map(), _send() {}, _opts: () => ({}), emit() {},
    mirrorDrag: { clear() {} },
    _i18n: () => ({ locale: 'en' }), _start: async () => {}, getSettings: () => ({ phone: {} }),
  });
  const v = views._open({ kind: 'screen', title: 'iPhone', width: 400, height: 800, ...options });
  v.size = { width: 750, height: 1334 };
  v.session = {
    touch: (...args) => sent.push(['touch', ...args]),
    scroll: (...args) => sent.push(['scroll', ...args]),
    keyCode: (...args) => sent.push(['key', ...args]),
    tap: (...args) => sent.push(['button', ...args]),
  };
  return { views, v, sent };
}

test('controllable USB and mesh relay screens enable viewer input and dispatch it to their session', () => {
  for (const options of [{ usb: 'udid', opts: { control: true } }, { relay: { id: 'ios-phone', host: 'mac' }, opts: {} }]) {
    const { views, v, sent } = viewer(options);
    assert.notStrictEqual(v.win.query.screenOS, 'ios', 'renderer must attach input listeners');
    views._input(v, { t: 'touch', action: ACTION.DOWN, pointer: FINGER, x: 375, y: 667 });
    views._input(v, { t: 'scroll', x: 375, y: 667, hs: 0, vs: 2 });
    views._input(v, { t: 'key', code: 'KeyA', down: true });
    views._input(v, { t: 'nav', key: 'home' });
    assert.deepStrictEqual(sent.map((event) => event[0]), ['touch', 'scroll', 'key', 'button']);
    assert.deepStrictEqual(sent[0].slice(1, 7), [ACTION.DOWN, FINGER, 375, 667, 750, 1334]);
    assert.deepStrictEqual(sent[2], ['key', 'KeyA', true]);
    assert.deepStrictEqual(sent[3], ['button', ANDROID.HOME]);
  }
});

test('view-only cable capture and Wi-Fi ReplayKit retain the renderer input guard', () => {
  for (const options of [{ usb: 'capture-id', opts: { control: false } }, { usb: 'legacy-capture-id' }, { native: true, ios: { pad: true }, opts: {} }]) {
    const { v } = viewer(options);
    assert.strictEqual(v.win.query.screenOS, 'ios', 'view-only streams keep input listeners disabled');
  }
});

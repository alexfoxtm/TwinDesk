// TwinDesk (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The 250 ms silence check of Multi-device cursor sharing runs only while input is shared: at home
// (no device driving this Mac or driven by it) it used to wake the app four times a second all day.
// Real Kvm instances (mac/mesh/kvm.js) with a fake helper, hub and clock.
// Run with: node mac/mesh/test/kvm-idle-tick.test.js  (NODE_PATH as in CI)
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { Kvm } = require('../kvm.js');

// ---- a clock the test drives: every interval is kept so its fires can be counted ----
const real = { setInterval, clearInterval };
let clock = null;
function fakeClock() {
  clock = { now: 0, timers: [], seq: 0 };
  global.setInterval = (fn, ms) => {
    const t = { id: ++clock.seq, fn, ms, at: clock.now + ms, runs: 0 };
    clock.timers.push(t);
    return t.id;
  };
  global.clearInterval = (id) => { clock.timers = clock.timers.filter((t) => t.id !== id); };
  return clock;
}
function advance(ms) {
  for (let i = 0; i < ms; i++) {
    clock.now++;
    for (const t of [...clock.timers]) {
      if (t.at > clock.now) continue;
      t.at += t.ms;
      t.runs++;
      t.fn();
    }
  }
}
function restoreClock() {
  global.setInterval = real.setInterval;
  global.clearInterval = real.clearInterval;
}

function make() {
  const bus = new EventEmitter();
  bus.onPeer = () => {};
  const hub = Object.assign(new EventEmitter(), { bus, sessions: new Map(), selectedId: null, device: { id: 'me', name: 'This Mac' }, setBusy() {}, setInputPeer() {} });
  const sent = [];
  const helper = Object.assign(new EventEmitter(), { running: false, send: (cmd, arg) => sent.push([cmd, arg]), request: () => Promise.resolve({}) });
  const drop = Object.assign(new EventEmitter(), { dragIn: {} });
  const settings = {
    kvm: { pcSide: 'right', mouse: true, keyboard: true, driveOther: true, beDriven: true, linked: true, linkedBy: {}, resistancePx: 120, speed: 1, gestures: true, hotkeySwitch: false, portalsOn: false },
    keys: { swapCtrlCmd: true, hotkey: 'AltRight', lockKeys: [] },
    phone: {},
  };
  const kvm = new Kvm({ hub, layoutSync: {}, helper, getSettings: () => settings, clipboard: {}, input: {}, drop, fileSend: new EventEmitter() });
  // The timer's runs are what is counted; what one run does is _tick's own work, covered elsewhere.
  const ticks = { n: 0 };
  kvm._tick = () => { ticks.n++; };
  return { kvm, ticks, sent };
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('at home no silence timer runs, a minute long', () => {
  fakeClock();
  try {
    const { kvm, ticks } = make();
    assert.strictEqual(clock.timers.length, 0, 'no timer at home');
    advance(60000);
    assert.strictEqual(ticks.n, 0, 'no tick in a minute at home');
    assert.strictEqual(kvm.mode, 'home');
  } finally { restoreClock(); }
});

test('driving starts one 250 ms timer: four ticks a second', () => {
  fakeClock();
  try {
    const { kvm, ticks } = make();
    kvm._setMode('driving', '');
    assert.deepStrictEqual(clock.timers.map((t) => t.ms), [250], 'one timer, 250 ms');
    advance(1000);
    assert.strictEqual(ticks.n, 4, 'four ticks in a second');
    kvm._setMode('driving', ''); // told again: no second timer
    assert.strictEqual(clock.timers.length, 1, 'still one timer');
  } finally { restoreClock(); }
});

test('back home the timer stops, and on again does not leave two', () => {
  fakeClock();
  try {
    const { kvm, ticks } = make();
    kvm._setMode('driving', '');
    advance(500);
    kvm._setMode('home', '');
    assert.strictEqual(clock.timers.length, 0, 'stopped at home');
    const at = ticks.n;
    advance(2000);
    assert.strictEqual(ticks.n, at, 'no tick after home');
    kvm._setMode('driving', '');
    assert.strictEqual(clock.timers.length, 1, 'on again: one timer, not two');
    advance(1000);
    assert.strictEqual(ticks.n - at, 4, 'four ticks a second again');
  } finally { restoreClock(); }
});

test('driven (the other device drives here) runs it too, and home ends it', () => {
  fakeClock();
  try {
    const { kvm, ticks } = make();
    kvm._setMode('driven', '');
    assert.strictEqual(clock.timers.length, 1, 'driven keeps the silence check');
    advance(500);
    assert.strictEqual(ticks.n, 2);
    kvm._setMode('home', '');
    assert.strictEqual(clock.timers.length, 0);
  } finally { restoreClock(); }
});

(async () => {
  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`passed: ${name}`);
    } catch (e) {
      failed++;
      console.log(`FAILED: ${name}\n${e.stack || e}`);
    }
  }
  process.exit(failed ? 1 : 0);
})();

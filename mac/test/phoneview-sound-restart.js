// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's sound and microphone play in hidden windows with an audio-only session each. When that
// session ends or never starts, a later poll opens a new one, at most about once every 5 s. A mirror
// window whose session ended no longer counts as the one that plays the phone's sound.
// Run: node mac/test/phoneview-sound-restart.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { test, after } = require('node:test');

class Window extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.webContents = new EventEmitter();
  }
  loadFile() {}
  isDestroyed() { return false; }
  isVisible() { return false; }
  isAlwaysOnTop() { return false; }
  isMinimized() { return false; }
  close() { this.emit('closed'); }
}
const sessions = [];
let startError = null;
class Session extends EventEmitter {
  constructor(_adb, _serial, opts) {
    super();
    Object.assign(this, { opts, closed: false });
    sessions.push(this);
  }
  async start() { if (startError) throw startError; }
  end(why) {
    if (this.closed) return;
    this.closed = true;
    this.emit('closed', why);
  }
  stop() { this.end('stopped'); }
}
const app = Object.assign(new EventEmitter(), { getLocale: () => 'en', getPath: () => '/tmp' });
const screen = { getPrimaryDisplay: () => ({ workAreaSize: { width: 1280, height: 900 } }) };
const realLoad = Module._load;
Module._load = function (name, ...args) {
  if (name === 'electron') return { app, screen, ipcMain: new EventEmitter(), BrowserWindow: Window, nativeImage: {} };
  if (name === './scrcpy') return { ...realLoad.call(this, name, ...args), Session };
  return realLoad.call(this, name, ...args);
};
const { PhoneViews } = require('../phoneview.js');
after(() => { Module._load = realLoad; });

function fixture(t) {
  sessions.length = 0;
  startError = null;
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const server = Object.assign(new EventEmitter(), { current: null });
  const bridge = Object.assign(new EventEmitter(), {
    serial: 'phone', adb: {}, via: 'wifi', sessionOpts: (_kind, o) => ({ ...o }), _tellPhone() {}, _sound() {},
  });
  const views = new PhoneViews({ server, bridge, phone: new EventEmitter(), getSettings: () => ({}) });
  t.after(() => views.closeAll());
  const kinds = () => [...views.views.values()].map((v) => v.kind);
  // The bridge polls every 3 s.
  const poll = (fn, times) => {
    for (let i = 0; i < times; i++) {
      t.mock.timers.tick(3000);
      fn();
    }
  };
  return { views, kinds, poll };
}
const settle = () => new Promise((r) => setImmediate(r));

for (const [kind, on] of [['sound', (v) => v.sound(true)], ['mic', (v) => v.mic(true, 'cable')]]) {
  test(`the phone's ${kind} starts again after its session ended`, (t) => {
    const { views, kinds, poll } = fixture(t);
    on(views);
    assert.equal(sessions.length, 1);
    poll(() => on(views), 3);
    assert.equal(sessions.length, 1, 'a session that runs is left alone');
    sessions[0].end('the connection closed');
    poll(() => on(views), 2);
    assert.equal(sessions.length, 2, 'it runs again');
    assert.deepEqual(kinds(), [kind], 'in one window');
    assert.equal(sessions[1].closed, false);
  });

  test(`a phone that always refuses its ${kind} is asked at most once every 5 s`, (t) => {
    const { views, poll } = fixture(t);
    on(views);
    sessions[0].end('no audio');
    on(views);
    on(views);
    assert.equal(sessions.length, 1, 'not again at once');
    for (let i = 0; i < 20; i++) poll(() => { on(views); sessions.at(-1).end('no audio'); }, 1); // 60 s
    assert.ok(sessions.length > 3, 'it is asked again');
    assert.ok(sessions.length <= 13, `${sessions.length} sessions in a minute`);
  });

  test(`the phone's ${kind} starts again after its session could not start`, async (t) => {
    const { views, poll } = fixture(t);
    startError = new Error('push: device offline');
    on(views);
    await settle();
    startError = null;
    poll(() => on(views), 3);
    assert.equal(sessions.length, 2);
    assert.equal(sessions[1].closed, false);
  });
}

test('an ended session whose sound is no longer wanted is not opened again', (t) => {
  const { views, kinds, poll } = fixture(t);
  views.sound(true);
  sessions[0].end('the connection closed');
  poll(() => views.sound(false), 3);
  assert.equal(sessions.length, 1);
  assert.deepEqual(kinds(), []);
});

test('a mirror window counts as playing the sound only while its session runs', (t) => {
  const { views } = fixture(t);
  views._open({ kind: 'screen', title: 'Phone', width: 400, height: 800, opts: { audio: true } });
  assert.equal(views.screenWithSound, true);
  sessions[0].end('the connection closed');
  assert.equal(views.screenWithSound, false);
});

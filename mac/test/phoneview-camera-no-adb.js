// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Pin for the port of upstream e23e39a4 (#469): asking for the phone camera while wireless
// debugging is not up shows the popup and opens nothing. Before the port, _open returned the
// boolean from bridge.emit('popup'), which is true when a popup listener exists, and openCamera
// then set .facing on that boolean and threw "Cannot create property 'facing' on boolean".
// Also: a front/back switch that worked after a retry leaves no error on the Camera page.
// Run: node mac/test/phoneview-camera-no-adb.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { test, after } = require('node:test');

const ipcMain = new EventEmitter();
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
  show() {}
  focus() {}
  close() { this.emit('closed'); }
}
const app = Object.assign(new EventEmitter(), {
  getLocale: () => 'en',
  getPath: () => '/tmp',
});
const screen = { getPrimaryDisplay: () => ({ workAreaSize: { width: 1280, height: 900 } }) };
const nativeImage = {};
const starts = []; // how each camera session's start ends: an error, or null
class Session extends EventEmitter {
  constructor(_adb, _serial, opts) { super(); Object.assign(this, { opts, closed: false }); }
  async start() {
    const e = starts.shift();
    if (e) throw e;
  }
  stop() {
    if (this.closed) return;
    this.closed = true;
    this.emit('closed', 'stopped');
  }
}
const realLoad = Module._load;
Module._load = function (name, ...args) {
  if (name === './scrcpy') return { ...realLoad.call(this, name, ...args), Session };
  if (name === 'electron') return { app, screen, ipcMain, BrowserWindow: Window, nativeImage };
  return realLoad.call(this, name, ...args);
};
const { PhoneViews } = require('../phoneview.js');
const P = require('../../shared/protocol.js');
after(() => { Module._load = realLoad; });

// A bridge with a popup listener: EventEmitter.emit then answers true, which is the value the
// unfixed _open returned to openCamera.
function fixture() {
  const server = new EventEmitter();
  server.current = null;
  const popups = [];
  const bridge = Object.assign(new EventEmitter(), {
    serial: '', // wireless debugging is not up
    sessionOpts: () => ({}),
    _tellPhone() {},
    _sound() {},
  });
  bridge.on('popup', (where, text) => popups.push({ where, text }));
  const phone = new EventEmitter();
  const views = new PhoneViews({ server, bridge, phone, getSettings: () => ({ camera: { on: true } }) });
  return { server, views, popups };
}

test('the phone camera message without wireless debugging shows the popup and opens no window', () => {
  const { server, views, popups } = fixture();
  try {
    // The phone's Camera page: the production handler at phoneview.js opens the camera facing.
    server.emit(`t:${P.T.PHONE_CAMERA}`, { facing: 'front' });
    assert.deepEqual(popups, [{ where: 'home', text: 'Set up wireless debugging on the Phone page first' }]);
    assert.equal(views.views.size, 0);
    assert.deepEqual(views.list(), []);
    // Camera is on here, but no camera window exists: nothing was opened.
    assert.deepEqual(views.cameraState(), { on: false, facing: null, error: '', virtual: false });
  } finally {
    views.closeAll();
  }
});

test('openCamera without wireless debugging returns nothing, never the popup boolean', () => {
  const { views, popups } = fixture();
  try {
    // A popup listener makes bridge.emit answer true: the value the unfixed _open returned.
    assert.equal(views.openCamera({ facing: 'front' }), undefined);
    assert.equal(popups.length, 1);
    assert.equal(views.views.size, 0);
  } finally {
    views.closeAll();
  }
});

test('a front/back switch that works on its second try leaves no error', async (t) => {
  const { views } = fixture();
  views.bridge.serial = 'phone';
  t.after(() => views.closeAll());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  views.openCamera({ facing: 'back' });
  await settle();
  starts.push(new Error('camera in use'));
  views.openCamera({ facing: 'front' });
  t.mock.timers.tick(1200);
  await settle();
  assert.equal(views.cameraState().error, 'camera in use', 'the first try failed');
  let told = 0;
  views.on('change', () => told++);
  t.mock.timers.tick(2200);
  await settle();
  assert.deepEqual(views.cameraState(), { on: true, facing: 'front', error: '', virtual: false });
  assert.ok(told > 0, 'the Camera page and the phone hear it');
});

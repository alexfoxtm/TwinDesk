// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { test, after } = require('node:test');
const { T } = require('../../shared/protocol.js');

const work = { x: 0, y: 0, width: 1200, height: 1000 };
const app = Object.assign(new EventEmitter(), { getLocale: () => 'en' });
const screen = {
  getPrimaryDisplay: () => ({ workAreaSize: work, scaleFactor: 2 }),
  getDisplayMatching: () => ({ workArea: work }),
};
class BrowserWindow extends EventEmitter {
  constructor(options) {
    super();
    this.bounds = { x: 10, y: 20, width: options.width, height: options.height };
    this.minimum = [options.minWidth, options.minHeight];
    this.normal = true;
    this.webContents = Object.assign(new EventEmitter(), { send() {}, setWindowOpenHandler() {} });
  }
  loadFile(_file, { query }) { this.query = query; }
  isDestroyed() { return false; }
  isAlwaysOnTop() { return false; }
  isMinimized() { return !this.normal; }
  isNormal() { return this.normal; }
  getBounds() { return { ...this.bounds }; }
  getContentBounds() { return this.getBounds(); }
  getMinimumSize() { return this.minimum; }
  setBounds(bounds) { this.bounds = bounds; }
  setAspectRatio(aspect, extra) { this.aspect = { aspect, extra }; }
  close() {}
}
const electron = { app, screen, BrowserWindow, ipcMain: new EventEmitter() };
const realLoad = Module._load;
Module._load = function (name, ...args) {
  return name === 'electron' ? electron : realLoad.call(this, name, ...args);
};
const { PhoneViews } = require('../phoneview.js');
after(() => { Module._load = realLoad; });

function fixture({ reset = true, seeded = true } = {}) {
  // PhoneViews keeps the ipcMain it got at require time (mac/phoneview.js:18), so a new object
  // here would not reach it: clear the one it holds, so no listener carries over between fixtures.
  if (reset) electron.ipcMain.removeAllListeners();
  const socket = { readyState: 1 };
  const peer = { os: 'android', authed: true, deviceId: 'fold', conn: socket };
  const server = Object.assign(new EventEmitter(), { current: peer });
  const bridge = Object.assign(new EventEmitter(), {
    serial: 'fixture-serial', _tellPhone() {}, _sound() {},
    sessionOpts: (_kind, opts) => opts,
  });
  const phone = Object.assign(new EventEmitter(), { infoId: peer.deviceId, info: { display: { w: 1080, h: 2424 } } });
  const settings = { phone: {} };
  const views = new PhoneViews({ bridge, phone, server, getSettings: () => settings });
  const bounds = { x: 10, y: 20, width: 400, height: 760 };
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, isFullScreen: () => false, isMaximized: () => false, close() {},
    webContents: new EventEmitter(),
    getBounds: () => ({ ...bounds }), setBounds: (next) => Object.assign(bounds, next),
  });
  const resizes = [];
  const session = { serial: bridge.serial, closed: false, stop() {}, resizeDisplay: (...size) => resizes.push(size) };
  const view = {
    id: 1, kind: 'app', win, session, size: { width: 800, height: 1440 }, stage: { w: 400, h: 720 },
    phoneAspect: 1080 / 2424, appPhoneOwner: { id: peer.deviceId, socket, serial: bridge.serial },
  };
  if (seeded) views.views.set(1, view);
  const info = (display, context = peer) => server.emit(`t:${T.PHONE_INFO}`, { display }, context);
  return { views, peer, bridge, phone, settings, bounds, session, view, resizes, info };
}

test('bottom navigation adds 36 points on open and when selected in a live window', () => {
  const { views, settings } = fixture();
  views._start = async () => {};
  views._stubs = () => {};
  settings.phone.controls = 'bottom';
  const opened = [{ kind: 'screen' }, { kind: 'app' }, { kind: 'camera' }, { kind: 'screen', ios: {} }]
    .map((options) => views._open({ ...options, title: 'Fixture', width: 400, height: 832 }));
  assert.deepEqual(opened.map(({ win }) => [win.query.controls, win.bounds.height]), [
    ['bottom', 868], ['bottom', 868], ['top', 832], ['top', 832],
  ]);
  const [view] = opened;
  view.size = { width: 400, height: 800 };
  views._fitScreen(view, view.size);
  assert.deepEqual(view.win.getBounds(), { x: 10, y: 20, width: 400, height: 868 });
  assert.deepEqual(view.win.aspect.extra, { width: 0, height: 68 });
  views._input(view, { t: 'toolbarHeight', height: 40 });
  assert.equal(view.win.bounds.height, 908);
  assert.deepEqual(view.win.aspect.extra, { width: 0, height: 108 });
  settings.phone.controls = 'top';
  views.applyControls();
  assert.deepEqual(opened.map(({ win }) => win.bounds.height), [872, 832, 832, 832]);
  const app = opened[1];
  app.win.normal = false;
  settings.phone.controls = 'bottom';
  views.applyControls();
  assert.deepEqual(opened.map(({ win }) => win.bounds.height), [908, 832, 832, 832]);
  assert.equal(view.queue.at(-1)[1].controls, 'bottom');
  app.win.normal = true;
  app.win.emit('restore');
  assert.equal(app.win.bounds.height, 868);
});

test('the current Galaxy app follows unfolding with app auto-rotation off', () => {
  const f = fixture();
  f.settings.phone.autoRotate = false;
  f.view.stage = null;
  f.info({ w: 2076, h: 2152 });
  assert.deepEqual([f.bounds.width, f.bounds.height], [400, 760]);
  f.views._input(f.view, { t: 'resize', w: 800, h: 1440, cw: 400, ch: 720 });
  assert.deepEqual([f.bounds.width, f.bounds.height], [695, 760]);
  f.views._input(f.view, { t: 'resize', w: 1390, h: 1440, cw: 695, ch: 720 });
  assert.deepEqual(f.resizes, [[800, 1440], [1392, 1440]]);
  f.bounds.width = 650;
  f.views._input(f.view, { t: 'resize', w: 1300, h: 1440, cw: 650, ch: 720 });
  f.info({ w: 2152, h: 2076 });
  assert.equal(f.bounds.width, 650);
  f.info({ w: 1080, h: 2424 });
  assert.deepEqual([f.bounds.width, f.bounds.height], [321, 760]);
  f.phone.info.display = { w: 2076, h: 2152 };
  let opened;
  f.views._open = (options) => { opened = options; return {}; };
  f.views.openApp('example.fixture', 'Fixture app');
  assert.equal(opened.width, 799);
  assert.equal(opened.height, 860);
  assert.match(opened.opts.newDisplay, /^1600x1664\/320$/);
});

test('a relayed iPhone fits an 880 px work area, with or without the Bottom bar', async () => {
  const relayWindowHeight = async (controls) => {
    const { views, peer, settings } = fixture();
    views._start = async () => {};
    settings.phone.controls = controls;
    peer.os = 'ios';
    views.cableFor = () => ({ relay: { id: `relay-${controls}`, host: 'fixture' }, name: 'iPhone' });
    const workHeight = work.height;
    work.height = 880;
    try {
      await views.openIosScreen();
    } finally {
      work.height = workHeight;
    }
    const view = [...views.views.values()].at(-1);
    return { window: view.win.bounds.height, picture: view.win.bounds.height - view.bottomNav };
  };
  // min(860, 880 - 80) = 800: the picture, plus the 36 px bar _open adds under it.
  assert.deepEqual(await relayWindowHeight('bottom'), { window: 800, picture: 764 });
  assert.deepEqual(await relayWindowHeight('top'), { window: 800, picture: 800 });
  assert.deepEqual(await relayWindowHeight('side'), { window: 800, picture: 800 });
});

test('a cabled iPhone from the device picker fits an 880 px work area', async () => {
  const pickerSize = (cable, controls) => {
    const { views, settings } = fixture();
    views._start = async () => {};
    settings.phone.controls = controls;
    views.cableFor = () => cable;
    const workHeight = work.height;
    work.height = 880;
    try {
      views.openCable('fixture', 'iPhone');
    } finally {
      work.height = workHeight;
    }
    const view = [...views.views.values()].at(-1);
    return { window: view.win.bounds.height, picture: view.win.bounds.height - view.bottomNav };
  };
  // The picker opens a cabled iPhone: the picture is min(860, 880 - 80) = 800, less the 36 px
  // Bottom bar that _open adds under it.
  assert.deepEqual(pickerSize({ relay: { id: 'relay-picker', host: 'fixture' } }, 'bottom'), { window: 800, picture: 764 });
  assert.deepEqual(pickerSize({ udid: 'usb-control', control: true }, 'bottom'), { window: 800, picture: 764 });
  // No control: no navigation, so no bar, and the picture keeps all 800.
  assert.deepEqual(pickerSize({ udid: 'usb-view-only', control: false }, 'bottom'), { window: 800, picture: 800 });
  assert.deepEqual(pickerSize({ relay: { id: 'relay-picker-top', host: 'fixture' } }, 'top'), { window: 800, picture: 800 });
  // An explicit size from a caller still wins over the work-area budget.
  const { views, peer, settings } = fixture();
  views._start = async () => {};
  settings.phone.controls = 'bottom';
  peer.os = 'ios';
  views.cableFor = () => ({ relay: { id: 'relay-explicit', host: 'fixture' }, name: 'iPhone' });
  await views.openIosScreen({ width: 500, height: 700 });
  const view = [...views.views.values()].at(-1);
  assert.deepEqual({ width: view.win.bounds.width, window: view.win.bounds.height, picture: view.win.bounds.height - view.bottomNav },
    { width: 500, window: 736, picture: 700 });
});

test('a discovered USB iPhone window keeps its content inside the work area under the Bottom bar', async () => {
  const iosusb = require('../iosusb.js');
  const realList = iosusb.list;
  const discovered = async (usb, o) => {
    const { views, peer, settings } = fixture();
    views._start = async () => {};
    settings.phone.controls = 'bottom';
    peer.os = 'ios';
    iosusb.list = async () => [usb];
    const workHeight = work.height;
    work.height = 880;
    try {
      await views.openIosScreen(o);
    } finally {
      work.height = workHeight;
    }
    const view = [...views.views.values()].at(-1);
    return { width: view.win.bounds.width, window: view.win.bounds.height, picture: view.win.bounds.height - view.bottomNav };
  };
  try {
    // 880 - 80 = 800; the Bottom bar (36) leaves a 764 px picture, and _open adds it back: 800.
    const control = await discovered({ id: 'usb-discovery', name: 'iPhone', model: 'iPhone14,2', control: true });
    assert.deepEqual({ window: control.window, picture: control.picture }, { window: 800, picture: 764 });
    // No control: no navigation, so no bar, and the picture keeps all 800.
    const viewOnly = await discovered({ id: 'usb-discovery-view', name: 'iPhone', model: 'iPhone14,2', control: false });
    assert.deepEqual({ window: viewOnly.window, picture: viewOnly.picture }, { window: 800, picture: 800 });
    // An explicit size from a caller still wins.
    const explicit = await discovered({ id: 'usb-discovery-explicit', name: 'iPhone', model: 'iPhone14,2', control: true }, { width: 500, height: 700 });
    assert.deepEqual({ width: explicit.width, window: explicit.window, picture: explicit.picture }, { width: 500, window: 736, picture: 700 });
  } finally {
    iosusb.list = realList;
  }
});

test('stale sockets, other phones and stopped streams cannot reshape the app', () => {
  const f = fixture();
  const inner = { w: 2076, h: 2152 };
  f.info(inner, { ...f.peer, conn: { readyState: 1 } });
  f.info(inner, { ...f.peer, deviceId: 'other' });
  f.info(inner, { ...f.peer, authed: false });
  f.info({ w: 0, h: 2152 });
  f.session.closed = true;
  f.info(inner);
  f.session.closed = false;
  f.bridge.serial = 'replacement-serial';
  f.info(inner);
  assert.deepEqual([f.bounds.width, f.bounds.height], [400, 760]);
});

test('terminal shutdown keeps only a recording tail until the last window closes', () => {
  const retired = fixture({ seeded: false });
  const live = fixture({ reset: false, seeded: false }); // the shared ipcMain now has both instances' callbacks
  // A real open registers the window's closed handler, which is what retires the callbacks.
  const open = (f) => {
    f.views._start = async () => {};
    f.views._stubs = () => {};
    return f.views._open({ kind: 'app', app: 'fixture.app', title: 'Fixture', width: 400, height: 760 });
  };
  const retiredView = open(retired);
  const retiredSecond = open(retired); // a phone can have two windows at once, such as a screen and an app
  const liveView = open(live);
  const count = (name) => electron.ipcMain.listenerCount(name);
  assert.deepEqual([count('phoneview:in'), count('phoneview:drop')], [2, 2]);
  const got = [];
  const saved = [];
  retired.views._input = (v, m) => got.push(['retired', v.id, m]);
  live.views._input = (v, m) => got.push(['live', v.id, m]);
  retired.views.saver.handle = (_id, m) => { saved.push(m); return m.t === 'rec'; };
  live.views.saver.handle = () => false;

  const sender = { sender: retiredView.win.webContents };
  const secondSender = { sender: retiredSecond.win.webContents };
  const dragged = [];
  retired.views.mirrorDrag.drag = (...args) => dragged.push(args);
  retired.views.shutdown();
  // The window is closing, not closed: its last recording parts still reach the saver, and
  // nothing else from the shutting-down instance gets through.
  electron.ipcMain.emit('phoneview:in', sender, { t: 'rec', id: 9, seq: 2, part: new Uint8Array([1, 2]) });
  assert.deepEqual(saved, [{ t: 'rec', id: 9, seq: 2, part: new Uint8Array([1, 2]) }]);
  assert.deepEqual([count('phoneview:in'), count('phoneview:drop')], [2, 2]);
  assert.deepEqual(got, []);
  electron.ipcMain.emit('phoneview:in', sender, { t: 'touch', action: 'down' });
  electron.ipcMain.emit('phoneview:in', sender, { t: 'dragOut' });
  electron.ipcMain.emit('phoneview:drop', sender, ['/tmp/fixture']);
  assert.deepEqual(got, []);
  assert.deepEqual(dragged, []); // the shutdown gate is above the drag-out branch
  retired.views.shutdown(); // a second terminal call changes nothing
  assert.deepEqual([count('phoneview:in'), count('phoneview:drop')], [2, 2]);

  retiredView.win.emit('closed'); // one of two windows: the other can still deliver a part
  assert.deepEqual([count('phoneview:in'), count('phoneview:drop')], [2, 2]);
  electron.ipcMain.emit('phoneview:in', secondSender, { t: 'rec', id: 9, seq: 3, part: new Uint8Array([3]) });
  assert.equal(saved.length, 2); // the closing second window writes its pre-close part

  retiredSecond.win.emit('closed'); // the last window: only now do the callbacks leave
  assert.deepEqual([count('phoneview:in'), count('phoneview:drop')], [1, 1]);
  electron.ipcMain.emit('phoneview:in', secondSender, { t: 'rec', id: 9, end: true });
  assert.equal(saved.length, 2); // a part after closed has no window left to route it

  electron.ipcMain.emit('phoneview:in', { sender: liveView.win.webContents }, { t: 'fixture' });
  assert.deepEqual(got, [['live', liveView.id, { t: 'fixture' }]]);
  electron.ipcMain.emit('phoneview:in', { sender: new EventEmitter() }, { t: 'other' });
  assert.deepEqual(got, [['live', liveView.id, { t: 'fixture' }]]);

  live.views.shutdown();
  assert.deepEqual([count('phoneview:in'), count('phoneview:drop')], [1, 1]); // its own window is still open
  liveView.win.emit('closed');
  assert.deepEqual([count('phoneview:in'), count('phoneview:drop')], [0, 0]);
});

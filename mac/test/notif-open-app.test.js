// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A clicked phone notification opens the posting app in its own window: the
// native click carries that notification's app package (mac/notifs.js), and
// mac/main.js passes it to phoneViews.openNotified, which wakes the phone
// (phone.wake) and opens the package via the existing scrcpy app-window path.
// A missing or empty app opens nothing. With the screen-off setting on
// (phone.keepPanelOff), it opens directly without the wake. Run with:
// node --test mac/test/notif-open-app.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const P = require('../../shared/protocol.js');

const T = P.T;

// Fake system notifications: capture each one and its handlers.
const shown = [];
class FakeNotification extends EventEmitter {
  static isSupported() { return true; }
  constructor(opts) {
    super();
    this.opts = opts;
    shown.push(this);
  }
  show() { this.shown = true; }
  close() { this.emit('close'); }
}

// Electron stub covers both halves of this test: Notifs needs Notification,
// and PhoneViews needs app/screen/BrowserWindow/ipcMain at require time.
const app = Object.assign(new EventEmitter(), { getLocale: () => 'en' });
const screen = {
  getPrimaryDisplay: () => ({ workAreaSize: { width: 1280, height: 900 }, scaleFactor: 2 }),
  getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 900 } }),
};
class FakeWindow extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.bounds = { x: 10, y: 20, width: options.width, height: options.height };
    this.webContents = Object.assign(new EventEmitter(), { send() {}, setWindowOpenHandler() {} });
  }
  loadFile() {}
  isDestroyed() { return false; }
  isAlwaysOnTop() { return false; }
}
const electron = {
  Notification: FakeNotification,
  nativeImage: {},
  globalShortcut: {},
  app,
  screen,
  BrowserWindow: FakeWindow,
  ipcMain: new EventEmitter(),
};
const load = Module._load;
Module._load = function (id, ...args) {
  return id === 'electron' ? electron : load.call(this, id, ...args);
};
test.after(() => { Module._load = load; });

// The 60 s liveness timer must not hold the test process open.
const realSetTimeout = global.setTimeout;
global.setTimeout = (fn, ms, ...rest) => ({ unref() {}, ref() { return this; } });
test.after(() => { global.setTimeout = realSetTimeout; });

const { Notifs } = require('../notifs.js');
const { PhoneViews } = require('../phoneview.js');

function fixture() {
  shown.length = 0;
  const socket = { n: 1 };
  const server = new EventEmitter();
  server.current = { deviceId: 'phone-1', name: 'Pixel', os: P.OS.ANDROID };
  server.outbound = () => socket;
  server.sendToClient = () => true;
  const helper = new EventEmitter();
  helper.running = false;
  const settings = { notifs: { receive: true }, ui: { language: 'en' }, phone: {}, hub: {} };
  const notifs = new Notifs({ server, helper, getSettings: () => settings, saveSettings: () => {} });
  const clicks = [];
  notifs.on('click', (m) => clicks.push(m));
  const post = (id, app, appName) => {
    server.emit(`t:${T.NOTIF}`, {
      id, app, appName, title: `Title ${id}`, body: 'Fixture message body', at: Date.now(),
    }, { deviceId: 'phone-1' }, socket);
  };
  const clickLatest = () => {
    const n = shown[shown.length - 1];
    assert.ok(n && n.shown, 'the phone notification shows as a system notification');
    const handlers = n.listeners('click');
    assert.equal(handlers.length, 1, 'the system notification has one click handler');
    handlers[0]();
  };
  return { clicks, post, clickLatest, notifs, server };
}

function phoneViewsFixture(phoneSettings = {}) {
  const peer = { deviceId: 'phone-1', name: 'Pixel', os: P.OS.ANDROID, authed: true };
  const server = Object.assign(new EventEmitter(), { current: peer });
  const sent = [];
  server.sendToClient = (m) => { sent.push(m); return true; };
  const bridge = Object.assign(new EventEmitter(), {
    serial: 'fixture-serial', state: 'ready',
    _tellPhone() {}, _sound() {},
    sessionOpts: (_kind, opts) => opts,
  });
  const phone = Object.assign(new EventEmitter(), { infoId: peer.deviceId, info: {} });
  const settings = { phone: { ...phoneSettings }, ui: { language: 'en' } };
  const views = new PhoneViews({ bridge, phone, server, getSettings: () => settings });
  const opened = [];
  views.openApp = (pkg, name) => { opened.push({ pkg, name }); };
  return { views, server, bridge, sent, opened, settings, peer };
}

// The production wiring in mac/main.js: only an Android peer's click reaches
// openNotified, with that notification's own package.
function wireClickToOpenNotified(notifs, server, phoneViews) {
  notifs.on('click', (m) => server.current && server.current.os === P.OS.ANDROID
    && phoneViews.openNotified(m.app, m.appName));
}

test('a clicked phone notification carries the posting app', () => {
  const f = fixture();
  f.post('n-calls', 'com.example.calls', 'Example Calls');
  f.clickLatest();
  assert.deepStrictEqual(f.clicks, [{ app: 'com.example.calls', appName: 'Example Calls' }],
    'the click names the posting app, not TwinDesk itself');
});

test('each notification click chooses its own posting app', () => {
  const f = fixture();
  f.post('n-calls', 'com.example.calls', 'Example Calls');
  f.post('n-mail', 'com.example.mail', 'Example Mail');
  assert.equal(shown.length, 2, 'both apps show their own notification');
  // Click the first app's notification: it still names the first app.
  shown[0].listeners('click')[0]();
  // Click the second app's notification: it names the second app.
  shown[1].listeners('click')[0]();
  assert.deepStrictEqual(f.clicks, [
    { app: 'com.example.calls', appName: 'Example Calls' },
    { app: 'com.example.mail', appName: 'Example Mail' },
  ], 'every click opens the app that posted it');
});

test('mac main wires a notification click to openNotified', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(src, /notifs\.on\('click'/, 'the click handler lives in mac/main.js');
  assert.match(src, /openNotified\(m\.app,\s*m\.appName\)/,
    'the click passes that notification’s own package to openNotified');
});

test('a click with a posting package reaches openNotified for that package', () => {
  const f = fixture();
  const calls = [];
  const phoneViews = { openNotified: (pkg, name) => calls.push({ pkg, name }) };
  wireClickToOpenNotified(f.notifs, f.server, phoneViews);
  f.post('n-calls', 'com.example.calls', 'Example Calls');
  f.clickLatest();
  assert.deepStrictEqual(calls, [{ pkg: 'com.example.calls', name: 'Example Calls' }],
    'the click opens the app that posted it');
});

test('openNotified wakes the phone, then opens the package once unlocked', () => {
  const f = phoneViewsFixture();
  f.views.openNotified('com.example.calls', 'Example Calls');
  assert.equal(f.sent.length, 1, 'the phone is woken once');
  assert.equal(f.sent[0].t, T.PHONE_WAKE, 'the wake uses phone.wake');
  assert.equal(f.opened.length, 0, 'nothing opens before the phone answers');
  f.server.emit(`t:${T.PHONE_AWAKE}`, { unlocked: true });
  assert.deepStrictEqual(f.opened, [{ pkg: 'com.example.calls', name: 'Example Calls' }],
    'the unlocked answer opens the clicked package');
});

test('a click without a posting package never opens an app', () => {
  for (const bad of [undefined, '', null]) {
    const f = phoneViewsFixture();
    f.views.openNotified(bad, 'Unknown');
    assert.equal(f.sent.length, 0, `no wake for ${String(bad)}`);
    assert.equal(f.opened.length, 0, `no window for ${String(bad)}`);
    assert.equal(f.views.notified, null, `nothing waits for ${String(bad)}`);
  }
});

test('screen-off opens the app without the wake', () => {
  const f = phoneViewsFixture({ keepPanelOff: true });
  f.views.openNotified('com.example.calls', 'Example Calls');
  assert.equal(f.sent.length, 0, 'screen-off skips phone.wake');
  assert.deepStrictEqual(f.opened, [{ pkg: 'com.example.calls', name: 'Example Calls' }],
    'screen-off opens the clicked package at once');
});

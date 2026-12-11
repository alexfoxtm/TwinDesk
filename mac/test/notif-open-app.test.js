// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A clicked phone notification calls openApp for the posting package: the
// native click carries that notification's app package (mac/notifs.js), and
// mac/main.js passes it to phoneViews.openNotified, which sends phone.wake
// and calls openApp with the package once the phone answers unlocked.
// A missing or empty app on the click path sends no wake and calls no openApp.
// A locked answer calls no openApp. With the screen-off setting on
// (phone.keepPanelOff), it calls openApp at once without the wake. Run with:
// node --test mac/test/notif-open-app.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const vm = require('node:vm');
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
  server.current = { deviceId: 'phone-1', name: 'Pixel', os: P.OS.ANDROID, authed: true };
  server.outbound = () => socket;
  server.sendToClient = () => true;
  const helper = new EventEmitter();
  helper.running = false;
  const settings = { notifs: { receive: true }, ui: { language: 'en' }, phone: {}, hub: {} };
  const notifs = new Notifs({ server, helper, getSettings: () => settings, saveSettings: () => {} });
  const clicks = [];
  notifs.on('click', (m) => clicks.push(m));
  const post = (id, app, appName, extra = {}) => {
    server.emit(`t:${T.NOTIF}`, {
      id, app, appName, title: `Title ${id}`, body: 'Fixture message body', at: Date.now(), user: 'own', ...extra,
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

// The click registration in mac/main.js, run as written: the whole line, not a
// copy and not the text after its arrow. Two compile probes pin where the line
// sits, then the line itself runs against a real Notifs. A registration that is
// commented out, switched off by `false &&` or `if (false)`, or made on another
// object adds no listener to Notifs, and the tests that wire it fail.
// Not seen from one line: a statement elsewhere in main.js that stops control
// reaching this line (an early return, an enclosing `if (false) {`), or one
// that removes the listener afterwards. Those need main.js itself to run.
function productionClickStatement() {
  const file = path.join(__dirname, '..', 'main.js');
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const hits = lines.flatMap((l, i) => (l.includes("notifs.on('click'") ? [i] : []));
  assert.equal(hits.length, 1, 'exactly one line of mac/main.js registers the notifs click');
  const at = hits[0];
  // Compile only, the way node wraps a module; nothing of main.js runs here.
  const compiles = (text) => {
    const probe = lines.slice();
    probe[at] = text;
    try {
      new vm.Script(Module.wrap(probe.join('\n')), { filename: file });
      return true;
    } catch (e) {
      if (e instanceof SyntaxError) return false;
      throw e;
    }
  };
  assert.ok(compiles(lines[at]), 'mac/main.js compiles as it stands');
  assert.ok(!compiles('@@'),
    'the registration line is read as code: no comment or string around it');
  assert.ok(compiles('const notifClickProbe = 0;'),
    'the registration line is whole statements: nothing on the line above or below joins it');
  return lines[at];
}

// Run the production registration against a Notifs and a PhoneViews.
function wireProductionClick(notifs, peer, phoneViews, hud) {
  const before = notifs.listenerCount('click');
  new Function('svc', 'peer', 'P', 'hud', productionClickStatement())({ notifs, phoneViews }, peer, P, hud);
  assert.equal(notifs.listenerCount('click'), before + 1,
    'the mac/main.js statement adds one click listener to Notifs');
}

test('a clicked phone notification carries the posting app', () => {
  const f = fixture();
  f.post('n-calls', 'com.example.calls', 'Example Calls');
  f.clickLatest();
  assert.deepStrictEqual(f.clicks, [{ app: 'com.example.calls', appName: 'Example Calls', from: 'phone-1', origin: { kind: 'own' } }],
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
    { app: 'com.example.calls', appName: 'Example Calls', from: 'phone-1', origin: { kind: 'own' } },
    { app: 'com.example.mail', appName: 'Example Mail', from: 'phone-1', origin: { kind: 'own' } },
  ], 'every click names the app that posted it');
});

test('a legacy key from the phone owner still opens as before', () => {
  const f = fixture();
  const pv = phoneViewsFixture();
  wireProductionClick(f.notifs, f.server, pv.views);
  f.post('0|com.example.calls|1|null|10123', 'com.example.calls', 'Example Calls', { user: undefined });
  f.clickLatest();
  assert.deepStrictEqual(pv.sent.map((m) => m.t), [T.PHONE_WAKE], 'an own legacy key wakes the phone as before');
  pv.server.emit(`t:${T.PHONE_AWAKE}`, { unlocked: true });
  assert.deepStrictEqual(pv.opened, [{ pkg: 'com.example.calls', name: 'Example Calls' }], 'and opens the app');
});

test('a work, cloned or unknown notification click opens nothing and sends no wake', () => {
  const cases = [
    ['a legacy work-profile key', '10|com.example.calls|1|null|10123', { user: undefined }],
    ['a legacy clone key', '95|com.example.calls|1|null|10123', { user: undefined }],
    ['another user', 'n-other', { user: 'other' }],
    ['another user with a profile serial', 'n-profile', { user: 'other', profile: '12' }],
    ['an unknown user value', 'n-maybe', { user: 'maybe' }],
    ['a key with no user field', 'no-separator', { user: undefined }],
  ];
  for (const [label, id, extra] of cases) {
    const f = fixture();
    const pv = phoneViewsFixture();
    const notes = [];
    wireProductionClick(f.notifs, f.server, pv.views, { show: (...args) => notes.push(args) });
    f.post(id, 'com.example.calls', 'Example Calls', extra);
    f.clickLatest();
    assert.equal(pv.sent.length, 0, `${label}: no wake`);
    assert.equal(pv.opened.length, 0, `${label}: no open`);
    assert.ok(!pv.views.notified, `${label}: nothing waits`);
    assert.equal(notes.length, 1, `${label}: one sentence`);
    assert.equal(notes[0][0], 'away', `${label}: shown as a note`);
    assert.match(notes[0][1].key, /work or cloned apps/, `${label}: it says where it came from`);
  }
});

test('a click from a device that is not the current phone opens nothing', () => {
  const f = fixture();
  const pv = phoneViewsFixture();
  wireProductionClick(f.notifs, f.server, pv.views);
  f.post('n-calls', 'com.example.calls', 'Example Calls');
  f.server.current = { ...f.server.current, deviceId: 'phone-2' };
  f.clickLatest();
  assert.equal(pv.sent.length, 0, 'no wake for another device');
  assert.equal(pv.opened.length, 0, 'no open for another device');
});

test('a click on an unauthenticated, released or non-Android peer opens nothing', () => {
  for (const patch of [{ authed: false }, { released: true }, { os: P.OS.MAC }, null]) {
    const f = fixture();
    const pv = phoneViewsFixture();
    wireProductionClick(f.notifs, f.server, pv.views);
    f.post('n-calls', 'com.example.calls', 'Example Calls');
    f.server.current = patch && { ...f.server.current, ...patch };
    f.clickLatest();
    assert.equal(pv.sent.length, 0, `no wake for ${JSON.stringify(patch)}`);
    assert.equal(pv.opened.length, 0, `no open for ${JSON.stringify(patch)}`);
  }
});

test('mac main registers the click that reaches openNotified', () => {
  const f = fixture();
  const calls = [];
  wireProductionClick(f.notifs, f.server, { openNotified: (pkg, name) => calls.push({ pkg, name }) });
  f.post('n-calls', 'com.example.calls', 'Example Calls');
  f.clickLatest();
  f.post('n-mail', 'com.example.mail', 'Example Mail');
  f.clickLatest();
  assert.deepStrictEqual(calls, [
    { pkg: 'com.example.calls', name: 'Example Calls' },
    { pkg: 'com.example.mail', name: 'Example Mail' },
  ], 'the registered listener forwards each clicked app, not a fixed one');
  calls.length = 0;
  f.server.current = { deviceId: 'mac-2', os: P.OS.MAC };
  f.clickLatest();
  assert.equal(calls.length, 0, 'a non-Android peer never reaches openNotified');
  f.server.current = null;
  f.clickLatest();
  assert.equal(calls.length, 0, 'no peer never reaches openNotified');
});

test('a click with a posting package reaches openNotified for that package', () => {
  const f = fixture();
  const calls = [];
  const phoneViews = { openNotified: (pkg, name) => calls.push({ pkg, name }) };
  wireProductionClick(f.notifs, f.server, phoneViews);
  f.post('n-calls', 'com.example.calls', 'Example Calls');
  f.clickLatest();
  assert.deepStrictEqual(calls, [{ pkg: 'com.example.calls', name: 'Example Calls' }],
    'the click calls openNotified with the app that posted it');
});

test('openNotified wakes the phone, then calls openApp once unlocked', () => {
  const f = phoneViewsFixture();
  f.views.openNotified('com.example.calls', 'Example Calls');
  assert.equal(f.sent.length, 1, 'the phone is woken once');
  assert.equal(f.sent[0].t, T.PHONE_WAKE, 'the wake uses phone.wake');
  assert.equal(f.opened.length, 0, 'no openApp call before the phone answers');
  f.server.emit(`t:${T.PHONE_AWAKE}`, { unlocked: true });
  assert.deepStrictEqual(f.opened, [{ pkg: 'com.example.calls', name: 'Example Calls' }],
    'the unlocked answer calls openApp with the clicked package');
});

test('a locked answer never calls openApp', () => {
  for (const answer of [{ unlocked: false }, { unlocked: false, waiting: true }, {}]) {
    const f = phoneViewsFixture();
    f.views.openNotified('com.example.calls', 'Example Calls');
    assert.equal(f.sent.length, 1, 'the phone is woken once');
    f.server.emit(`t:${T.PHONE_AWAKE}`, answer);
    assert.equal(f.opened.length, 0, `no openApp call for ${JSON.stringify(answer)}`);
  }
});

test('a click without a posting package never calls openApp', () => {
  for (const bad of [undefined, '', null]) {
    const direct = phoneViewsFixture();
    direct.views.openNotified(bad, 'Unknown');
    assert.equal(direct.sent.length, 0, `no wake for ${String(bad)}`);
    assert.equal(direct.opened.length, 0, `no openApp call for ${String(bad)}`);
    assert.equal(direct.views.notified, null, `nothing waits for ${String(bad)}`);
    // Production click path: a native click with no app sends no wake and calls no openApp.
    const f = fixture();
    const pv = phoneViewsFixture();
    wireProductionClick(f.notifs, f.server, pv.views);
    f.post('n-missing', bad, 'Unknown');
    f.clickLatest();
    assert.equal(pv.sent.length, 0, `no wake on the click path for ${String(bad)}`);
    assert.equal(pv.opened.length, 0, `no openApp call on the click path for ${String(bad)}`);
    assert.equal(pv.views.notified, null, `nothing waits on the click path for ${String(bad)}`);
  }
});

test('screen-off calls openApp without the wake', () => {
  const f = phoneViewsFixture({ keepPanelOff: true });
  f.views.openNotified('com.example.calls', 'Example Calls');
  assert.equal(f.sent.length, 0, 'screen-off skips phone.wake');
  assert.deepStrictEqual(f.opened, [{ pkg: 'com.example.calls', name: 'Example Calls' }],
    'screen-off calls openApp with the clicked package at once');
});

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A clicked phone notification calls openApp for the posting package: the
// native click carries that notification's app package (mac/notifs.js), and
// mac/main.js passes it to phoneViews.openNotified, which sends phone.wake
// and calls openApp with the package once the phone answers unlocked.
// A missing or empty app on the click path sends no wake and calls no openApp.
// A locked answer calls no openApp. With the screen-off setting on
// (phone.keepPanelOff), it calls openApp at once without the wake.
// Round 2: the click is bound to the pairing and posting user, a stale toast
// after Forget + a fresh pairing refuses, and the launch rechecks the user.
// Run with: node --test mac/test/notif-open-app.test.js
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
const tick = () => new Promise((r) => setImmediate(r));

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

// The 60 s liveness timer must not hold the test process open. It is recorded instead, so a
// test can fire the deadline (and the 2 s older-app path) exactly when it means to.
const realSetTimeout = global.setTimeout;
const realClearTimeout = global.clearTimeout;
const timers = [];
global.setTimeout = (fn, ms, ...rest) => {
  const t = { fn: () => fn(...rest), ms, cleared: false, unref() {}, ref() { return this; } };
  timers.push(t);
  return t;
};
global.clearTimeout = (t) => { if (t) t.cleared = true; };
test.after(() => { global.setTimeout = realSetTimeout; global.clearTimeout = realClearTimeout; });
const runTimer = (t) => { if (t && !t.cleared) { t.cleared = true; t.fn(); } };

const { Notifs } = require('../notifs.js');
const { PhoneViews } = require('../phoneview.js');

const PAIR = 'pair-1';
const PEER = { deviceId: 'phone-1', name: 'Pixel', os: P.OS.ANDROID, authed: true, pairId: PAIR };

function fixture() {
  shown.length = 0;
  const socket = { n: 1 };
  const server = new EventEmitter();
  server.current = { ...PEER };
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
    }, { deviceId: 'phone-1', pairId: PAIR, authed: true }, socket);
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

function phoneViewsFixture(phoneSettings = {}, currentUser = '0', extra = {}) {
  timers.length = 0;
  const peer = { ...PEER };
  const server = Object.assign(new EventEmitter(), { current: peer });
  const sent = [];
  server.sendToClient = (m) => { sent.push(m); return true; };
  const shell = [];
  const bridge = Object.assign(new EventEmitter(), {
    serial: 'fixture-serial', state: 'ready',
    _tellPhone() {}, _sound() {},
    sessionOpts: (_kind, opts) => opts,
    adb: { shell: (_serial, cmd) => { shell.push(cmd); return Promise.resolve({ code: 0, out: `${currentUser}\n` }); } },
  });
  const phone = Object.assign(new EventEmitter(), { infoId: peer.deviceId, info: {} });
  const settings = { phone: { ...phoneSettings }, ui: { language: 'en' } };
  const views = new PhoneViews({ bridge, phone, server, getSettings: () => settings, pairLive: extra.pairLive || null });
  const opened = [];
  if (extra.stubOpen !== false) views.openApp = (pkg, name, ident) => { opened.push({ pkg, name, ident }); };
  const notes = [];
  bridge.on('popup', (...args) => notes.push(args));
  return { views, server, bridge, sent, opened, settings, peer, shell, notes };
}

const OWNER = { deviceId: 'phone-1', pairId: PAIR, posterUser: 0 };
const OWN_KEY = '0|com.example.calls|1|null|10123';

// The click registration in mac/main.js, run as written. Two compile probes pin where the block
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
  const end = lines.indexOf('  });', at);
  assert.ok(end > at, 'the Direct click listener ends');
  const statement = lines.slice(at, end + 1).join('\n');
  // Compile only, the way node wraps a module; nothing of main.js runs here.
  const compiles = (text) => {
    const probe = lines.slice();
    probe.splice(at, end - at + 1, text);
    try {
      new vm.Script(Module.wrap(probe.join('\n')), { filename: file });
      return true;
    } catch (e) {
      if (e instanceof SyntaxError) return false;
      throw e;
    }
  };
  assert.ok(compiles(statement), 'mac/main.js compiles as it stands');
  assert.ok(!compiles('@@'),
    'the registration line is read as code: no comment or string around it');
  assert.ok(compiles('const notifClickProbe = 0;'),
    'the registration line is whole statements: nothing on the line above or below joins it');
  return statement;
}

// Run the production registration against a Notifs and a PhoneViews.
function wireProductionClick(notifs, peer, phoneViews, hud) {
  const before = notifs.listenerCount('click');
  new Function('svc', 'peer', 'P', 'hud', productionClickStatement())({ notifs, phoneViews }, peer, P, hud);
  assert.equal(notifs.listenerCount('click'), before + 1,
    'the mac/main.js statement adds one click listener to Notifs');
}

test('a clicked phone notification carries the posting app, pairing and user', () => {
  const f = fixture();
  f.post(OWN_KEY, 'com.example.calls', 'Example Calls');
  f.clickLatest();
  assert.deepStrictEqual(f.clicks, [{ app: 'com.example.calls', appName: 'Example Calls', from: 'phone-1',
    pairId: PAIR, posterUser: 0, origin: { kind: 'own' } }],
  'the click names the posting app, not TwinDesk itself');
});

test('each notification click chooses its own posting app', () => {
  const f = fixture();
  f.post('0|com.example.calls|1|null|1', 'com.example.calls', 'Example Calls');
  f.post('10|com.example.mail|2|null|1', 'com.example.mail', 'Example Mail');
  assert.equal(shown.length, 2, 'both apps show their own notification');
  // Click the first app's notification: it still names the first app.
  shown[0].listeners('click')[0]();
  // Click the second app's notification: it names the second app.
  shown[1].listeners('click')[0]();
  assert.deepStrictEqual(f.clicks.map((c) => [c.app, c.appName, c.posterUser]), [
    ['com.example.calls', 'Example Calls', 0],
    ['com.example.mail', 'Example Mail', 10],
  ], 'every click names the app and user that posted it');
});

test('a legacy key never opens, even for user 0 or -1', () => {
  for (const id of ['0|com.example.calls|1|null|10123', '-1|android|2|null|1000']) {
    const f = fixture();
    const pv = phoneViewsFixture();
    const notes = [];
    wireProductionClick(f.notifs, f.server, pv.views, { show: (...args) => notes.push(args) });
    f.post(id, 'com.example.calls', 'Example Calls', { user: undefined });
    f.clickLatest();
    assert.equal(pv.sent.length, 0, `${id}: no wake`);
    assert.equal(pv.opened.length, 0, `${id}: no open`);
    assert.ok(!pv.views.notified, `${id}: nothing waits`);
    assert.equal(notes.length, 1, `${id}: one sentence`);
    assert.match(notes[0][1].key, /confirm the Android user/, `${id}: a legacy key proves nothing, so the sentence claims nothing`);
  }
});

test('a work, cloned or unknown notification click opens nothing and sends no wake', () => {
  const cases = [
    ['a legacy work-profile key', '10|com.example.calls|1|null|10123', { user: undefined }, /confirm the Android user/],
    ['a legacy clone key', '95|com.example.calls|1|null|10123', { user: undefined }, /confirm the Android user/],
    ['another user', 'n-other', { user: 'other' }, /work or cloned apps/],
    ['another user with a profile serial', 'n-profile', { user: 'other', profile: '12' }, /work or cloned apps/],
    ['an unknown user value', 'n-maybe', { user: 'maybe' }, /confirm the Android user/],
    ['a key with no user field', 'no-separator', { user: undefined }, /confirm the Android user/],
  ];
  for (const [label, id, extra, sentence] of cases) {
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
    assert.match(notes[0][1].key, sentence, `${label}: the sentence says only what is known`);
  }
});

test('a click from a device that is not the current phone opens nothing', () => {
  const f = fixture();
  const pv = phoneViewsFixture();
  wireProductionClick(f.notifs, f.server, pv.views);
  f.post(OWN_KEY, 'com.example.calls', 'Example Calls');
  f.server.current = { ...f.server.current, deviceId: 'phone-2' };
  f.clickLatest();
  assert.equal(pv.sent.length, 0, 'no wake for another device');
  assert.equal(pv.opened.length, 0, 'no open for another device');
});

test('a click from before Forget and a fresh pairing opens nothing', () => {
  const f = fixture();
  const pv = phoneViewsFixture();
  wireProductionClick(f.notifs, f.server, pv.views);
  f.post(OWN_KEY, 'com.example.calls', 'Example Calls');
  // Same device id, a new pairing: the toast is from the old pairing lifetime.
  f.server.current = { ...f.server.current, pairId: 'pair-2' };
  f.clickLatest();
  assert.equal(pv.sent.length, 0, 'no wake after a fresh pairing');
  assert.equal(pv.opened.length, 0, 'no open after a fresh pairing');
});

test('a click on an unauthenticated, released or non-Android peer opens nothing', () => {
  for (const patch of [{ authed: false }, { released: true }, { os: P.OS.MAC }, null]) {
    const f = fixture();
    const pv = phoneViewsFixture();
    wireProductionClick(f.notifs, f.server, pv.views);
    f.post(OWN_KEY, 'com.example.calls', 'Example Calls');
    f.server.current = patch && { ...f.server.current, ...patch };
    f.clickLatest();
    assert.equal(pv.sent.length, 0, `no wake for ${JSON.stringify(patch)}`);
    assert.equal(pv.opened.length, 0, `no open for ${JSON.stringify(patch)}`);
  }
});

test('mac main registers the click that reaches openNotified', () => {
  const f = fixture();
  const calls = [];
  wireProductionClick(f.notifs, f.server, { openNotified: (...args) => calls.push(args) });
  f.post(OWN_KEY, 'com.example.calls', 'Example Calls');
  f.clickLatest();
  f.post('0|com.example.mail|1|null|1', 'com.example.mail', 'Example Mail');
  f.clickLatest();
  assert.deepStrictEqual(calls, [
    ['com.example.calls', 'Example Calls', OWNER],
    ['com.example.mail', 'Example Mail', OWNER],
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
  const phoneViews = { openNotified: (...args) => calls.push(args) };
  wireProductionClick(f.notifs, f.server, phoneViews);
  f.post(OWN_KEY, 'com.example.calls', 'Example Calls');
  f.clickLatest();
  assert.deepStrictEqual(calls, [['com.example.calls', 'Example Calls', OWNER]],
    'the click calls openNotified with the app that posted it and its owner');
});

test('openNotified wakes the phone, then calls openApp once unlocked', async () => {
  const f = phoneViewsFixture();
  f.views.openNotified('com.example.calls', 'Example Calls', OWNER);
  await tick();
  assert.equal(f.sent.length, 1, 'the phone is woken once');
  assert.equal(f.sent[0].t, T.PHONE_WAKE, 'the wake uses phone.wake');
  assert.equal(f.opened.length, 0, 'no openApp call before the phone answers');
  f.server.emit(`t:${T.PHONE_AWAKE}`, { unlocked: true });
  await tick();
  assert.deepStrictEqual(f.opened, [{ pkg: 'com.example.calls', name: 'Example Calls',
    ident: { deviceId: 'phone-1', pairId: PAIR, posterUser: 0, serial: 'fixture-serial' } }],
  'the unlocked answer calls openApp with the clicked package and its bound identity');
  assert.deepStrictEqual(f.shell, ['am get-current-user', 'am get-current-user'],
    'the user is checked before the wake and again before the launch');
});

test('a locked answer never calls openApp', async () => {
  for (const answer of [{ unlocked: false }, { unlocked: false, waiting: true }, {}]) {
    const f = phoneViewsFixture();
    f.views.openNotified('com.example.calls', 'Example Calls', OWNER);
    await tick();
    assert.equal(f.sent.length, 1, 'the phone is woken once');
    f.server.emit(`t:${T.PHONE_AWAKE}`, answer);
    await tick();
    assert.equal(f.opened.length, 0, `no openApp call for ${JSON.stringify(answer)}`);
  }
});

test('a changed Android user before the launch calls no openApp', async () => {
  const f = phoneViewsFixture({}, '10'); // another user is in front now
  f.views.openNotified('com.example.calls', 'Example Calls', OWNER);
  await tick();
  assert.equal(f.sent.length, 0, 'the user check refuses before any wake');
  assert.equal(f.opened.length, 0, 'nothing opens');
  assert.equal(f.notes.length, 1, 'one sentence says to open it on the phone');
});

test('a missing or unreadable user answer stays pending, then refuses generically at the deadline', async () => {
  for (const adb of [undefined, { shell: () => Promise.reject(new Error('offline')) }, { shell: () => Promise.resolve({ code: 0, out: 'garbage' }) },
    { shell: () => Promise.resolve({ code: 1, out: '0' }) }]) {
    const f = phoneViewsFixture();
    if (adb) f.bridge.adb = adb;
    else delete f.bridge.adb;
    f.views.openNotified('com.example.calls', 'Example Calls', OWNER);
    await tick();
    assert.equal(f.sent.length, 1, 'the phone is woken so it can unlock and adb can return');
    assert.equal(f.opened.length, 0, 'nothing opens without proof of the user');
    assert.equal(f.notes.length, 0, 'nothing is refused while the click can still be proven');
    const n = f.views.notified;
    assert.ok(n, 'the click stays pending');
    runTimer(n.timer);
    assert.equal(f.opened.length, 0, 'the deadline opens nothing');
    assert.equal(f.views.notified, null, 'the deadline retires the click');
    assert.equal(f.notes.length, 1, 'one sentence');
    assert.match(f.notes[0][1].key, /confirm the Android user/, 'the truthful generic sentence, not a work-profile claim');
  }
});

test('a pending open is dropped when another phone takes the session', async () => {
  const f = phoneViewsFixture();
  f.views.openNotified('com.example.calls', 'Example Calls', OWNER);
  await tick();
  assert.equal(f.sent.length, 1);
  f.server.current = { ...f.server.current, deviceId: 'phone-2', pairId: 'pair-2' };
  f.server.emit('client', f.server.current);
  assert.equal(f.views.notified, null, 'the old click is cancelled');
  f.server.emit(`t:${T.PHONE_AWAKE}`, { unlocked: true });
  await tick();
  assert.equal(f.opened.length, 0, 'nothing opens on the new phone');
});

test('a profile identity refuses until Increment 2', async () => {
  const f = phoneViewsFixture();
  f.views.openNotified('com.example.calls', 'Example Calls', { ...OWNER, profile: '12' });
  await tick();
  assert.equal(f.sent.length, 0, 'no wake');
  assert.equal(f.opened.length, 0, 'no personal-copy open');
  assert.equal(f.notes.length, 1, 'one sentence');
});

test('a click without a posting package never calls openApp', async () => {
  for (const bad of [undefined, '', null]) {
    const direct = phoneViewsFixture();
    direct.views.openNotified(bad, 'Unknown', OWNER);
    await tick();
    assert.equal(direct.sent.length, 0, `no wake for ${String(bad)}`);
    assert.equal(direct.opened.length, 0, `no openApp call for ${String(bad)}`);
    assert.equal(direct.views.notified, null, `nothing waits for ${String(bad)}`);
    // Production click path: a native click with no app sends no wake and calls no openApp.
    const f = fixture();
    const pv = phoneViewsFixture();
    wireProductionClick(f.notifs, f.server, pv.views);
    f.post('n-missing', bad, 'Unknown');
    f.clickLatest();
    await tick();
    assert.equal(pv.sent.length, 0, `no wake on the click path for ${String(bad)}`);
    assert.equal(pv.opened.length, 0, `no openApp call on the click path for ${String(bad)}`);
    assert.equal(pv.views.notified, null, `nothing waits on the click path for ${String(bad)}`);
  }
});

test('screen-off calls openApp without the wake', async () => {
  const f = phoneViewsFixture({ keepPanelOff: true });
  f.views.openNotified('com.example.calls', 'Example Calls', OWNER);
  await tick();
  assert.equal(f.sent.length, 0, 'screen-off skips phone.wake');
  assert.deepStrictEqual(f.opened, [{ pkg: 'com.example.calls', name: 'Example Calls',
    ident: { deviceId: 'phone-1', pairId: PAIR, posterUser: 0, serial: 'fixture-serial' } }],
  'screen-off calls openApp with the clicked package and its bound identity at once');
});

test('a Bluetooth click wakes and waits; the Wi-Fi handoff resumes it, and only a proven user opens', async () => {
  const f = phoneViewsFixture();
  f.bridge.serial = null;
  f.bridge.state = 'idle';
  f.server.current.transport = 'ble';
  const handoffs = [];
  f.views.onNoAdb = (v) => { handoffs.push(v); return true; };
  f.views.openNotified('com.example.calls', 'Example Calls', OWNER);
  await tick();
  assert.equal(f.sent.length, 1, 'the phone is woken without adb');
  assert.equal(handoffs.length, 1, 'the existing Bluetooth handoff brings Wi-Fi up');
  assert.equal(handoffs[0].notified, f.views.notified, 'it carries the same pending click');
  assert.equal(f.opened.length, 0, 'nothing opens before the user is read');
  // Wi-Fi and adb are back: the same click resumes.
  f.bridge.serial = 'fixture-serial';
  f.bridge.state = 'ready';
  f.bridge.emit('change');
  await tick();
  assert.equal(f.shell.length, 1, 'the user is read once adb is back');
  assert.equal(f.opened.length, 0, 'still no launch before the unlock answer');
  f.server.emit(`t:${T.PHONE_AWAKE}`, { unlocked: true });
  await tick();
  assert.deepStrictEqual(f.opened.map((o) => o.ident), [{ deviceId: 'phone-1', pairId: PAIR, posterUser: 0, serial: 'fixture-serial' }]);
});

test('an older click cannot launch after a newer one replaced it', async () => {
  const f = phoneViewsFixture();
  const reads = [];
  f.bridge.adb.shell = () => new Promise((resolve) => reads.push(resolve));
  f.views.openNotified('com.example.first', 'First', OWNER);
  await tick();
  const first = f.views.notified;
  f.views.openNotified('com.example.second', 'Second', OWNER);
  await tick();
  const second = f.views.notified;
  assert.notEqual(first, second, 'the newer click owns the wait');
  reads[0]({ code: 0, out: '0\n' });
  await tick();
  assert.equal(f.opened.length, 0, 'the older read finishes into nothing');
  assert.equal(f.views.notified, second, 'and does not clear the newer wait');
  reads[1]({ code: 0, out: '0\n' });
  await tick();
  f.server.emit(`t:${T.PHONE_AWAKE}`, { unlocked: true });
  await tick();
  reads[2]({ code: 0, out: '0\n' });
  await tick();
  assert.deepStrictEqual(f.opened.map((o) => o.pkg), ['com.example.second'], 'only the newest click opens');
});

test('Forget during the final read cancels it, and its answer cannot launch', async () => {
  let pairOk = true;
  const f = phoneViewsFixture({}, '0', { pairLive: () => pairOk });
  const reads = [];
  f.bridge.adb.shell = () => new Promise((resolve) => reads.push(resolve));
  f.views.openNotified('com.example.calls', 'Example Calls', OWNER);
  await tick();
  reads[0]({ code: 0, out: '0\n' });
  await tick();
  assert.equal(f.sent.length, 1, 'the phone was woken');
  f.server.emit(`t:${T.PHONE_AWAKE}`, { unlocked: true });
  await tick();
  assert.equal(reads.length, 2, 'the final read is in flight');
  pairOk = false; // Forget
  f.views.recheckNotified();
  assert.equal(f.views.notified, null, 'the pending click retires at once');
  reads[1]({ code: 0, out: '0\n' });
  await tick();
  assert.equal(f.opened.length, 0, 'the late answer opens nothing');
});

test('a bound app window is reused only for its exact device and user', () => {
  const f = phoneViewsFixture({}, '0', { stubOpen: false });
  const opened = [];
  f.views._open = (spec) => { opened.push(spec); return spec; };
  f.views._showApp = () => {};
  const mk = (id, fields) => ({ id, kind: 'app', app: 'com.a', title: 'A',
    win: { isDestroyed: () => false, close() { this.closed = true; } },
    session: { closed: false, videoStarted: true }, keepPanelOff: false, started: true, ...fields });
  // An ordinary window (no user) is replaced by a bound click, never focused in its place.
  f.views.views.set(1, mk(1, { appUser: null, appPhoneOwner: { id: 'phone-1' } }));
  f.views.openApp('com.a', 'A', { deviceId: 'phone-1', pairId: PAIR, posterUser: 0 });
  assert.equal(f.views.views.get(1).ending, true, 'the unbound window is closed');
  assert.equal(opened.at(-1).appUser, 0);
  assert.equal(opened.at(-1).appDeviceId, 'phone-1');
  // The exact identity is reused.
  f.views.views.set(2, mk(2, { appUser: 0, appPairId: PAIR, appPhoneOwner: { id: 'phone-1' } }));
  const count = opened.length;
  f.views.openApp('com.a', 'A', { deviceId: 'phone-1', pairId: PAIR, posterUser: 0 });
  assert.equal(opened.length, count, 'no second window for the same identity');
  // Another phone replaces it.
  f.views.openApp('com.a', 'A', { deviceId: 'phone-2', pairId: 'pair-2', posterUser: 0 });
  assert.equal(f.views.views.get(2).ending, true, 'another phone replaces it');
  // Another user replaces it too.
  f.views.views.set(3, mk(3, { appUser: 10, appPhoneOwner: { id: 'phone-2' } }));
  f.views.openApp('com.a', 'A', { deviceId: 'phone-2', pairId: 'pair-2', posterUser: 0 });
  assert.equal(f.views.views.get(3).ending, true, 'another Android user replaces it');
});

test('a Mesh per-phone view carries the pairing, and a stale one is refused', () => {
  const { viewOf } = require('../../shared/hub-route.js');
  const ws = { readyState: 1 };
  const s = { id: 'phone-1', pairId: 'pair-1', hostUp: true, linkUp: false, ctx: { authed: true, ws },
    displayName: () => 'Pixel', peerOs: P.OS.ANDROID, role: 'guest', transport: 'ip', status: {}, lastRx: 0,
    outbound: () => ws };
  const view = viewOf(s);
  assert.equal(view.pairId, 'pair-1', 'the production Mesh view projects the session pairing');
  const f = phoneViewsFixture();
  f.server.current = view;
  assert.equal(f.views._notifOwnerCurrent({ deviceId: 'phone-1', pairId: 'pair-1' }), true);
  assert.equal(f.views._notifOwnerCurrent({ deviceId: 'phone-1', pairId: 'pair-old' }), false, 'a stale pairing is refused');
  f.views.pairLive = () => false;
  assert.equal(f.views._notifOwnerCurrent({ deviceId: 'phone-1', pairId: 'pair-1' }), false, 'a retired pairing is refused even when the view still says it');
});

test('the window start carries the click user and keeps it out of the locked-display start', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'phoneview.js'), 'utf8');
  assert.match(src, /startApp\(s, \{[^}]*user: v\.appUser/, 'the launch gets the window user');
  assert.match(src, /v\.lockedAppDisplay = dark && v\.appUser == null/, 'the unbound locked-display start is never used for a click');
  assert.match(src, /if \(v\.appUser !== null && v\.appUser !== undefined && started === false\)/, 'a refused bound launch opens nothing');
});

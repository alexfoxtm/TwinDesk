// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Round 3 of the notification tap fix: the launch re-proves its phone and pairing after each await,
// the serial that was proved is the serial that dispatches, the retry keeps the click's identity, the
// production Mesh predicate retires a click at Forget or release, and the Bluetooth handoff belongs
// to the phone that asked.
// Every case runs the real PhoneViews._start, startApp, Session and viewOf, or evaluates the
// production Mesh block from mac/mesh/main.js source. Electron, scrcpy and adb are stubbed with
// synthetic ids: no device, no network, no input.
// Run with: node --test mac/test/notif-launch.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const P = require('../../shared/protocol.js');

// Electron stub: PhoneViews needs app/screen/BrowserWindow/ipcMain at require time.
const app = Object.assign(new EventEmitter(), { getLocale: () => 'en' });
const screen = {
  getPrimaryDisplay: () => ({ workAreaSize: { width: 1280, height: 900 }, scaleFactor: 2 }),
  getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 900 } }),
};
class FakeWindow extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.destroyed = false;
    this.webContents = Object.assign(new EventEmitter(), { send() {}, setWindowOpenHandler() {} });
  }
  loadFile() {}
  isDestroyed() { return this.destroyed; }
  isAlwaysOnTop() { return false; }
  isMinimized() { return false; }
  close() { this.destroyed = true; }
  setAspectRatio() {}
  show() {}
  focus() {}
  restore() {}
}
const electron = {
  app, screen, BrowserWindow: FakeWindow, ipcMain: new EventEmitter(),
  Notification: class {}, nativeImage: {}, globalShortcut: {},
};

// A fake scrcpy Session: starts at once and announces the app display (id 12).
class FakeScrcpy extends EventEmitter {
  constructor(adb, serial, opts) {
    super();
    this.adb = adb; this.serial = serial; this.opts = opts; this.closed = false;
    this.log = ['INFO: New display: 1080x2400/420 (id=12)'];
    this.unbound = 0;
  }
  async start() {}
  tap() {}
  stop() { this.closed = true; }
  startApp() { this.unbound++; }
}

const load = Module._load;
Module._load = function (id, parent, ...a) {
  if (id === 'electron') return electron;
  if (id === './scrcpy' && parent && parent.filename === path.join(__dirname, '..', 'phoneview.js')) {
    return { Session: FakeScrcpy, ACTION: {}, TYPE: {} };
  }
  return load.call(this, id, parent, ...a);
};

// The 60 s deadline and the 2 s older-app fallback would hold the process open. They are recorded
// instead (with unref, cleared on drop); every other timeout is real.
const realSetTimeout = global.setTimeout;
const realClearTimeout = global.clearTimeout;
const longTimers = [];
global.setTimeout = (fn, ms, ...rest) => {
  if (ms >= 1000) {
    const t = { fn: () => fn(...rest), ms, cleared: false, unref() {}, ref() { return this; } };
    longTimers.push(t);
    return t;
  }
  return realSetTimeout(fn, ms, ...rest);
};
global.clearTimeout = (t) => {
  if (t && typeof t === 'object' && longTimers.includes(t)) { t.cleared = true; return; }
  realClearTimeout(t);
};
test.after(() => {
  Module._load = load;
  global.setTimeout = realSetTimeout;
  global.clearTimeout = realClearTimeout;
});

const { viewOf } = require('../../shared/hub-route.js');
const { Session } = require('../mesh/session.js');
const MeshPairing = require('../mesh/pairing.js').Pairing;
const DirectPairing = require('../pairing.js').Pairing;
const { PhoneViews } = require('../phoneview.js');
const { startApp } = require('../../shared/appstart.js');

const T = P.T;
const TOKENHASH = 'a'.repeat(64);
const PAIR = P.sha256Hex('notif pair:' + TOKENHASH);
const meshSrc = fs.readFileSync(path.join(__dirname, '..', 'mesh', 'main.js'), 'utf8');
const tick = () => new Promise((r) => setImmediate(r));
const ticks = async (n = 6) => { for (let i = 0; i < n; i++) await tick(); };
const wait = (ms) => new Promise((r) => realSetTimeout(r, ms));
const deferred = () => { let resolve; const p = new Promise((r) => { resolve = r; }); return { p, resolve }; };

// The tree's own Mesh pairLive, evaluated with hub and pairing in scope (as mac/mesh/main.js runs it).
function meshPairLiveFrom(hub, pairing) {
  const m = /pairLive: (\(deviceId, pairId\) => \{[\s\S]*?\n        \}) \}\);/.exec(meshSrc);
  assert.ok(m, 'the production Mesh pairLive block is in mac/mesh/main.js');
  return new Function('hub', 'pairing', `return ${m[1]};`)(hub, pairing);
}

// One phone, one PhoneViews. Mesh: the real Session and viewOf, and the tree's own Mesh pairLive.
function rig({ mesh, serial = 's1', transport = 'wifi', adbFn = null } = {}) {
  const store = { paired: [{ id: 'phone-1', tokenHash: TOKENHASH, lifetime: PAIR }] };
  const pairing = { pairIdOf: (id) => (mesh ? MeshPairing : DirectPairing).prototype.pairIdOf.call(store, id) };
  const sess = new Session('phone-1', {});
  const ws = { readyState: 1 };
  sess.ctx = { authed: true, pairId: PAIR, deviceId: 'phone-1', os: P.OS.ANDROID, transport, ws };
  sess._pairId = PAIR; // the snapshot the authenticated connection takes (session.js)
  Object.defineProperty(sess, 'transport', { get: () => transport });
  const hub = { sessions: new Map([['phone-1', sess]]) };
  const direct = { deviceId: 'phone-1', authed: true, pairId: PAIR, os: P.OS.ANDROID, transport, ws };
  const server = new EventEmitter();
  Object.defineProperty(server, 'current', { get: () => (mesh ? (sess.connected ? viewOf(sess) : null) : direct) });
  const sent = [];
  server.sendToClient = (m) => { sent.push(m.t); return true; };
  const shell = [];
  const adb = {
    shell: (s, cmd) => {
      shell.push(`${s}: ${cmd}`);
      if (adbFn) return adbFn(s, cmd);
      return Promise.resolve(/get-current-user/.test(cmd) ? { code: 0, out: '0\n' }
        : /resolve-activity/.test(cmd) ? { code: 0, out: 'priority=0\ncom.example.chat/.Main\n' }
          : { code: 0, out: 'Starting: Intent { cmp=com.example.chat/.Main }\n' });
    },
  };
  const bridge = Object.assign(new EventEmitter(), {
    serial, state: serial ? 'ready' : 'idle', adb, via: 'wifi',
    _tellPhone() {}, _sound() {}, sessionOpts: (_k, o) => o,
  });
  const phone = Object.assign(new EventEmitter(), { infoId: 'phone-1', info: { maker: 'samsung' } });
  const pairLive = mesh
    ? meshPairLiveFrom(hub, pairing)
    : (deviceId, pairId) => pairing.pairIdOf(deviceId) === pairId; // mac/main.js verbatim
  const settings = { phone: {}, ui: { language: 'en' } };
  const views = new PhoneViews({ bridge, phone, server, getSettings: () => settings, pairLive });
  views.appPanel = { capture: () => null, begin: () => null, owns: () => true, remove: () => false, release() {}, wake: () => true };
  const opened = [];
  views._open = (o) => {
    opened.push({ app: o.app, appUser: o.appUser, appDeviceId: o.appDeviceId, appPairId: o.appPairId, appSerial: o.appSerial });
    return null;
  };
  const notes = [];
  bridge.on('popup', (...a) => notes.push((a[1] && a[1].key) || a[1]));
  const forget = () => { store.paired = []; if (mesh) ws.readyState = 2; views.recheckNotified(); };
  return {
    store, sess, ws, direct, server, sent, shell, bridge, views, opened, notes, settings, forget, pairLive,
    awake: (u) => views._awake({ unlocked: u }, server.current),
  };
}

const click = (r, u = 0) => r.views.openNotified('com.example.chat', 'Chat', { deviceId: 'phone-1', pairId: PAIR, posterUser: u });
const boundWindow = (r, extra = {}) => {
  const win = new FakeWindow({});
  const v = {
    id: 900 + Math.floor(Math.random() * 1000), kind: 'app', app: 'com.example.chat', title: 'Chat', win,
    appUser: 0, appDeviceId: 'phone-1', appPairId: PAIR, appSerial: 's1',
    appPhoneOwner: { id: 'phone-1', socket: r.ws, serial: 's1' },
    keys: { reset() {} }, queue: [], ready: true, eaten: new Set(), ...extra,
  };
  r.views.views.set(v.id, v);
  return v;
};

for (const mesh of [false, true]) {
  const mode = mesh ? 'Mesh' : 'Direct';

  test(`${mode}: a Forget during activity resolution issues no am start`, async () => {
    const gate = deferred();
    const r = rig({
      mesh,
      adbFn: (_s, cmd) => (/resolve-activity/.test(cmd)
        ? gate.p.then(() => ({ code: 0, out: 'com.example.chat/.Main\n' }))
        : Promise.resolve({ code: 0, out: 'Starting: Intent { cmp=com.example.chat/.Main }\n' })),
    });
    const v = boundWindow(r);
    const run = r.views._start(v, { newDisplay: '1080x2400/320' });
    for (let i = 0; i < 40 && !r.shell.some((c) => /resolve-activity/.test(c)); i++) await wait(20);
    assert.ok(r.shell.some((c) => /resolve-activity --brief --user 0/.test(c)), 'resolution started for the click user');
    r.store.paired = [];
    if (mesh) r.ws.readyState = 2; // Forget: the entry is gone, the close has begun, ctx is still authed
    gate.resolve();
    await run;
    await ticks();
    assert.equal(r.shell.filter((c) => /am start/.test(c)).length, 0, 'the start is not issued after Forget');
    assert.equal(v.session && v.session.unbound, 0, 'no unbound scrcpy start either');
  });

  test(`${mode}: a bound window starts exactly one explicit-user launch when nothing is revoked`, async () => {
    const r = rig({ mesh });
    const v = boundWindow(r);
    await r.views._start(v, { newDisplay: '1080x2400/320' });
    await ticks();
    assert.deepStrictEqual(r.shell, [
      's1: cmd package resolve-activity --brief --user 0 -a android.intent.action.MAIN -c android.intent.category.LAUNCHER com.example.chat',
      's1: am start --user 0 --display 12 -n com.example.chat/.Main',
    ], 'one resolve, then one start naming the user and display');
    assert.equal(v.session.unbound, 0, 'never the unbound start');
    assert.equal(v.win.isDestroyed(), false, 'the window stays open');
  });
}

test('the final read binds the serial it proved to the launch (Wi-Fi to USB between proof and open)', async () => {
  const gate = deferred();
  const r = rig({
    adbFn: (s, cmd) => (/get-current-user/.test(cmd) && s === 's1' ? gate.p : Promise.resolve({ code: 0, out: '0\n' })),
  });
  click(r);
  await ticks(); // _notifCheck reads on s1 (held)
  r.bridge.serial = 's2';
  gate.resolve({ code: 0, out: '0\n' });
  await ticks();
  r.awake(true);
  await ticks(); // the final read runs on s2
  assert.deepStrictEqual(r.opened.map((o) => o.appSerial), ['s2'],
    'the launch is bound to the serial the final read used');
});

test('a window whose recorded serial differs from the bridge at start closes without a launch', async () => {
  const r = rig({});
  r.bridge.serial = 's2';
  const v = boundWindow(r, { appSerial: 's1' });
  await r.views._start(v, { newDisplay: '1080x2400/320' });
  await ticks();
  assert.equal(r.shell.filter((c) => /am start/.test(c)).length, 0, 'no start on another transport');
  assert.equal(v.win.isDestroyed(), true, 'the stale window is closed');
});

test('the panel preference retry reads the original serial before reopening the same identity', async (t) => {
  for (const mesh of [false, true]) await t.test(mesh ? 'Mesh' : 'Direct', async (sub) => {
    const proof = deferred();
    const currentUser = { code: 0, out: '10\n' };
    const r = rig({ mesh, adbFn: async (_serial, cmd) => {
      if (cmd === 'am get-current-user') return r.settings.phone.keepPanelOff ? proof.p : currentUser;
      if (cmd.startsWith('cmd package resolve-activity ')) return { code: 0, out: 'com.example.chat/.Main\n' };
      return { code: 0, out: 'Starting: Intent { cmp=com.example.chat/.Main }\n' };
    } });
    sub.after(() => { r.views._notifDrop(); r.views._retireIpc(); });
    click(r, 10);
    await ticks();
    const pending = r.views.notified;
    assert.ok(pending?.timer, 'a real click is waiting for the phone');
    const deadline = pending.timer;
    r.shell.length = 0;
    r.sent.length = 0;
    const v = boundWindow(r, { appUser: 10, keepPanelOff: false, session: { closed: true } });
    r.settings.phone.keepPanelOff = true;
    r.views.panelPreferenceChanged();
    r.views.panelPreferenceChanged();
    assert.deepStrictEqual(r.opened, [], 'the retry waits for a current-user answer');
    assert.deepStrictEqual(r.shell, ['s1: am get-current-user'], 'only one proof is in flight');
    proof.resolve(currentUser);
    await ticks();
    assert.deepStrictEqual(r.opened, [{
      app: v.app, appUser: 10, appDeviceId: 'phone-1', appPairId: PAIR, appSerial: 's1',
    }]);
    assert.equal(v.win.isDestroyed(), true);
    const reopened = boundWindow(r, r.opened[0]);
    r.views.appPanel.begin = () => ({});
    r.views.appPanel.waitUnlocked = async () => true;
    r.views.appPanel.waitForApp = async () => false;
    await r.views._start(reopened, { newDisplay: '1080x2400/320' });
    assert.deepStrictEqual(r.shell, [
      's1: am get-current-user',
      's1: cmd package resolve-activity --brief --user 10 -a android.intent.action.MAIN -c android.intent.category.LAUNCHER com.example.chat',
      's1: am start --user 10 --display 12 -n com.example.chat/.Main',
    ]);
    assert.equal(reopened.session.unbound, 0);
    assert.deepStrictEqual(r.sent, []);
    assert.deepStrictEqual(r.notes, []);
    assert.equal(r.views.notified, pending);
    assert.equal(pending.timer, deadline);
    assert.equal(deadline.cleared, false);
  });
});

test('the panel preference retry stops when its binding or eligibility changes', async (t) => {
  const replaceSocket = (r, mesh) => { (mesh ? r.sess.ctx : r.direct).ws = { readyState: 1 }; };
  const replacePhone = (r, mesh) => { if (mesh) r.sess.id = 'phone-2'; else r.direct.deviceId = 'phone-2'; };
  const cases = [
    { name: 'another phone before the read', before: replacePhone, silent: true },
    { name: 'same pairing reconnected before the read', before: replaceSocket },
    { name: 'serial changed before the read', before: (r) => { r.bridge.serial = 's2'; } },
    { name: 'originally verified serial missing', before: (_r, _mesh, v) => { v.appSerial = ''; } },
    { name: 'Bluetooth without ADB', before: (r) => { r.bridge.state = 'idle'; r.bridge.serial = ''; } },
    { name: 'same pairing reconnected during the read', during: replaceSocket },
    { name: 'Forget during the read', during: (r) => { r.store.paired = []; }, silent: true },
    { name: 'serial changed during the read', during: (r) => { r.bridge.serial = 's2'; } },
    { name: 'ADB went away during the read', during: (r) => { r.bridge.state = 'idle'; } },
    { name: 'setting switched off during the read', during: (r) => { r.settings.phone.keepPanelOff = false; r.views.panelPreferenceChanged(); }, cancelled: true },
    { name: 'another Android user is current', reply: { code: 0, out: '0\n' } },
    { name: 'current user is unreadable', reply: { code: 1, out: '10\n' } },
  ];
  for (const mesh of [false, true]) for (const { name, before, during, reply, silent, cancelled } of cases) {
    await t.test(`${mesh ? 'Mesh' : 'Direct'}: ${name}`, async (sub) => {
      const proof = deferred();
      const r = rig({ mesh, transport: 'ble', adbFn: () => proof.p });
      sub.after(() => r.views._retireIpc());
      const v = boundWindow(r, { appUser: 10, keepPanelOff: false, session: { closed: true } });
      let handoffs = 0;
      r.views.onNoAdb = () => { handoffs++; };
      before?.(r, mesh, v);
      r.settings.phone.keepPanelOff = true;
      r.views.panelPreferenceChanged();
      during?.(r, mesh);
      proof.resolve(reply || { code: 0, out: '10\n' });
      await ticks();
      assert.deepStrictEqual(r.opened, []);
      assert.deepStrictEqual(r.shell, before ? [] : ['s1: am get-current-user']);
      assert.equal(v.win.isDestroyed(), !cancelled);
      assert.deepStrictEqual(r.sent, []);
      assert.equal(handoffs, 0);
      assert.deepStrictEqual(r.notes, silent || cancelled ? [] : ['Couldn’t confirm the Android user for this app. Open it on the phone.']);
    });
  }
});

test('the production Mesh predicate retires a click at Forget and at release, and keeps a guest link', async () => {
  // Direct predicate values, from the store alone.
  for (const [name, stored, ctx, expected] of [
    ['positive', PAIR, { released: false }, true],
    ['Forget, entry removed while the socket is still open', '', { released: false }, false],
    ['release, flag only, socket still open', PAIR, { released: true }, false],
    ['another pairing lifetime', 'pair-old', { released: false }, false],
  ]) {
    const r = rig({ mesh: true });
    r.store.paired = stored ? [{ id: 'phone-1', tokenHash: stored === PAIR ? TOKENHASH : 'b'.repeat(64), lifetime: stored }] : [];
    r.sess.ctx.released = ctx.released;
    assert.equal(r.pairLive('phone-1', PAIR), expected, `${name}: the production Mesh pairLive`);
  }
  // A guest link we dialled, with no stored entry, keeps today's behaviour.
  const store = { paired: [] };
  const s = new Session('mac-2', {});
  const linkPair = P.sha256Hex('notif pair:' + P.sha256Hex('b'.repeat(64))); // a legacy saved lifetime
  s.link = { authed: true, pairing: { token: 'b'.repeat(64), lifetime: linkPair }, ws: { readyState: 1 } };
  s._pairId = linkPair;
  const guest = meshPairLiveFrom({ sessions: new Map([['mac-2', s]]) }, { pairIdOf: (id) => MeshPairing.prototype.pairIdOf.call(store, id) });
  assert.equal(guest('mac-2', linkPair), true, 'a guest link is unchanged');

  // A waiting click: the production predicate, not a stub, decides whether it may launch.
  for (const [name, revoke] of [
    ['Forget, entry only, socket still open', (r) => { r.store.paired = []; }],
    ['release, flag only, socket still open', (r) => { r.sess.ctx.released = true; }],
  ]) {
    const r = rig({ mesh: true });
    click(r);
    await ticks();
    assert.ok(r.views.notified, `${name}: the click waits`);
    revoke(r);
    r.views.recheckNotified();
    assert.equal(r.views.notified, null, `${name}: the wait retires at once`);
    r.awake(true);
    await ticks();
    assert.equal(r.opened.length, 0, `${name}: the late answer opens nothing`);
  }
});

test('the Bluetooth handoff belongs to the asking phone, and every unit bridge resumes it', () => {
  const blk = /  let pendingView = null;\n([\s\S]*?)\n  svc\.phoneViews\.on\('change'/.exec(meshSrc);
  assert.ok(blk, 'the production handoff block is in mac/mesh/main.js');
  const mkUnit = (id, transport) => {
    const bridge = Object.assign(new EventEmitter(), { serial: null });
    const views = Object.assign(new EventEmitter(), {
      notified: null, screens: 0, resumed: 0, pairLive: () => true,
      openApp() {}, openScreen() { this.screens++; }, resumeNotified() { this.resumed++; }, recheckNotified() {},
    });
    return { id, bridge, views, link: { current: { deviceId: id, transport, os: P.OS.ANDROID, pairId: PAIR } } };
  };
  const A = mkUnit('phone-A', 'ble');
  const B = mkUnit('phone-B', 'ble');
  const units = new Map([[A.id, A], [B.id, B]]);
  const needs = [];
  const svc = {
    phone: Object.assign(new EventEmitter(), { all: [B, A], unit: (id) => units.get(id) || null, bridge: B.bridge }), // B was active at setup
    phoneViews: {},
    net: { need: (why) => { needs.push({ why, peer: netPeer.id }); return new Promise(() => {}); }, release() {} },
  };
  const netPeer = { id: 'phone-A', get current() { return { deviceId: 'phone-A', transport: 'ble' }; } };
  const pairing = Object.assign(new EventEmitter(), { pairIdOf: () => PAIR });
  new Function('svc', 'netPeer', 'pairing', 'P', blk[1])(svc, netPeer, pairing, P);

  assert.equal(svc.phoneViews.onNoAdb({ kind: 'screen', deviceId: 'phone-B' }), false,
    'a phone that is not the network peer is refused');
  assert.deepStrictEqual(needs, [], 'and no hotspot is requested through another phone');
  assert.equal(svc.phoneViews.onNoAdb({ kind: 'screen', deviceId: 'phone-A' }), true,
    'the phone the hook is bound to is accepted');
  assert.deepStrictEqual(needs, [{ why: 'phone', peer: 'phone-A' }], 'its own request goes to itself');

  A.bridge.serial = 's-A';
  A.bridge.emit('change');
  if (svc.onPhoneBridge) svc.onPhoneBridge(); // the design's onUnit hook calls this
  assert.equal(A.views.screens, 1, "the asking phone's own bridge resumes its wait");
  assert.match(meshSrc, /u\.bridge\.on\('change', \(\) => svc\.onPhoneBridge && svc\.onPhoneBridge\(\)\)/,
    'every unit bridge is wired to the handoff, not only the one active at setup');

  // A click that already retired on its phone does not keep the wait.
  const n = { seq: 1 };
  A.views.notified = n;
  svc.phoneViews.onNoAdb({ kind: 'app', app: 'com.example.chat', deviceId: 'phone-A', notified: n });
  A.views.notified = null; // the deadline or a newer click retired it
  A.bridge.serial = 's-A2';
  A.bridge.emit('change');
  if (svc.onPhoneBridge) svc.onPhoneBridge();
  assert.equal(A.views.resumed, 0, 'a retired click is not resumed');
});

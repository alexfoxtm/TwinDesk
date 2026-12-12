// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run from the root: node --test mac/test/phoneview-profile.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const Module = require('node:module');
const { resolve } = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const { Phone } = require('../phone');
const P = require('../../shared/protocol');
const { COMMANDS } = require('../../shared/profile-launch');
const { work, clone, users, trust } = require('../../shared/test/lib/profile-launch-fixtures');

const pkg = 'com.fixture.chat';
const comp = pkg + '/.Main';
const revision = '1'.repeat(32);
const later = '2'.repeat(32);
const personal = [{ id: pkg, name: 'Personal Chat' }];
const profiles = [ ['12', 'managed', 'Work Chat'], ['95', 'clone', 'Clone Chat'] ]
  .map(([key, kind, name]) => ({ key, kind, state: 'ready', apps: [{ id: pkg, comp, name }] }));
const show = [];
const app = Object.assign(new EventEmitter(), { getLocale: () => 'en', focus() {} });
const ipcMain = Object.assign(new EventEmitter(), { handlers: new Map(), handle(name, fn) { this.handlers.set(name, fn); } });
let contextMenu;
let lastDisplay = 6;
// Set by a fixture: when a profile asks the page for a decoded-frame receipt, deliver a
// post-placement keyframe and answer it, as the real renderer would.
let autoReceipt = null;

class Window extends EventEmitter {
  constructor() {
    super();
    this.sent = [];
    this.webContents = Object.assign(new EventEmitter(), { send: (channel, message) => {
      this.sent.push([channel, message]);
      if (channel === 'phoneview:status' && message && message.freshAppFrame && typeof message.appFrame === 'string') {
        setImmediate(() => autoReceipt?.(this, message.appFrame));
      }
    } });
  }
  loadFile() { setImmediate(() => { if (this.closed) return; this.emit('ready-to-show'); this.webContents.emit('did-finish-load'); }); }
  isDestroyed() { return !!this.closed; }
  isAlwaysOnTop() { return false; }
  isMinimized() { return false; }
  isVisible() { return !!this.visible; }
  show() { this.visible = true; this.emit('show'); }
  hide() { this.visible = false; this.emit('hide'); }
  focus() { this.focused = true; }
  // Electron: 'close' now, 'closed' after the page's beforeunload round trip. A prevented close
  // leaves the window open, as a camera's does.
  close() {
    if (this.closing || this.closed) return;
    this.closing = true;
    const event = { defaultPrevented: false, preventDefault() { event.defaultPrevented = true; } };
    this.emit('close', event);
    if (event.defaultPrevented) { this.closing = false; return; }
    setTimeout(() => { this.closed = true; this.emit('closed'); }, 5);
  }
}

class Session extends EventEmitter {
  constructor(adb, serial, opts) {
    super();
    Object.assign(this, { adb, serial, opts, displayId: ++lastDisplay, videoStarted: true });
    this.scid = String(this.displayId);
    this.log = [`INFO: New display: 1080x2400/420 (id=${this.displayId})`];
  }
  async start() {}
  startApp() { this.packageStarts = (this.packageStarts || 0) + 1; }
  simple(type) { this.reset = type; }
  tap(k) { this.taps = (this.taps || []).concat(k); }
  key(action, code) { this.keys = (this.keys || []).concat([[action, code]]); }
  text(x) { this.texts = (this.texts || []).concat(x); }
  setClipboard(x) { this.clips = (this.clips || []).concat(x); }
  stop() { this.closed = true; }
}

const electron = {
  app, ipcMain, nativeImage: {}, globalShortcut: {}, BrowserWindow: Window,
  screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1280, height: 900 }, scaleFactor: 2 }) },
  Menu: { buildFromTemplate(items) { contextMenu = items; return { popup() {} }; } },
  Notification: class extends EventEmitter {
    static isSupported() { return true; }
    show() { show.push(this); }
    close() { this.emit('close'); }
  },
};

const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return electron;
  if (id === './scrcpy') return { Session, ACTION: {}, TYPE: require('../scrcpy.js').TYPE };
  if (id === './dockstub') return { DockStub: class {
    constructor(info, fire) { Object.assign(this, { info, fire }); }
    menu() {}
    stop() { this.stopped = true; }
  } };
  return load.call(this, id, ...args);
};
const { Notifs } = require('../notifs');
const { PhoneBridge } = require('../phone-bridge');
const { PhoneViews } = require('../phoneview');
const { setupIpc } = require('../ipc');
test.after(() => { Module._load = load; });

const main = readFileSync(require.resolve('../main'), 'utf8');
const clickAt = main.indexOf('  svc.notifs.profileRequest =');
const wire = (svc, peer, hud) => {
  assert.notEqual(clickAt, -1);
  const end = main.indexOf('\n  });', clickAt);
  assert.ok(end > clickAt);
  new Function('svc', 'peer', 'hud', 'P', main.slice(clickAt, end + '\n  });'.length))(svc, peer, hud, P);
};

async function eventually(assertion, attempts = 50) {
  let error;
  for (let i = 0; i < attempts; i++) {
    try { return assertion(); } catch (err) { error = err; }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw error;
}

async function fixture(t, profileWindows = true, { autoPresent = true } = {}) {
  const peer = new EventEmitter();
  let pair = 'notif-pair';
  const current = peer.current = {
    deviceId: 'fixture-phone', ws: { readyState: 1 }, os: P.OS.ANDROID, authed: true,
    pairId: pair, appsPair: 'apps-pair', appsRequestId: true,
  };
  const requests = [];
  const peerMessages = [];
  peer.outbound = (c) => c === peer.current ? c.ws : null;
  peer.send = (_c, m) => !!requests.push(m);
  peer.sendToClient = (m) => !!peerMessages.push(m);
  const phone = new Phone({ server: peer, pairing: {}, profileInventory: true });
  const settings = { phone: { keepPanelOff: false }, notifs: { receive: true } };
  const commands = [];
  const bridge = Object.assign(Object.create(PhoneBridge.prototype), {
    server: peer, serial: 'fixture-adb', _boundId: current.deviceId, _epoch: 1, state: 'ready',
    embeddedAdb: { active: false }, getSettings: () => settings, _tellPhone() {}, _sound() {},
  });
  const notes = [];
  bridge.on('popup', (_mode, note) => notes.push(note));
  const placed = new Map(); // display id -> Android user last launched there (a fake display inventory)
  bridge.adb = { shell: async (serial, command) => {
    commands.push({ serial, command });
    const refusal = await bridge.intercept?.(command);
    if (refusal) return refusal;
    const user = Number(/--user (10|11)\b/.exec(command)?.[1] || 10);
    let out = command === COMMANDS.current ? '0'
      : command === COMMANDS.users ? users(work, clone)
      : command === COMMANDS.trust ? trust(10) + '\n' + trust(11).split('\n').at(-1)
      : command.startsWith('cmd package resolve-activity ') ? comp
      : null;
    if (command.startsWith('am start ') && command.endsWith(comp)) {
      const display = Number(/--display (\d+)\b/.exec(command)?.[1]);
      if (display) placed.set(display, command.includes(`--user ${user} `) ? user : 0);
      out = 'Starting: Intent { cmp=' + comp + ' }';
    } else if (command === `dumpsys activity activities ${pkg}`) {
      out = [...placed].map(([display, user]) => `Display #${display} (activities from top to bottom):\n  mResumedActivity: ActivityRecord{r u${user} ${comp} t0}\n  * Task{1 #1 type=standard A=10123:${pkg} u${user}}\n    * ActivityRecord{abc u${user} ${comp} t1}`).join('\n');
    }
    return out == null ? { code: 1, out: '' } : { code: 0, out };
  } };
  bridge.control = { adb: bridge.adb, serial: bridge.serial, tap() {} };
  phone.bridge = bridge; // production wires it in main.js: the profile preflight's bound route
  const phoneViews = new PhoneViews({ phone, bridge, server: peer, ...(profileWindows ? { profileWindows: true } : {}), getSettings: () => settings,
    pairLive: (id, lifetime) => id === current.deviceId && lifetime === pair });
  const notifs = new Notifs({ server: peer, helper: new EventEmitter(), getSettings: () => settings });
  autoReceipt = autoPresent ? (win, receipt) => {
    const view = [...phoneViews.views.values()].find((v) => v.win === win);
    if (!view || view.appFrame?.receipt !== receipt) return;
    view.session.emit('video', { config: false, key: true, data: Buffer.of(1) });
    ipcMain.emit('phoneview:in', { sender: win.webContents }, { t: 'appFrame', capture: receipt });
  } : null;
  if (clickAt !== -1) wire({ notifs, phone, phoneViews }, peer, { show: (_mode, note) => notes.push(note) });
  const controlURL = pathToFileURL(resolve(__dirname, '../control.html')).href;
  const control = { webContents: { mainFrame: { url: controlURL } } };
  const actions = setupIpc({ settings, phone, phoneViews, pushState() {}, server: peer, state: { connect: {} },
    getControlWindow: () => control });
  const assetsEvent = () => ({ sender: control.webContents, senderFrame: control.webContents.mainFrame });
  const assets = (event = assetsEvent()) => ipcMain.handlers.get('phoneAssets')(event);
  const send = (type, message, context = current, socket = current.ws) => peer.emit(`t:${type}`, message, context, socket);
  peer.emit('client', current);
  // Asynchronous like production: the availability preflight reads the bound route first, so the
  // first request may be personal-only. Answer the latest request that carries the profile markers.
  const catalog = async (profileRevision) => {
    const from = requests.length;
    send(P.T.PHONE_INFO, { sdk: 35, maker: 'Xiaomi', caps: ['apps.profiles'], profileRevision });
    send(P.T.SCREEN_POLICY, { accept: true });
    send(P.T.PHONE_APPS_READY, {});
    await eventually(() => assert.ok(requests.slice(from).some((r) => r.profileWindows === 1 && r.profileRevision === profileRevision)));
    const request = [...requests.slice(from)].reverse().find((r) => r.profileWindows === 1 && r.profileRevision === profileRevision);
    send(P.T.PHONE_APPS, { requestId: request.requestId, profileRevision, apps: personal, profiles });
  };
  await catalog(revision);
  commands.length = 0; // the availability preflight reads are setup, not a test's own action
  const selection = (key = '12') => {
    const view = phoneViews.profileCatalog();
    const index = phone.profileApps?.profiles.findIndex((row) => row.key === key) ?? -1;
    return { profile: index >= 0 ? view?.groups[index]?.apps[0]?.handle : null, profileSnapshot: view?.snapshot };
  };
  const post = (profileRevision = revision, user = 10, context = current, socket = current.ws) => {
    send(P.T.NOTIF, { id: `${user}|${pkg}|1|null|10001`, app: pkg, title: 'Fixture notification',
      user: 'other', profile: '12', profileRevision }, context, socket);
    return show.at(-1);
  };
  t.after(() => { autoReceipt = null; phoneViews.shutdown(); ipcMain.removeAllListeners(); });
  return { actions, assets, assetsEvent, bridge, catalog, commands, control, current, notes, phone, phoneViews, post, peer, peerMessages, requests, selection, send,
    setPair(lifetime) { pair = lifetime; }, settings };
}

test('Direct keeps personal, work and clone windows distinct through open, reuse, Dock close and reopen', async (t) => {
  const f = await fixture(t);
  const { actions, phoneViews, commands } = f;
  actions.phoneOpenApp({ id: pkg, name: 'Personal Chat' });
  const personal = [...phoneViews.views.values()][0];
  await eventually(() => assert.ok(commands.some(({ command }) => command.startsWith('am start --display '))));
  f.settings.phone.keepPanelOff = true;
  assert.equal(Object.hasOwn(f.phone.assetsView(), 'profileApps'), false);
  const workView = await f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(workView.profileReady));
  actions.phoneAppMenu(f.selection('95'));
  assert.deepEqual(contextMenu.map((item) => item.label), ['Open in a Window']);
  const cloneView = await contextMenu[0].click();
  await eventually(() => assert.ok(cloneView.profileReady));
  assert.equal(await actions.phoneOpenApp(f.selection('12')), workView);
  assert.equal(workView.win.focused, true);
  assert.deepEqual([...phoneViews.stubs.values()].map((stub) => stub.info.id).sort(),
    [`phone:${pkg}`, `phone:${pkg}#12`, `phone:${pkg}#95`]);
  const oldWorkStub = [...phoneViews.stubs.values()].find((stub) => stub.info.id.endsWith('#12'));
  const reopened = await phoneViews.reopenProfile(workView);
  await eventually(() => assert.ok(reopened.profileReady));
  oldWorkStub.fire('quit');
  assert.equal(reopened.win.closed, undefined);
  await eventually(() => assert.ok(workView.win.closed && workView.session.closed));
  assert.equal(reopened.appIdent, workView.appIdent);
  [...phoneViews.stubs.values()].find((stub) => stub.info.id.endsWith('#95')).fire('quit');
  await eventually(() => assert.equal(cloneView.win.closed, true));
  assert.equal(personal.win.closed, undefined);
  assert.deepEqual(commands.filter(({ command }) => command.startsWith('am start ')).map(({ command }) => command), [
    `am start --display ${personal.session.displayId} --windowingMode 1 -n ${comp}`,
    `am start --user 10 --display ${workView.session.displayId} --windowingMode 1 -n ${comp}`,
    `am start --user 11 --display ${cloneView.session.displayId} --windowingMode 1 -n ${comp}`,
    `am start --user 10 --display ${reopened.session.displayId} --windowingMode 1 -n ${comp}`,
  ]);
  assert.ok(commands.every(({ serial }) => serial === 'fixture-adb'));
  assert.equal(f.peerMessages.some(({ t }) => t === P.T.PHONE_WAKE), false);
  assert.equal([workView, cloneView, reopened].some((v) => v.lockedAppDisplay || v.session.packageStarts), false);
  await f.catalog(later);
  await eventually(() => assert.ok(reopened.win.closed));
  assert.equal(personal.win.closed, undefined);
});

test('Direct publishes an opaque profile catalog only to the current control window', async (t) => {
  const f = await fixture(t);
  const catalog = f.assets().profileCatalog;
  assert.ok(catalog);
  assert.equal(catalog.snapshot, f.phone.profileApps.requestId);
  assert.deepEqual(catalog.groups.map(({ kind, state }) => ({ kind, state })), [
    { kind: 'managed', state: 'ready' }, { kind: 'clone', state: 'ready' },
  ]);
  const rows = catalog.groups.flatMap((group) => group.apps);
  assert.equal(rows.length, 2);
  assert.equal(new Set(rows.map((app) => app.handle)).size, 2);
  for (const app of rows) {
    assert.deepEqual(Object.keys(app).sort(), ['handle', 'name']);
    assert.match(app.handle, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  }
  assert.equal(catalog.groups.some((group) => Object.hasOwn(group, 'key')), false);
  assert.equal(JSON.stringify(catalog).includes('apps-pair'), false);
  // Another renderer, even at the same page URL, and a control page at another URL get the ordinary assets.
  const other = { webContents: { mainFrame: { ...f.control.webContents.mainFrame } } };
  assert.equal(f.assets({ sender: other.webContents, senderFrame: other.webContents.mainFrame }).profileCatalog, undefined);
  const frame = { ...f.control.webContents.mainFrame, url: 'about:blank' };
  assert.equal(f.assets({ sender: f.control.webContents, senderFrame: frame }).profileCatalog, undefined);
  // Withdrawn consent removes the projection at once.
  f.peer.emit(`t:${P.T.PHONE_INFO}`, { sdk: 35, caps: [] }, f.current, f.current.ws);
  assert.equal(f.assets().profileCatalog, undefined);
});

test('A profile window shows nothing until the app is placed on its own display for its user', async (t) => {
  const f = await fixture(t);
  const view = await f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(view.profileReady));
  assert.ok(f.commands.some(({ command }) => command === `dumpsys activity activities ${pkg}`));
  assert.ok([...view.win.sent, ...view.queue].some(([channel]) => channel === 'phoneview:status'));
  // The same display with another user's copy of the app is not this launch.
  f.bridge.intercept = (command) => command === `dumpsys activity activities ${pkg}`
    ? { code: 0, out: `Display #${view.session.displayId} (activities from top to bottom):\n  * ActivityRecord{abc u11 ${comp} t1}` } : null;
  const refused = await f.actions.phoneOpenApp(f.selection('95'));
  await eventually(() => assert.ok(refused.win.closed), 700); // the placement witness polls to its deadline
  assert.equal(refused.profileReady, undefined);
  assert.equal([...refused.win.sent, ...refused.queue].some(([channel]) => channel === 'phoneview:video'), false);
  assert.equal(f.notes.at(-1).key, "This phone can't open this kind of app in a window.");
  assert.equal(f.phoneViews.views.size, 1); // the work window's own lifetime is untouched
  assert.equal(view.win.closed, undefined);
  f.bridge.intercept = null;
});

test('A profile notification click names the phone and opens nothing', async (t) => {
  const f = await fixture(t);
  f.post().emit('click');
  assert.equal(f.notes.at(-1).key, 'This notification came from work or cloned apps on the phone. Open it on the phone.');
  assert.equal(f.phoneViews.views.size, 0);
  assert.equal(f.commands.length, 0);
});

for (const scope of ['Android', 'Mac']) {
  test(`${scope} Close cancels an in-flight profile preflight`, async (t) => {
    const f = await fixture(t);
    const workView = await f.actions.phoneOpenApp(f.selection('12'));
    await eventually(() => assert.ok(workView.profileReady));
    const gate = Promise.withResolvers();
    let entered = false;
    f.bridge.intercept = (command) => {
      if (command !== COMMANDS.current) return;
      entered = true;
      return gate.promise;
    };
    const pending = f.actions.phoneOpenApp(f.selection(scope === 'Android' ? '95' : '12'));
    await eventually(() => assert.ok(entered));
    const sibling = scope === 'Mac' ? f.actions.phoneOpenApp(f.selection('95')) : null;
    if (scope === 'Android') f.peer.emit(`t:${P.T.PHONE_MIRROR}`, { open: false }, f.current, f.current.ws);
    else workView.win.close();
    gate.resolve();
    assert.ok((await pending) === false, 'the request held across Close was cancelled');
    await eventually(() => assert.equal(workView.win.closed, true));
    if (!sibling) assert.equal(f.phoneViews.views.size, 0);
    const fresh = await (sibling ?? f.actions.phoneOpenApp(f.selection('95')));
    await eventually(() => assert.ok(fresh.profileReady));
    assert.equal(f.phoneViews.views.size, 1);
    assert.deepEqual(f.commands.filter(({ command }) => command.startsWith('am start ')).map(({ command }) => command), [
      `am start --user 10 --display ${workView.session.displayId} --windowingMode 1 -n ${comp}`,
      `am start --user 11 --display ${fresh.session.displayId} --windowingMode 1 -n ${comp}`,
    ]);
  });
}

test('Mac Close retires an older concurrent open of the same profile, not a fresh one', async (t) => {
  const f = await fixture(t);
  const gate = Promise.withResolvers();
  let held = false;
  f.bridge.intercept = (command) => {
    if (command !== COMMANDS.current || held) return;
    held = true;
    return gate.promise;
  };
  const older = f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(held));
  const newer = await f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(newer.profileReady));
  const starts = f.commands.filter(({ command }) => command.startsWith('am start ')).length;
  assert.equal(starts, 1);
  newer.win.close();
  gate.resolve();
  assert.equal(await older, false, 'the open that started before the Close was retired');
  await eventually(() => assert.equal(newer.win.closed, true));
  await eventually(() => assert.equal(f.phoneViews.views.size, 0));
  assert.equal(f.commands.filter(({ command }) => command.startsWith('am start ')).length, starts);
  const fresh = await f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(fresh.profileReady));
  assert.equal(f.phoneViews.views.size, 1);
});

test('A click that replaces a same-identity window whose session ended still opens a usable window', async (t) => {
  const f = await fixture(t);
  const first = await f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(first.profileReady));
  first.session.closed = true; // the session ended; its window has not finished closing
  const second = await f.actions.phoneOpenApp(f.selection('12'));
  assert.ok(second && typeof second === 'object' && second !== first);
  assert.ok(second.profileLaunch.live(), 'the replacement is not retired by the window it replaces');
  await eventually(() => assert.ok(f.phoneViews._profileUsable(second)));
});

test('reopenProfile keeps its replacement when the old window finishes closing during preflight', async (t) => {
  const f = await fixture(t);
  const workView = await f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(workView.profileReady));
  const gate = Promise.withResolvers();
  let held = false;
  f.bridge.intercept = (command) => {
    if (command !== COMMANDS.current || held) return;
    held = true;
    return gate.promise;
  };
  const pending = f.phoneViews.reopenProfile(workView);
  await eventually(() => assert.ok(held));
  await new Promise((resolve) => setTimeout(resolve, 20)); // the old window's 'closed' lands now
  gate.resolve();
  const reopened = await pending;
  assert.ok(reopened && typeof reopened === 'object', 'reopen returned a view');
  await eventually(() => assert.ok(reopened.profileReady));
  assert.equal(f.phoneViews.views.size, 1);
});

test('Keep panel off retries a black profile window without retiring the replacement', async (t) => {
  const f = await fixture(t);
  const workView = await f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(workView.profileReady));
  workView.started = true;
  workView.session.videoStarted = false; // started with no video: a black window
  f.settings.phone.keepPanelOff = true;
  f.phoneViews.panelPreferenceChanged();
  await eventually(() => {
    const views = [...f.phoneViews.views.values()];
    assert.equal(views.length, 1);
    assert.ok(views[0] !== workView && f.phoneViews._profileUsable(views[0]));
  });
  assert.equal(f.commands.filter(({ command }) => command.startsWith('am start ')).length, 2);
});

test('Android Close from the fallback socket cancels a profile open; an unrelated socket does not', async (t) => {
  const f = await fixture(t);
  const alt = { readyState: 1 };
  f.current.alt = alt;
  let gate = Promise.withResolvers();
  let held = false;
  f.bridge.intercept = (command) => {
    if (command !== COMMANDS.current || held) return;
    held = true;
    return gate.promise;
  };
  const first = f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(held));
  f.peer.emit(`t:${P.T.PHONE_MIRROR}`, { open: false }, f.current, { readyState: 1 });
  gate.resolve();
  const firstView = await first;
  await eventually(() => assert.ok(firstView?.profileReady));

  gate = Promise.withResolvers();
  held = false;
  f.bridge.intercept = (command) => {
    if (command !== COMMANDS.current || held) return;
    held = true;
    return gate.promise;
  };
  const pending = f.actions.phoneOpenApp(f.selection('95'));
  await eventually(() => assert.ok(held));
  f.peer.emit(`t:${P.T.PHONE_MIRROR}`, { open: false }, f.current, alt);
  gate.resolve();
  assert.equal(await pending, false);
  await eventually(() => assert.equal(f.phoneViews.views.size, 0));
  assert.equal(f.commands.filter(({ command }) => command.startsWith('am start ')).length, 1);
});

test('profile open and menu IPC require the current control window and its control page', async (t) => {
  const f = await fixture(t);
  const { webContents } = f.control;
  const frame = webContents.mainFrame;
  const other = { mainFrame: { ...frame } };
  const selection = f.selection('12');
  const denied = [
    { sender: other, senderFrame: other.mainFrame },
    { sender: webContents, senderFrame: { ...frame } },
  ];
  contextMenu = null;
  for (const event of denied) {
    ipcMain.emit('phoneOpenApp', event, selection);
    ipcMain.emit('phoneAppMenu', event, selection);
  }
  frame.url = 'about:blank';
  const event = { sender: webContents, senderFrame: frame };
  ipcMain.emit('phoneOpenApp', event, selection);
  ipcMain.emit('phoneAppMenu', event, selection);
  assert.deepEqual([f.commands.length, contextMenu], [0, null]);

  frame.url = other.mainFrame.url;
  ipcMain.emit('phoneOpenApp', event, selection);
  await eventually(() => assert.ok([...f.phoneViews.views.values()][0]?.profileReady));
  ipcMain.emit('phoneAppMenu', event, selection);
  assert.deepEqual(contextMenu.map((item) => item.label), ['Open in a Window']);
  // The native menu outlives its event: a replaced control page cannot start anything from it.
  const starts = f.commands.filter(({ command }) => command.startsWith('am start ')).length;
  const click = contextMenu[0].click;
  f.control.webContents = { mainFrame: { ...frame } };
  assert.equal(await click(), false);
  assert.equal(f.commands.filter(({ command }) => command.startsWith('am start ')).length, starts);
  f.control.webContents = webContents;
  const reused = await click();
  assert.ok(reused && reused.profileReady);
});

test('Direct fails closed before launch on stale, denied, wrong-user or disabled routes', async (t) => {
  const f = await fixture(t);
  const { actions, phoneViews, commands, current, bridge } = f;
  // A forged ingress and a contradictory notification key cannot confer authority.
  f.post(revision, 10, { ...current }, current.ws).emit('click');
  assert.equal(commands.length, 0);
  f.post(revision, 11).emit('click');
  assert.equal(commands.length, 0);
  assert.equal(phoneViews.views.size, 0);

  const staleToast = f.post();
  const staleSelection = f.selection('12');
  actions.phoneAppMenu(staleSelection);
  const staleMenu = contextMenu[0];
  await f.catalog(later);
  staleToast.emit('click');
  assert.equal(await actions.phoneOpenApp(staleSelection), false);
  assert.equal(await staleMenu.click(), false);

  await eventually(() => assert.equal(f.phone._accessCheck, null)); // no availability read still in flight
  const count = commands.length;
  ipcMain.emit('phoneOpenApp', {}, f.selection('12'));
  assert.equal(await actions.phoneOpenApp(f.selection('not-a-profile')), false);
  await actions.phoneOpenApp({ id: pkg, profile: null });
  assert.equal(commands.length, count);
  assert.equal(phoneViews.views.size, 0);

  const proceed = Promise.withResolvers();
  let reads = 0;
  bridge.intercept = (command) => {
    if (command === COMMANDS.current && ++reads === 2) return proceed.promise;
  };
  const view = await actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.equal(reads, 2));
  phoneViews.close(view.id);
  proceed.resolve();
  await eventually(() => assert.ok(view.session.closed));
  assert.equal(commands.some(({ command }) => command.startsWith('am start ')), false);

  bridge.intercept = (command) => {
    if (command.startsWith('am start ')) return { code: 1, out: '', err: 'SecurityException: not allowed' };
  };
  const denied = await actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(denied.win.closed));
  assert.equal(denied.session.packageStarts, undefined);
  assert.equal(f.notes.at(-1).key, "The phone's work policy doesn't allow opening this app from a computer.");

  bridge.intercept = null;
  // A definitive loss at start retired the whole snapshot: a fresh consent revision is needed.
  assert.equal(f.assets().profileCatalog, undefined);
  await f.catalog('3'.repeat(32));
  const active = await actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(active.profileReady));
  const sibling = await actions.phoneOpenApp(f.selection('95'));
  await eventually(() => assert.ok(sibling.profileReady));
  f.setPair('forgotten');
  phoneViews.closeStaleProfiles(); // the pairing-store event calls this while the socket is still open
  await eventually(() => assert.ok(active.win.closed && sibling.win.closed));
  await eventually(() => assert.equal(phoneViews.views.size, 0));
  assert.equal(phoneViews.stubs.size, 0);
  assert.equal(await actions.phoneOpenApp(f.selection('12')), false);

  const disabled = await fixture(t, false);
  const before = disabled.commands.length;
  assert.equal(await disabled.actions.phoneOpenApp(disabled.selection('12')), false);
  disabled.post().emit('click');
  assert.equal(disabled.commands.length, before);
  assert.equal(disabled.phoneViews.views.size, 0);
});

test('A profile window shows, docks and takes input only after a decoded post-placement frame follows placement', async (t) => {
  const f = await fixture(t, true, { autoPresent: false });
  const gate = Promise.withResolvers();
  f.bridge.intercept = (command) => command === `dumpsys activity activities ${pkg}` ? gate.promise : null;
  const view = await f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(f.commands.some(({ command }) => command === `dumpsys activity activities ${pkg}`)));
  view.session.videoStarted = false; // the encoder has produced no frame yet
  view.session.emit('video', { config: false, key: true, data: Buffer.of(9) }); // a picture from before placement
  let taps = 0;
  view.session.tap = () => taps++;
  ipcMain.emit('phoneview:in', { sender: view.win.webContents }, { t: 'nav', key: 'home' });
  assert.equal(taps, 0, 'no input before the window is usable');
  gate.resolve({ code: 0, out: `Display #${view.session.displayId} (activities from top to bottom):\n  mResumedActivity: ActivityRecord{r u10 ${comp} t0}\n  * ActivityRecord{abc u10 ${comp} t1}` });
  await eventually(() => assert.ok(view.appFrame?.profile), 100);
  // Placement succeeded, but with no decoded-frame receipt the window stays hidden, undocked and inert.
  assert.equal(view.profileReady, undefined);
  assert.equal(view.win.visible, undefined);
  assert.equal(f.phoneViews.stubs.size, 0);
  assert.equal([...view.win.sent, ...view.queue].some(([channel, m]) => channel === 'phoneview:video' && m.data?.[0] === 9), false, 'the pre-placement picture was discarded');
  view.session.emit('video', { config: false, key: true, data: Buffer.of(1) });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(view.profileReady, undefined, 'a delivered keyframe alone is not a decoded frame');
  ipcMain.emit('phoneview:in', { sender: view.win.webContents }, { t: 'appFrame', capture: view.appFrame.receipt });
  await eventually(() => assert.ok(view.profileReady && view.win.visible));
  assert.equal(f.phoneViews.stubs.size, 1);
  ipcMain.emit('phoneview:in', { sender: view.win.webContents }, { t: 'nav', key: 'home' });
  assert.equal(taps, 1, 'display input works once the window is usable');
});

test('Only a fresh scrcpy stream and receipt publish the first profile and its Android Close', async (t) => {
  const f = await fixture(t, true, { autoPresent: false });
  Object.assign(f.bridge, { phone: f.phone, known: new Set(), netSound: {}, _tellPhone: PhoneBridge.prototype._tellPhone });
  f.phone.pairing.list = () => [];
  f.phone.discovery = { list: () => [] };
  const messages = () => f.peerMessages.filter((m) => m.t === P.T.ADB_BRIDGE);
  const start = Promise.withResolvers();
  f.bridge.intercept = (command) => command.startsWith('am start ') ? start.promise : null;
  const v = await f.actions.phoneOpenApp(f.selection());
  await eventually(() => assert.ok(f.commands.some(({ command }) => command.startsWith('am start '))));
  const { Session: Reader, CODEC, TYPE } = require('../scrcpy.js');
  const stream = Object.assign(new EventEmitter(), { resume() {} });
  Object.assign(v.session, { video: stream, _reader: Reader.prototype._reader });
  await Reader.prototype._readStreams.call(v.session, 'video');
  const head = Buffer.alloc(68);
  head.writeUInt32BE(CODEC.h264, 64);
  const session = Buffer.alloc(12);
  session[0] = 0x80;
  session.writeUInt32BE(640, 4);
  session.writeUInt32BE(800, 8);
  const packet = (flags, data) => {
    const header = Buffer.alloc(12);
    header.writeBigUInt64BE(flags);
    header.writeUInt32BE(data.length, 8);
    return Buffer.concat([header, data]);
  };
  const config = packet(1n << 62n, Buffer.of(0, 0, 1, 0x67, 0x42, 0, 0x1f));
  const key = (pts) => packet((1n << 61n) | pts, Buffer.of(0, 0, 1, 0x65));
  const feed = async (...parts) => {
    stream.emit('data', Buffer.concat(parts));
    await new Promise((resolve) => setImmediate(resolve));
  };
  const pictures = () => v.win.sent.filter(([ch, m]) => ch === 'phoneview:video' && !m.config).map(([, m]) => m.pts);
  const input = (m) => ipcMain.emit('phoneview:in', { sender: v.win.webContents }, m);
  await feed(head, session, config, key(1n).subarray(0, -1));
  start.resolve();
  await eventually(() => assert.equal(v.session.reset, TYPE.RESET_VIDEO));
  const receipt = { t: 'appFrame', capture: v.appFrame.receipt };
  await feed(key(1n).subarray(-1), key(2n));
  assert.deepEqual(pictures(), [], 'neither the split packet nor another picture from the old encoder reaches the page');
  input(receipt);
  input({ t: 'nav', key: 'home' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(!v.win.visible && !v.session.taps && !f.phoneViews.stubs.size);
  assert.equal(messages().at(-1).viewed, false);
  await feed(session, config, key(3n));
  assert.deepEqual(pictures(), [3]);
  input(receipt);
  await eventually(() => assert.equal(messages().at(-1).viewed, true));
  assert.ok(v.win.visible);
  assert.equal(f.phoneViews.stubs.size, 1);
  v.win.hide();
  assert.equal(messages().at(-1).viewed, false);
  assert.deepEqual(f.phoneViews.list(), []);
  v.win.show();
  assert.equal(messages().at(-1).viewed, true);
  assert.doesNotMatch(JSON.stringify(messages()), /com\.instagram|Work Chat|fixture-phone|fixture-adb/);
  f.send(P.T.PHONE_MIRROR, { open: false });
  assert.equal(messages().at(-1).viewed, false);
  await eventually(() => assert.ok(v.win.closed));
});

test('Reuse and Dock activation cannot interact while a single placement check is outstanding', async (t) => {
  const f = await fixture(t);
  const v = await f.actions.phoneOpenApp(f.selection());
  await eventually(() => assert.ok(v.profileReady));
  const stub = [...f.phoneViews.stubs.values()][0];
  const pending = Promise.withResolvers();
  let reads = 0;
  f.bridge.intercept = (command) => {
    if (command === `dumpsys activity activities ${pkg}` && ++reads === 1) return pending.promise;
  };
  const reuse = f.actions.phoneOpenApp(f.selection());
  await eventually(() => assert.equal(reads, 1));
  const before = v.win.sent.length;
  stub.fire('focus', 0);
  v.session.emit('video', { key: true, data: Buffer.of(1) });
  v.session.emit('audio', { data: Buffer.of(2) });
  ipcMain.emit('phoneview:in', { sender: v.win.webContents }, { t: 'nav', key: 'home' });
  pending.resolve({ code: 0, out: `Display #${v.session.displayId} (activities from top to bottom):\n  mResumedActivity: ActivityRecord{r u11 ${comp} t0}` });
  assert.ok((await reuse) === false);
  assert.equal(reads, 1);
  assert.ok(v.ending && !v.win.focused && !v.session.taps);
  assert.equal(v.win.sent.slice(before).some(([ch]) => ['phoneview:video', 'phoneview:audio'].includes(ch)), false);
});

test('A locked answer retires the open profile window and its published catalog', async (t) => {
  const f = await fixture(t);
  const view = await f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(view.profileReady));
  assert.ok(f.assets().profileCatalog);
  f.bridge.intercept = (command) => command === COMMANDS.trust ? { code: 0, out: trust(10, 1) } : null;
  // The same row checked again now reports a device lock: the copy already open is not usable.
  assert.equal(await f.actions.phoneOpenApp(f.selection('12')), false);
  assert.equal(f.notes.at(-1).key, 'Unlock work apps on the phone to open this app.');
  await eventually(() => assert.ok(view.win.closed));
  assert.equal(f.assets().profileCatalog, undefined);
  assert.equal(f.phoneViews.profileRow({ profile: 'stale-handle', profileSnapshot: 'stale' }), null);
});

test('A usable profile window keeps display input and refuses phone-wide, clipboard, file and export actions', async (t) => {
  const f = await fixture(t);
  const view = await f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(view.profileReady));
  f.settings.phone.enterAll = true;
  f.send(P.T.PHONE_ACTIVE_APP, { pkg: 'com.fixture.other', multi: true });
  const send = (m) => ipcMain.emit('phoneview:in', { sender: view.win.webContents }, m);
  send({ t: 'key', code: 'Enter', down: true });
  assert.equal(f.peerMessages.some(({ t }) => t === P.T.PHONE_SEND), false, 'no phone-wide Send');
  assert.ok(view.session.keys?.length, 'Enter still reaches the display as a key');
  send({ t: 'text', text: '例' });
  assert.equal(view.session.clips, undefined, 'no clipboard paste');
  let files = 0;
  f.phoneViews.fileSend = { sendBatch() { files++; } };
  ipcMain.emit('phoneview:drop', { sender: view.win.webContents }, ['/tmp/fixture']);
  assert.equal(files, 0, 'no file send');
  let saves = 0;
  f.phoneViews.saver._shot = () => saves++;
  f.phoneViews.saver._rec = () => saves++;
  send({ t: 'shot', save: true });
  send({ t: 'rec', begin: true, id: '1', ext: 'mp4' });
  assert.equal(saves, 0, 'no screenshot or recording');
  send({ t: 'nav', key: 'home' });
  assert.ok(view.session.taps?.length, 'navigation on the display still works');
});

test('Close cancels a scheduled swipe and discards queued media', async (t) => {
  const f = await fixture(t);
  const view = await f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(view.profileReady));
  view.size = { width: 640, height: 800 };
  let touches = 0;
  view.session.touch = () => touches++;
  const orig = global.setInterval;
  let tick;
  try {
    global.setInterval = (fn) => { tick = fn; return 1; };
    ipcMain.emit('phoneview:in', { sender: view.win.webContents }, { t: 'swipe', dir: 'down' });
  } finally { global.setInterval = orig; }
  assert.equal(typeof tick, 'function');
  view.ready = false; // the page has not loaded yet: media waits in the queue
  const videos = () => [...view.win.sent, ...view.queue].filter(([channel]) => channel === 'phoneview:video').length;
  const before = videos();
  view.session.emit('video', { config: false, data: Buffer.of(2) }); // queued for a page not loaded yet
  assert.ok(view.queue.some(([channel]) => channel === 'phoneview:video'));
  const at = touches;
  f.phoneViews.close(view.id);
  tick(); // a tick already scheduled before the Close
  view.win.webContents.emit('did-finish-load'); // the page's late load flush
  assert.equal(touches, at);
  assert.equal(videos(), before);
});

test('Profile window state and catalog rows never carry the package', async (t) => {
  const f = await fixture(t);
  const view = await f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(view.profileReady));
  const rows = f.phoneViews.list();
  assert.deepEqual(rows.map(({ app, title }) => ({ app, title })), [{ app: null, title: 'App window' }]);
  assert.equal(JSON.stringify(rows).includes(pkg), false);
  // The accepted row's name falls back to its package: that row is left out of the catalog.
  const from = f.requests.length;
  f.phone.captureAppsRefresh()();
  const fresh = () => f.requests.slice(from).find((r) => r.profileRevision === revision &&
    r.profileWindows === 1 && r.profiles === true && r.profileAccess?.length === 2);
  await eventually(() => assert.ok(fresh()));
  f.send(P.T.PHONE_APPS, { requestId: fresh().requestId, profileRevision: revision, apps: personal,
    profiles: [{ ...profiles[0], apps: [{ id: pkg, comp, name: '' }] }] });
  const catalog = f.assets().profileCatalog;
  assert.ok(catalog);
  assert.deepEqual(catalog.groups.map(({ apps }) => apps.length), [0]);
  assert.equal(JSON.stringify(catalog).includes(pkg), false);
});

test('A profile window sends no phone-wide key to either key backend', async (t) => {
  const f = await fixture(t);
  const view = await f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(view.profileReady));
  let hid = 0;
  view.session.uhidCreate = () => { hid++; };
  view.session.uhidInput = () => { hid++; };
  f.settings.phone.uhid = true;
  const send = (m) => ipcMain.emit('phoneview:in', { sender: view.win.webContents }, m);
  send({ t: 'key', code: 'AudioVolumeUp', down: true });
  send({ t: 'key', code: 'MediaPlayPause', down: true });
  assert.equal(view.session.keys, undefined, 'no Android keycode for the phone-wide keys');
  assert.equal(hid, 0, 'no HID report either');
  f.settings.phone.uhid = false;
  send({ t: 'key', code: 'ArrowUp', down: true });
  assert.ok(view.session.keys?.some(([, code]) => code === 19), 'an ordinary display key still works');
});

test('A delayed Enter never reaches a retired profile session', async (t) => {
  const f = await fixture(t);
  const view = await f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(view.profileReady));
  // Instagram's Enter without Accessibility: Tab now, Enter in 40 ms (shared/phonechat.js).
  view.app = 'com.instagram.android';
  ipcMain.emit('phoneview:in', { sender: view.win.webContents }, { t: 'key', code: 'Enter', down: true });
  assert.ok(view.session.taps.includes(61), 'the first key goes at once');
  f.setPair('forgotten');
  f.phoneViews.closeStaleProfiles();
  await eventually(() => assert.ok(view.ending));
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(view.session.taps.includes(66), false, 'the scheduled Enter is refused by the retired view');
});

test('A released phone stops profile video and swipe before the socket closes', async (t) => {
  const f = await fixture(t);
  const view = await f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(view.profileReady));
  view.size = { width: 640, height: 800 };
  let touches = 0;
  view.session.touch = () => touches++;
  const orig = global.setInterval;
  let tick;
  try {
    global.setInterval = (fn) => { tick = fn; return 1; };
    ipcMain.emit('phoneview:in', { sender: view.win.webContents }, { t: 'swipe', dir: 'down' });
  } finally { global.setInterval = orig; }
  const videos = () => [...view.win.sent, ...view.queue].filter(([channel]) => channel === 'phoneview:video').length;
  const before = videos();
  f.current.released = true; // BYE marked the context released; its socket's closed event is still pending
  view.session.emit('video', { config: false, key: true, data: Buffer.of(3) });
  tick();
  assert.equal(videos(), before, 'no queued video reaches a released session');
  assert.equal(touches, 1, 'only the swipe start, no further touch');
});

test('Reopening a profile row re-proves placement and refuses a lost app', async (t) => {
  const f = await fixture(t);
  const view = await f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(view.profileReady));
  assert.equal(view.win.visible, true);
  // The app left the foreground on that display: only history remains.
  f.bridge.intercept = (command) => command === `dumpsys activity activities ${pkg}`
    ? { code: 0, out: `Display #${view.session.displayId} (activities from top to bottom):\n  * ActivityRecord{abc u10 ${comp} t1}` } : null;
  assert.equal(await f.actions.phoneOpenApp(f.selection('12')), false);
  await eventually(() => assert.ok(view.win.closed)); // no retry after a negative active read
  f.bridge.intercept = null;
});

test('An active profile window re-proves placement and stops on loss', async (t) => {
  const f = await fixture(t);
  const view = await f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(view.profileReady));
  // Only history remains on that display: the active check must stop the window.
  f.bridge.intercept = (command) => command === `dumpsys activity activities ${pkg}`
    ? { code: 0, out: `Display #${view.session.displayId} (activities from top to bottom):\n  * ActivityRecord{abc u10 ${comp} t1}` } : null;
  await f.phoneViews._revalidateProfilePlacement(view);
  await eventually(() => assert.ok(view.win.closed));
  assert.equal(f.assets().profileCatalog, undefined);
  f.bridge.intercept = null;
});

test('A definitive lock at start retires another open app of that profile', async (t) => {  const f = await fixture(t);
  const first = await f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(first.profileReady));
  await eventually(() => assert.equal(f.phone._accessCheck, null)); // no availability read still in flight
  let trusts = 0;
  // The preflight's trust read succeeds; the launch's second one reports the device locked.
  f.bridge.intercept = (command) => command === COMMANDS.trust && ++trusts === 2 ? { code: 0, out: trust(10, 1) } : null;
  const second = await f.actions.phoneOpenApp(f.selection('95'));
  await eventually(() => assert.ok(second.win.closed));
  await eventually(() => assert.ok(first.win.closed));
  assert.equal(f.assets().profileCatalog, undefined);
  assert.equal(f.notes.at(-1).key, 'Unlock work apps on the phone to open this app.');
  f.bridge.intercept = null;
});

test('A released former context’s late Close cannot close a profile window', async (t) => {
  const f = await fixture(t);
  const view = await f.actions.phoneOpenApp(f.selection('12'));
  await eventually(() => assert.ok(view.profileReady));
  const former = { ...f.current, released: true };
  f.send(P.T.PHONE_MIRROR, { open: false }, former, f.current.ws);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(view.win.closed, undefined, 'the allocated window survives a released context');
  f.send(P.T.PHONE_MIRROR, { open: false }, f.current, f.current.ws);
  await eventually(() => assert.equal(view.win.closed, true));
});

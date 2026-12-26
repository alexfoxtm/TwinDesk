// TwinDesk — GPL-3.0, see LICENSE.
// Run with: node --test mac/test/slot-guard.js
// While a phone or tablet shows slot 0 (Extend's TwinDesk display), other users do not take it:
// Apps › Open on a virtual display opens on the shared screen, a PC app or ReZume places no window on it,
// and Move windows parks past the screens' edge. Nothing already there is moved off it.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const Module = require('module');

const screen = new EventEmitter();
let all = [];
screen.getAllDisplays = () => all;
screen.getPrimaryDisplay = () => all[0] || { id: -1 };
screen.getCursorScreenPoint = () => ({ x: 0, y: 0 });
const originalLoad = Module._load;
Module._load = function (request) {
  if (request === 'electron') return { screen, desktopCapturer: { getSources: async () => [] },
    systemPreferences: { getMediaAccessStatus: () => 'granted' } };
  return originalLoad.apply(this, arguments);
};
const { Displays } = require('../displays');
const { Apps } = require('../apps');
const movewin = require('../movewin');
Module._load = originalLoad;

const display = (id, x, width, height) => ({ id, label: 'Display', size: { width, height },
  bounds: { x, y: 0, width, height }, scaleFactor: 2 });

async function withSlot0() {
  all = [display(1, 0, 1512, 982)];
  const helper = new EventEmitter();
  helper.proc = {};
  helper.request = async (cmd, args = {}) => {
    if (cmd !== 'createDisplay') return {};
    all = all.filter((d) => d.id !== 5);
    all.push(display(5, 1512, args.width, args.height));
    screen.emit('display-added', {}, all.at(-1));
    return { displayId: 5, pixelWidth: args.width * 2, pixelHeight: args.height * 2 };
  };
  const settings = { sharing: { on: true }, virtual: { enabled: true, width: 1920, height: 1080 },
    apps: { onVirtual: true } };
  const displays = new Displays(helper, () => settings);
  displays.setOverride({ width: 1080, height: 2520 });
  await displays.applying;
  return { displays, settings };
}

function cleanup(displays) {
  clearTimeout(displays.changeTimer);
  clearTimeout(displays.sourceProbeTimer);
  clearTimeout(displays.fallbackStableTimer);
  screen.removeAllListeners();
}

test('slot 0 is on a phone only while a phone viewer shows it', async () => {
  const { displays } = await withSlot0();
  try {
    assert.equal(displays.virtualId, 5);
    assert.equal(displays.phoneOnSlot0(), false, 'no phone viewer');
    let shows = 1;
    const phone = {};
    displays.phoneView(phone, () => shows);
    assert.equal(displays.phoneOnSlot0(), false, 'the phone mirrors the main display');
    assert.deepEqual(displays.parkBounds(), displays.virtualBounds(), 'Move windows parks on slot 0 as before');
    shows = 5;
    assert.equal(displays.phoneOnSlot0(), true, 'the phone shows slot 0');
    assert.equal(displays.parkBounds(), null, 'Move windows parks past the edge');
    assert.ok(displays.virtualBounds(), 'slot 0 is still there');
    displays.phoneView(phone, null);
    assert.equal(displays.phoneOnSlot0(), false, 'the phone viewer closed');
  } finally { cleanup(displays); }
});

test('Apps › Open on a virtual display does not take slot 0 from a phone', async () => {
  const { displays, settings } = await withSlot0();
  try {
    settings.virtual.enabled = false; // Mirror: apps.onVirtual would hold slot 0 for the apps
    const holds = [];
    const hold = displays.hold.bind(displays);
    displays.hold = (reason, on, picker) => { holds.push([reason, on]); return hold(reason, on, picker); };
    const apps = new Apps({ server: new EventEmitter(), helper: {}, displays, stream: { view: {} }, getSettings: () => settings });
    displays.phoneView('phone', () => 5);
    apps._holdVirtual(true);
    assert.deepEqual(holds, [], 'no apps-open hold while the phone shows slot 0');
    displays.phoneView('phone', null);
    apps._holdVirtual(true);
    assert.deepEqual(holds, [['apps-open', true]], 'held again once the phone has gone');
    // Held before the phone came: kept (nothing on slot 0 is moved off it).
    displays.phoneView('phone', () => 5);
    apps._holdVirtual(true);
    assert.deepEqual(holds, [['apps-open', true]]);
    assert.ok(displays.holds.has('apps-open'));
    await displays.applying;
  } finally { cleanup(displays); }
});

test('Move windows parks past the edge while a phone shows slot 0', async (t) => {
  const { displays, settings } = await withSlot0();
  try {
    settings.apps.moveWindows = true;
    const placed = [];
    const as = {
      getSettings: () => settings, accepts: true, server: { current: { transport: 'lan' } }, moved: new Map(),
      displays, _mine: () => false, _poll() {}, emit() {}, _holdDisplay: () => Promise.resolve(),
      _edge: () => ({ x: 9000, y: 80, width: 100000, height: 100000 }),
      helper: { request: async (cmd, args) => {
        if (cmd === 'appWindows') return { windows: [{ wid: 7, pid: 70, x: 10, y: 10, w: 400, h: 300 }] };
        if (cmd === 'appPlace') placed.push(args);
        return {};
      } },
    };
    // The display is ready immediately. Advance the grab delay without leaving the
    // losing four-second display timeout from Promise.race on the real clock.
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const move = async () => {
      const pending = movewin.moveOut(as, 7, 70);
      await new Promise((resolve) => setImmediate(resolve));
      t.mock.timers.tick(60);
      return pending;
    };
    displays.phoneView('phone', () => 5);
    assert.equal(await move(), true);
    assert.deepEqual(placed.at(-1), { wid: 7, x: 9040, y: 140 }, 'past the edge, not on the phone\'s picture');
    displays.phoneView('phone', null);
    as.moved.clear();
    assert.equal(await move(), true);
    const vb = displays.virtualBounds();
    assert.deepEqual(placed.at(-1), { wid: 7, x: vb.x + 40, y: vb.y + 60 }, 'on slot 0 when no phone shows it');
  } finally {
    t.mock.timers.reset(); // cleanup clears real timers armed by withSlot0
    cleanup(displays);
  }
});

// A PC's Mac app (Apps tab, or ReZume) in global Extend: its windows are moved onto the PC's picture a
// few times after launch. While a phone shows slot 0 none of those moves lands there; without a phone
// they land on the shared display as before.
async function launchAndAdopt(t, displays, settings, stream = { view: {} }) {
  const calls = [];
  const helper = { request: async (cmd, args) => {
    calls.push({ cmd, args });
    if (cmd === 'appLaunch') return { pid: args.appId === 'com.example.Two' ? 72 : 71 };
    if (cmd === 'appWindows') return { windows: [{ wid: 9, pid: 72, x: 20, y: 20, w: 400, h: 300, title: 'Doc' }] };
    return {};
  } };
  const server = new EventEmitter();
  server.current = { os: 'windows' };
  server.sendToClient = () => true;
  const apps = new Apps({ server, helper, displays, stream, getSettings: () => settings });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    await apps._launch('com.example.One');
    await apps.adopt('com.example.Two');
    for (let i = 0; i < 30; i++) { t.mock.timers.tick(100); await new Promise((r) => setImmediate(r)); }
  } finally {
    apps._stopPolling();
    t.mock.timers.reset();
  }
  return {
    moves: calls.filter((c) => c.cmd === 'appMove').map((c) => c.args.bounds),
    places: calls.filter((c) => c.cmd === 'appPlace').map((c) => ({ x: c.args.x, y: c.args.y })),
  };
}

test('a PC app and ReZume place nothing on slot 0 while a phone shows it', async (t) => {
  const { displays, settings } = await withSlot0();
  try {
    const slot0 = displays.virtualBounds();
    assert.equal(displays.target().virtual, true, 'global Extend: the shared display is slot 0');
    displays.phoneView('phone', () => 5);
    const guarded = await launchAndAdopt(t, displays, settings);
    assert.deepEqual(guarded.moves, [], 'no appMove while the phone shows slot 0');
    assert.deepEqual(guarded.places, [], 'no ReZume appPlace while the phone shows slot 0');

    displays.phoneView('phone', null);
    const today = await launchAndAdopt(t, displays, settings);
    assert.equal(today.moves.length, 3, 'three moves after the launch, as before');
    for (const b of today.moves) assert.deepEqual(b, slot0, 'onto slot 0 when no phone shows it');
    assert.ok(today.places.length > 0, 'ReZume places its window');
    for (const p of today.places) assert.ok(p.x >= slot0.x && p.x < slot0.x + slot0.width, 'ReZume onto slot 0 as before');
  } finally { cleanup(displays); }
});

test('a PC app goes to the display that PC is shown, where its windows are cropped from', async (t) => {
  const { displays, settings } = await withSlot0();
  try {
    // Multi-device: this PC has its own choice, the main display, while the shared display is slot 0.
    const main = displays.list().find((d) => d.id === 1);
    const placed = await launchAndAdopt(t, displays, settings, { view: {}, captureTarget: () => main });
    assert.equal(placed.moves.length, 3);
    for (const b of placed.moves) assert.deepEqual(b, main.bounds, 'onto the display the PC captures');
    // A phone on slot 0 does not stop moves onto another display.
    displays.phoneView('phone', () => 5);
    const still = await launchAndAdopt(t, displays, settings, { view: {}, captureTarget: () => main });
    assert.equal(still.moves.length, 3);
  } finally { cleanup(displays); }
});

// ReZume decides where a window goes as it places it, not before its window lookup: a phone or tablet that opens
// slot 0 while the lookup is pending gets nothing placed on it.
test('a phone that opens slot 0 during ReZume\'s window lookup gets nothing placed on it', async () => {
  const { displays, settings } = await withSlot0();
  try {
    const slot0 = displays.virtualBounds();
    let release = null;
    const places = [];
    const helper = { request: (cmd, args) => {
      if (cmd === 'appWindows') return new Promise((resolve) => { release = resolve; });
      if (cmd === 'appPlace') places.push({ x: args.x, y: args.y });
      return Promise.resolve({});
    } };
    const server = Object.assign(new EventEmitter(), { current: { os: 'windows' }, sendToClient: () => true });
    const apps = new Apps({ server, helper, displays, stream: { view: {} }, getSettings: () => settings });
    const a = { pid: 72, rz: true, skip: new Set(), home: new Map() };
    const windows = { windows: [{ wid: 9, pid: 72, x: 20, y: 20, w: 400, h: 300 }] };

    const placing = apps._rzOnto(a); // slot 0 is free: the lookup starts
    assert.ok(release, 'the lookup is pending');
    displays.phoneView('phone', () => 5); // the phone opens slot 0 meanwhile
    release(windows);
    await placing;
    assert.deepEqual(places, [], 'nothing placed on slot 0 once the phone shows it');
    assert.equal(a.home.size, 0, 'nothing to bring back');

    displays.phoneView('phone', null);
    release = null;
    const today = apps._rzOnto(a);
    release(windows);
    await today;
    assert.deepEqual(places, [{ x: slot0.x + 40, y: slot0.y + 60 }], 'without a phone it goes onto slot 0 as before');
  } finally { cleanup(displays); }
});

// apps.js reads the main display's work area when it brings a window back (electron at that moment), and the
// others' (available: [{id, workArea}]) when it keeps a window off slot 0.
const workArea = { x: 0, y: 25, width: 1512, height: 957 };
function withElectron(fn, available = []) {
  const load = Module._load;
  Module._load = function (request) {
    if (request === 'electron') return { screen: { getPrimaryDisplay: () => ({ workArea }), getAllDisplays: () => available } };
    return load.apply(this, arguments);
  };
  try { return fn(); } finally { Module._load = load; }
}

// A window ReZume took from slot 0 (the PC is shown the main display) goes back to its place when its copy on the
// PC is closed or ReZume stops, except onto slot 0 while a phone shows it: then onto the main display.
test('bringing back an adopted window whose place was slot 0 puts nothing there while a phone shows it', async () => {
  const { displays, settings } = await withSlot0();
  try {
    const slot0 = displays.virtualBounds();
    const main = displays.list().find((d) => d.id === 1);
    const places = [];
    const onSlot0 = (wid) => ({ wid, pid: 72, x: slot0.x + 100 + wid, y: 80, w: 400, h: 300 });
    const helper = { request: async (cmd, args) => {
      if (cmd === 'appWindows') return { windows: [onSlot0(9), onSlot0(10)] };
      if (cmd === 'appPlace') places.push(args);
      return {};
    } };
    const server = Object.assign(new EventEmitter(), { current: { os: 'windows' }, sendToClient: () => true });
    const apps = new Apps({ server, helper, displays, stream: { view: {}, captureTarget: () => main }, getSettings: () => settings });
    const adopt = async () => {
      const a = { pid: 72, rz: true, skip: new Set(), home: new Map() };
      apps.launched.set('com.example.Two', a);
      await apps._rzOnto(a);
      apps.windows = [9, 10].map((wid) => ({ wid, id: 'com.example.Two' }));
      return a;
    };
    const mainPlace = { x: workArea.x + 60, y: workArea.y + 60 };

    await adopt();
    assert.deepEqual(places.map((p) => [p.wid, p.x]), [[9, main.bounds.x + 40], [10, main.bounds.x + 70]], 'onto the PC\'s display');
    displays.phoneView('phone', () => 5);
    places.length = 0;
    withElectron(() => apps._unfollow(9)); // its copy on the PC closed
    assert.deepEqual(places, [{ wid: 9, ...mainPlace }], 'closing the copy: the main display, not slot 0');
    withElectron(() => apps.unadopt()); // ReZume stopped (or the PC gone)
    assert.deepEqual(places, [{ wid: 9, ...mainPlace }, { wid: 10, ...mainPlace }], 'stopping ReZume: the main display too');

    displays.phoneView('phone', null);
    places.length = 0;
    await adopt();
    places.length = 0;
    withElectron(() => apps.unadopt());
    assert.deepEqual(places.map((p) => [p.wid, p.x, p.y]), [[9, slot0.x + 109, 80], [10, slot0.x + 110, 80]],
      'without a phone each goes back to its place on slot 0, as before');
  } finally { cleanup(displays); }
});

// A Mac whose main display is slot 0 (no monitor of its own is main: headless, or the monitor set aside), with a
// monitor left of it, or none.
async function withMainSlot0(monitor) {
  all = monitor ? [monitor] : [];
  const helper = new EventEmitter();
  helper.proc = {};
  helper.request = async (cmd, args = {}) => {
    if (cmd !== 'createDisplay') return {};
    all = [display(5, 0, args.width, args.height), ...all.filter((d) => d.id !== 5)]; // the main display
    screen.emit('display-added', {}, all[0]);
    return { displayId: 5, pixelWidth: args.width * 2, pixelHeight: args.height * 2 };
  };
  const settings = { sharing: { on: true }, virtual: { enabled: true, width: 1920, height: 1080 },
    apps: { onVirtual: false } };
  const displays = new Displays(helper, () => settings);
  await displays.applyVirtual();
  return { displays, settings };
}

// ReZume's automatic returns (its copy closed on the PC, ReZume stopped, the PC gone) with slot 0 as the main
// display: the main display's place is then on the phone's picture, so the window goes to another real display, or
// stays where it is.
test('a ReZume return puts nothing on slot 0 that is the main display while a phone shows it', async () => {
  const monitor = display(2, -960, 960, 540);
  const { displays, settings } = await withMainSlot0(monitor);
  try {
    const slot0 = displays.virtualBounds();
    assert.equal(slot0.x, 0, 'slot 0 is the main display');
    assert.equal(displays.list().find((d) => d.virtual).primary, true);
    const places = [];
    const helper = { request: async (cmd, args) => {
      if (cmd === 'appWindows') return { windows: [{ wid: 9, pid: 72, x: 100, y: 80, w: 300, h: 200 }] }; // on slot 0
      if (cmd === 'appPlace') places.push(args);
      return {};
    } };
    const server = Object.assign(new EventEmitter(), { current: { os: 'windows' }, sendToClient: () => true });
    const target = displays.list().find((d) => d.id === 2); // the PC is shown the monitor
    const apps = new Apps({ server, helper, displays, stream: { view: {}, captureTarget: () => target }, getSettings: () => settings });
    const onMonitor = { wid: 9, x: monitor.bounds.x + 60, y: monitor.bounds.y + 60 };
    for (const action of ['close copy', 'stop ReZume', 'PC gone']) {
      displays.phoneView('phone', null);
      server.current = { os: 'windows' };
      places.length = 0;
      const a = { pid: 72, rz: true, skip: new Set(), home: new Map() };
      apps.launched.set('com.example.Two', a);
      await apps._rzOnto(a);
      assert.deepEqual(places, [{ wid: 9, x: monitor.bounds.x + 40, y: 60 }], 'onto the PC\'s display');
      apps.windows = [{ wid: 9, id: 'com.example.Two' }];
      displays.phoneView('phone', () => 5); // a phone opens slot 0
      places.length = 0;
      withElectron(() => {
        if (action === 'close copy') server.emit(`t:${require('../../shared/protocol.js').T.APP_CLOSE}`, { wid: 9 });
        else if (action === 'stop ReZume') apps.unadopt();
        else { server.current = null; server.emit('closed'); }
      });
      assert.deepEqual(places, [onMonitor], `${action}: onto the monitor, not slot 0`);
      for (const p of places) assert.ok(p.x < slot0.x, `${action}: off slot 0`);
    }
  } finally { cleanup(displays); }
});

test('with slot 0 as the only display, a ReZume return while a phone shows it places nothing', async () => {
  const { displays, settings } = await withMainSlot0(null);
  try {
    const places = [];
    const helper = { request: async (cmd, args) => {
      if (cmd === 'appWindows') return { windows: [{ wid: 9, pid: 72, x: 100, y: 80, w: 300, h: 200 }] };
      if (cmd === 'appPlace') places.push(args);
      return {};
    } };
    const server = Object.assign(new EventEmitter(), { current: { os: 'windows' }, sendToClient: () => true });
    const apps = new Apps({ server, helper, displays, stream: { view: {} }, getSettings: () => settings });
    const a = { pid: 72, rz: true, skip: new Set(), home: new Map() };
    apps.launched.set('com.example.Two', a);
    await apps._rzOnto(a); // already on the display the PC is shown: not moved, no place to bring it back to
    assert.deepEqual(places, []);
    apps.windows = [{ wid: 9, id: 'com.example.Two' }];
    displays.phoneView('phone', () => 5);
    withElectron(() => apps._unfollow(9)); // its copy on the PC closed
    assert.deepEqual(places, [], 'nothing placed on the phone\'s picture');

    displays.phoneView('phone', null); // without a phone: the main display, as before
    a.skip.clear();
    withElectron(() => apps._unfollow(9));
    assert.deepEqual(places, [{ wid: 9, x: workArea.x + 60, y: workArea.y + 60 }]);
  } finally { cleanup(displays); }
});

// A ReZume window kept off slot 0 goes back wholly inside the spare display's available area (its work area): a
// 950 pt window on a 1000 pt monitor right next to slot 0 is not placed 60 pt in, which would put 10 pt on the
// phone's picture. One that fits on no real display stays where it is.
test('a ReZume return keeps the whole window inside the spare display\'s available area, off slot 0', async () => {
  const monitor = display(2, -1000, 1000, 800); // right next to slot 0, the main display at x 0
  const { displays, settings } = await withMainSlot0(monitor);
  try {
    const available = [{ id: 2, workArea: { x: -1000, y: 0, width: 1000, height: 740 } }]; // its Dock below
    const places = [];
    let size = { w: 950, h: 160 };
    const helper = { request: async (cmd, args) => {
      if (cmd === 'appWindows') return { windows: [{ wid: 9, pid: 72, x: 40, y: 80, ...size }] }; // on slot 0
      if (cmd === 'appPlace') places.push(args);
      return {};
    } };
    const server = Object.assign(new EventEmitter(), { current: { os: 'windows' }, sendToClient: () => true });
    const target = displays.list().find((d) => d.id === 2); // the PC is shown the monitor
    const apps = new Apps({ server, helper, displays, stream: { view: {}, captureTarget: () => target }, getSettings: () => settings });
    const slot0 = displays.virtualBounds();
    const returned = async (action) => {
      displays.phoneView('phone', null);
      server.current = { os: 'windows' };
      places.length = 0;
      const a = { pid: 72, rz: true, skip: new Set(), home: new Map() };
      apps.launched.set('com.example.Two', a);
      await apps._rzOnto(a);
      assert.deepEqual(places, [{ wid: 9, x: -960, y: 60 }], 'onto the PC\'s display');
      apps.windows = [{ wid: 9, id: 'com.example.Two' }];
      displays.phoneView('phone', () => 5); // a phone opens slot 0
      places.length = 0;
      withElectron(() => {
        if (action === 'close copy') server.emit(`t:${require('../../shared/protocol.js').T.APP_CLOSE}`, { wid: 9 });
        else if (action === 'stop ReZume') apps.unadopt();
        else { server.current = null; server.emit('closed'); }
      }, available);
      return places.slice();
    };
    for (const action of ['close copy', 'stop ReZume', 'PC gone']) {
      const [p, ...more] = await returned(action);
      assert.deepEqual(more, []);
      assert.deepEqual(p, { wid: 9, x: -950, y: 60 }, `${action}: inside the monitor`);
      assert.ok(p.x + size.w <= slot0.x, `${action}: no part on slot 0`);
    }
    size = { w: 300, h: 700 }; // taller than the work area leaves 60 pt in: kept above the Dock
    assert.deepEqual(await returned('close copy'), [{ wid: 9, x: -940, y: 40 }]);
    size = { w: 1100, h: 160 }; // wider than the monitor: it fits nowhere off slot 0, so it stays where it is
    assert.deepEqual(await returned('stop ReZume'), []);
  } finally { cleanup(displays); }
});

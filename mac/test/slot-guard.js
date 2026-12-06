// TwinDesk — GPL-3.0, see LICENSE.
// Run with: node --test mac/test/slot-guard.js
// While a phone or tablet shows slot 0 (Extend's TwinDesk display), other users do not take it:
// Apps › Open on a virtual display opens on the shared screen, and Move windows parks past the screens'
// edge. Nothing already there is moved off it.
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

test('Move windows parks past the edge while a phone shows slot 0', async () => {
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
    displays.phoneView('phone', () => 5);
    assert.equal(await movewin.moveOut(as, 7, 70), true);
    assert.deepEqual(placed.at(-1), { wid: 7, x: 9040, y: 140 }, 'past the edge, not on the phone\'s picture');
    displays.phoneView('phone', null);
    as.moved.clear();
    assert.equal(await movewin.moveOut(as, 7, 70), true);
    const vb = displays.virtualBounds();
    assert.deepEqual(placed.at(-1), { wid: 7, x: vb.x + 40, y: vb.y + 60 }, 'on slot 0 when no phone shows it');
  } finally { cleanup(displays); }
});

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/kvm-map.js Identify (#182): where the numbers can be shown another way (the Linux helper on
// Wayland), each monitor's rectangle and number go there and no window of ours is made; else our windows.
'use strict';
const assert = require('assert');
const { mock } = require('node:test');
const { EventEmitter } = require('events');
const { KvmMap } = require('../kvm-map.js');

const displays = [{ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }, { id: 2, bounds: { x: 1920, y: 0, width: 2560, height: 1440 } }];
const screen = Object.assign(new EventEmitter(), { getAllDisplays: () => displays, getPrimaryDisplay: () => displays[0], getCursorScreenPoint: () => ({ x: 0, y: 0 }) });
let windows = 0, closed = 0;
function BrowserWindow() { windows++; return { setIgnoreMouseEvents() {}, setAlwaysOnTop() {}, loadURL() {}, once() {}, isDestroyed: () => false, close() { closed++; } }; }
const make = (identifyHere) => new KvmMap({ electron: { screen, BrowserWindow }, send() {}, side: () => null, getAlong: () => null, setAlong() {}, identifyHere });

let list = null;
const m = make((l) => { list = l; return true; });
m.identify(false);
const labels = list.split(';').map((x) => x.split(',').map(Number));
assert.strictEqual(labels.length, 2, list);
assert.deepStrictEqual(labels.map((l) => l[4]).sort(), [1, 2], 'each its own number');
labels.forEach((l, i) => {
  const [x, y, w, h] = l;
  const d = displays[i].bounds;
  assert.ok(x >= d.x && y >= d.y && x + w <= d.x + d.width && y + h <= d.y + d.height, `label ${i + 1} on its monitor`);
});
const [a, b] = labels;
assert.ok(a[0] + a[2] <= b[0] || b[0] + b[2] <= a[0] || a[1] + a[3] <= b[1] || b[1] + b[3] <= a[1], 'labels apart');
assert.strictEqual(windows, 0, 'no window of ours');
mock.timers.enable({ apis: ['setTimeout'] });
make((l) => false).identify(false); // couldn't: our windows, as before
assert.strictEqual(windows, 2);
make(null).identify(false);
assert.strictEqual(windows, 4);
mock.timers.tick(1800);
assert.strictEqual(closed, 4, 'all identification windows close');
mock.timers.reset();
console.log('kvm-map-identify: ok');

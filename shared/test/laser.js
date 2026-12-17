// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/laser.js: the presentation remote's laser opens one overlay window while it is on,
// keeps that same window when it is turned on again, and closes it when it is turned off.
// Run with: node shared/test/laser.js
'use strict';

const assert = require('assert');
const Module = require('module');

const wins = [];
class FakeWin {
  constructor() { this.dead = false; this.webContents = { executeJavaScript: () => Promise.resolve() }; wins.push(this); }
  setIgnoreMouseEvents() {} setAlwaysOnTop() {} setVisibleOnAllWorkspaces() {} loadURL() {}
  once() {} on() {} showInactive() {} setBounds() {}
  isDestroyed() { return this.dead; }
  destroy() { this.dead = true; }
}
const screen = {
  getCursorScreenPoint: () => ({ x: 100, y: 100 }),
  getDisplayNearestPoint: () => ({ id: 1, bounds: { x: 0, y: 0, width: 800, height: 600 } }),
};
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { BrowserWindow: FakeWin, screen };
  return load.call(this, id, ...args);
};
const { Laser } = require('../laser.js');

const laser = new Laser();
laser.set(true);
assert.strictEqual(wins.length, 1, 'on opens one window');
assert.strictEqual(laser.win, wins[0]);

laser.set(true);
assert.strictEqual(wins.length, 1, 'a second on while it is up opens no other window');

laser.set(false);
assert.ok(wins[0].dead, 'off closes the window');
assert.strictEqual(laser.win, null);
assert.strictEqual(laser.timer, null);

laser.set(true);
assert.strictEqual(wins.length, 2, 'on after off opens a fresh window');
laser.set(false);
assert.ok(wins[1].dead);

Module._load = load;
console.log('laser: ok');

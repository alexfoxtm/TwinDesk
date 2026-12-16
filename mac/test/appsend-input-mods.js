// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A viewer's key-down aimed at an app window (`mac/appsend.js`, a `wid`) carries no `mods`: the
// injection at that window has the key code alone, as upstream's Mac does too. If that path ever
// starts forwarding modifier bits, a stuck modifier would be settled there as well, and the Viewer
// key modifiers row in docs/tests.md would be wrong. Offline: electron is stubbed and a stub
// helper records the injections.
// Run with: node mac/test/appsend-input-mods.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');

const electron = {
  BrowserWindow: class extends EventEmitter {},
  ipcMain: new EventEmitter(),
  screen: {
    getAllDisplays: () => [],
    getPrimaryDisplay: () => ({ bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea: { x: 0, y: 0, width: 1512, height: 982 }, scaleFactor: 2 }),
  },
  desktopCapturer: { getSources: async () => [] },
};
const originalLoad = Module._load;
Module._load = function (request) {
  if (request === 'electron') return electron;
  return originalLoad.apply(this, arguments);
};
const { AppSend } = require('../appsend.js');
Module._load = originalLoad;

const BOUNDS = { x: 0, y: 0, width: 1512, height: 982 };

function fixture(swapKeys = false) {
  const server = new EventEmitter();
  server.keySwap = () => swapKeys;
  const sends = [];
  const helper = new EventEmitter();
  helper.send = (name, args) => sends.push([name, args]);
  helper.request = async () => ({});
  const app = new AppSend({ server, helper, displays: null, getSettings: () => ({}) });
  app.streams.set(7, 1); // a live app-window stream for wid 7
  app.bounds.set(7, BOUNDS);
  const send = (msg) => server.emit(`t:${msg.t}`, msg);
  const events = () => sends.map(([name, args]) => {
    assert.strictEqual(name, 'input');
    assert.deepStrictEqual(args.bounds, BOUNDS);
    return args.ev;
  });
  return { send, events };
}

// A key-down in an app window forwards the code (swapped when this Mac is paired with a non-Mac)
// and no modifier bits, even when the viewer says every standard modifier is held.
for (const [swap, code, here] of [[false, 'MetaLeft', 'MetaLeft'], [true, 'MetaLeft', 'ControlLeft']]) {
  const f = fixture(swap);
  f.send({ t: 'in.kd', wid: 7, code, mods: 1 | 2 | 4 | 8 });
  assert.deepStrictEqual(f.events(), [{ t: 'in.kd', code: here }], `swap ${swap}`);
}

// A key-up is the same: the code, no mods.
{
  const f = fixture(true);
  f.send({ t: 'in.ku', wid: 7, code: 'MetaLeft', mods: 8 });
  assert.deepStrictEqual(f.events(), [{ t: 'in.ku', code: 'ControlLeft' }]);
}

console.log('appsend input mods: ok');

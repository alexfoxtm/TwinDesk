// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A viewer's key-down aimed at an app window (`mac/appsend.js`, a `wid`) carries no `mods`: the
// injection at that window has the key code alone, as upstream's Mac does too. If that path ever
// starts forwarding modifier bits, a stuck modifier would be settled there as well, and the Viewer
// key modifiers row in docs/tests.md would be wrong. Offline: electron is stubbed and a stub
// helper records the injections. The window is raised for every click, and for a key when it was not
// raised lately: another app can come in front here at any time, and the input would go to it. Neither
// while a menu of that window is open: raising the window would close it. A floating panel is listed as a
// pop-up too, by its layer it is no menu, and the window is raised as ever.
// Run with: node mac/test/appsend-input-mods.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const Module = require('module');

const electron = {
  BrowserWindow: class extends EventEmitter {},
  ipcMain: new EventEmitter(),
  screen: {
    getAllDisplays: () => [],
    getDisplayMatching: () => ({ workArea: { width: 1512, height: 982 }, scaleFactor: 1 }),
    getPrimaryDisplay: () => ({ bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea: { x: 0, y: 0, width: 1512, height: 982 }, scaleFactor: 2 }),
  },
  desktopCapturer: { getSources: async () => [] },
};
const originalLoad = Module._load;
Module._load = function (request) {
  if (request === 'electron') return electron;
  return originalLoad.apply(this, arguments);
};
electron.ipcMain.setMaxListeners(0); // one stub for every AppSend the test makes
const { AppSend } = require('../appsend.js');
Module._load = originalLoad;

const BOUNDS = { x: 0, y: 0, width: 1512, height: 982 };

function fixture(swapKeys = false) {
  const server = new EventEmitter();
  server.keySwap = () => swapKeys;
  const sends = [];
  const helper = new EventEmitter();
  helper.send = (name, args) => sends.push([name, args]);
  const raised = [];
  helper.request = async (name, args) => { if (name === 'appFocus') raised.push(args.wid); return {}; };
  const app = new AppSend({ server, helper, displays: null, getSettings: () => ({}) });
  app.streams.set(7, 1); // a live app-window stream for wid 7
  app.bounds.set(7, BOUNDS);
  const send = (msg) => server.emit(`t:${msg.t}`, msg);
  const events = () => sends.map(([name, args]) => {
    assert.strictEqual(name, 'input');
    assert.deepStrictEqual(args.bounds, BOUNDS);
    return args.ev;
  });
  return { send, events, raised, app, server };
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

// Raising the window (appFocus).
{
  const realNow = Date.now;
  let now = 1e6;
  Date.now = () => now;
  try {
    const click = { t: 'in.md', wid: 7, x: 0.5, y: 0.5, b: 0 };
    const key = { t: 'in.kd', wid: 7, code: 'KeyA' };
    let f = fixture();
    f.send(click);
    f.send({ ...click, t: 'in.mu' });
    f.send({ ...click, t: 'in.mm' });
    f.send(click);
    assert.deepStrictEqual(f.raised, [7, 7], 'each click raises it, a release or a move does not');
    f.send(key);
    now += 400;
    f.send(key);
    assert.deepStrictEqual(f.raised, [7, 7], 'typing on right after does not');
    now += 200;
    f.send(key);
    assert.deepStrictEqual(f.raised, [7, 7, 7], 'a key a while after the last raise does');
    f.send(key);
    assert.strictEqual(f.raised.length, 3, 'and once, not for every key');

    // The session ended, or the window's stream: the next key raises it whenever it comes.
    f.server.emit('closed');
    f.app.streams.set(7, 2);
    f.send(key);
    assert.strictEqual(f.raised.length, 4, 'after the session closed');
    f.app.live.add(2);
    f.app._stop(2);
    f.send(key);
    assert.strictEqual(f.raised.length, 5, 'after its stream stopped');

    // Another window's click has its own time.
    f.app.streams.set(8, 3);
    f.app.bounds.set(8, BOUNDS);
    f.send({ ...click, wid: 8 });
    f.send(key);
    assert.deepStrictEqual(f.raised.slice(5), [8, 7]);

    // A pop-up is never raised, and its owner is not raised either while it is open, by a key or a click.
    f = fixture();
    f.app.windows = [{ wid: 7 }, { wid: 9, popup: true, layer: 101, owner: 7 }];
    f.app.streams.set(9, 4);
    f.app.bounds.set(9, BOUNDS);
    f.send({ ...click, wid: 9 });
    assert.deepStrictEqual(f.raised, [], 'a pop-up');
    f.send(click);
    now += 5000;
    f.send({ ...key, code: 'ArrowDown' });
    assert.deepStrictEqual(f.raised, [], 'the owner of an open menu');
    f.app.windows = [{ wid: 7 }, { wid: 8 }, { wid: 9, popup: true, layer: 101, owner: 8 }];
    f.send(click);
    f.send(click);
    assert.deepStrictEqual(f.raised, [7, 7], 'another window\'s menu does not matter: every click');

    // A menu and its submenu, each its own stream: the submenu closes, the menu stays open.
    f = fixture();
    f.app.live.add(1);
    f.send(click);
    for (const [wid, session] of [[8, 4], [9, 5]]) {
      f.app.streams.set(wid, session);
      f.app.live.add(session);
      f.app.bounds.set(wid, BOUNDS);
    }
    const close = (wid) => {
      const session = f.app.streams.get(wid);
      f.app.streams.delete(wid);
      f.app.windows = f.app.windows.filter((w) => w.wid !== wid);
      f.app._stop(session);
    };
    f.app.windows = [{ wid: 7 }, { wid: 8, popup: true, layer: 101, owner: 7 }, { wid: 9, popup: true, layer: 101, owner: 7 }];
    close(9);
    f.send(key);
    now += 5000;
    f.send(key);
    assert.deepStrictEqual(f.raised, [7], 'a key while the menu is still open');
    f.app.front = null; // nothing raised lately: the open menu still says the app is in front
    f.send(key);
    assert.deepStrictEqual(f.raised, [7], 'nor when no window counts as raised');
    close(8);
    f.send(key);
    assert.deepStrictEqual(f.raised, [7, 7], 'the menu closed: a key a while later raises it again');

    // A pop-up's stream that stops says nothing about the window raised.
    f.app.streams.set(9, 6);
    f.app.live.add(6);
    close(9);
    f.send(key);
    assert.deepStrictEqual(f.raised, [7, 7], 'a tooltip closed right after the raise');

    // As the helper lists them: a floating panel (layer 3) beside the window is no menu, a menu (101) is.
    const listed = (layer) => {
      const x = fixture();
      const sent = [];
      x.server.current = { deviceId: 'pc-1' };
      x.server.sendToClient = (m) => sent.push(m);
      x.app.launched.set('a', { id: 'a', pids: new Set([5]), since: now, had: false, lastSeen: 0 });
      x.app._match([
        { wid: 7, pid: 5, title: '', x: 0, y: 0, w: 800, h: 600 },
        { wid: 9, pid: 5, title: '', x: 1200, y: 700, w: 300, h: 200, popup: true, ...(layer ? { layer } : {}) },
      ]);
      const { popup, owner, ...rest } = sent.at(-1).windows[1];
      assert.deepStrictEqual([popup, owner], [true, 7], `layer ${layer}: listed as a pop-up as before`);
      assert(!('layer' in rest), 'its layer is not sent');
      x.app.bounds.set(7, BOUNDS);
      x.app.streams.set(7, 1);
      x.server.current = null; // the messages below name no session
      x.send(click);
      x.send(click);
      now += 5000;
      x.send(key);
      assert.strictEqual(x.events().length, 3, 'each reaches the window');
      return x.raised;
    };
    for (const layer of [3, 8, 24, 25]) assert.deepStrictEqual(listed(layer), [7, 7, 7], `layer ${layer}: every click, and the key`);
    assert.deepStrictEqual(listed(101), [], 'an open menu');
    assert.deepStrictEqual(listed(undefined), [], 'no layer told: taken for a menu');
  } finally {
    Date.now = realNow;
  }
}

// The helper tells the layer of each pop-up (source check: the helper is not run here).
{
  const swift = fs.readFileSync(path.join(__dirname, '../../mac-helper/Sources/macshare-helper/Apps.swift'), 'utf8');
  assert.match(swift, /if layer > 0 \{[^}]*out\["popup"\] = true[^}]*out\["layer"\] = layer[^}]*\}/);
}

console.log('appsend input mods: ok');

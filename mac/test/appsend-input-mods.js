// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A viewer's key-down aimed at an app window (`mac/appsend.js`, a `wid`) carries no `mods`: the
// injection at that window has the key code alone, as upstream's Mac does too. If that path ever
// starts forwarding modifier bits, a stuck modifier would be settled there as well, and the Viewer
// key modifiers row in docs/tests.md would be wrong. Offline: electron is stubbed and a stub
// helper records the injections. The window is raised for every click, and for a key when it was not
// raised lately: another app can come in front here at any time, and the input would go to it. Neither
// while a pop-up of that window is open: raising the window would close its menu.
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
    f.app.windows = [{ wid: 7 }, { wid: 9, popup: true, owner: 7 }];
    f.app.streams.set(9, 4);
    f.app.bounds.set(9, BOUNDS);
    f.send({ ...click, wid: 9 });
    assert.deepStrictEqual(f.raised, [], 'a pop-up');
    f.send(click);
    now += 5000;
    f.send({ ...key, code: 'ArrowDown' });
    assert.deepStrictEqual(f.raised, [], 'the owner of an open menu');
    f.app.windows = [{ wid: 7 }, { wid: 8 }, { wid: 9, popup: true, owner: 8 }];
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
    f.app.windows = [{ wid: 7 }, { wid: 8, popup: true, owner: 7 }, { wid: 9, popup: true, owner: 7 }];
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
  } finally {
    Date.now = realNow;
  }
}

console.log('appsend input mods: ok');

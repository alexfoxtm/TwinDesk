// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/notifpop.js: the three-window cap never closes a Reply being typed to make room for a
// new pop-up, and never closes a draft at all: with every slot a draft, the new pop-up gives way.
'use strict';

const assert = require('assert');
const Module = require('module');

const handlers = {};
const windows = [];
class BrowserWindow {
  constructor() { this.webContents = { send() {}, focus() {} }; this.closed = false; windows.push(this); }
  setAlwaysOnTop() {} setVisibleOnAllWorkspaces() {} loadFile() {} on() {}
  close() { this.closed = true; } setBounds() {}
  showInactive() {} setFocusable() {} focus() {}
  isDestroyed() { return false; }
}
const electron = {
  ipcMain: { handle: (n, f) => { handlers[n] = f; }, on: (n, f) => { handlers[n] = f; } },
  BrowserWindow, nativeTheme: {}, screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1000, height: 800 } }) },
};
const load = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? electron : load.call(this, request, ...rest); };
const { NotifPop } = require('../notifpop.js');
const { present } = require('../notifacts.js');

const from = (w) => ({ sender: w.webContents });
const item = (id) => ({ id, app: 'com.fixture', title: id, reply: true });

// A fresh manager and a fresh window list; show() wires this manager's IPC handlers.
function fresh() {
  windows.length = 0;
  return new NotifPop({ reply: () => true });
}
const ids = (pop) => pop.wins.map((w) => w.id);

// A draft that is the oldest window is not the one closed: the oldest non-draft makes room.
{
  const pop = fresh();
  for (const id of ['A', 'B', 'C']) pop.show(item(id));
  const [wA, wB] = windows; // windows open in show order; wins is newest first
  handlers['notifpop:typing'](from(wA));
  pop.show(item('D'));
  assert.strictEqual(pop.wins.length, 3, 'the cap still holds');
  assert.ok(ids(pop).includes('A'), 'the Reply draft stays');
  assert.ok(ids(pop).includes('D'), 'the new pop-up shows');
  assert.ok(!ids(pop).includes('B'), 'the oldest non-draft made room');
  assert.strictEqual(wA.closed, false, 'the draft window is not closed');
  assert.strictEqual(wB.closed, true, 'the non-draft window is closed');
  pop.closeAll();
}

// The draft's position does not matter: a newest draft is protected too, and the oldest
// non-draft is still the one that goes.
{
  const pop = fresh();
  for (const id of ['A', 'B', 'C']) pop.show(item(id));
  const [, , wC] = windows;
  handlers['notifpop:typing'](from(wC));
  pop.show(item('D'));
  assert.deepStrictEqual(ids(pop), ['D', 'C', 'B'], 'oldest non-draft leaves, newest draft and order stay');
  assert.strictEqual(windows[0].closed, true, 'A, the oldest, was not a draft and closed');
  pop.closeAll();
}

// Every window a draft: the new pop-up is dropped, no draft is discarded, and the cap holds.
{
  const pop = fresh();
  for (const id of ['A', 'B', 'C']) pop.show(item(id));
  for (const win of windows) handlers['notifpop:typing'](from(win));
  pop.show(item('D'));
  assert.strictEqual(pop.wins.length, 3, 'the cap still holds');
  assert.deepStrictEqual(ids(pop).sort(), ['A', 'B', 'C'], 'no draft is discarded');
  assert.strictEqual(windows.length, 3, 'the new pop-up is dropped before it opens');
  pop.closeAll();
}

// Without drafts the plain cap is unchanged: the oldest goes, the newest is first.
{
  const pop = fresh();
  for (const id of ['A', 'B', 'C']) pop.show(item(id));
  pop.show(item('D'));
  assert.deepStrictEqual(ids(pop), ['D', 'C', 'B']);
  assert.strictEqual(windows[0].closed, true);
  pop.closeAll();
}

// Under the cap nothing closes, draft or not.
{
  const pop = fresh();
  pop.show(item('A'));
  handlers['notifpop:typing'](from(windows[0]));
  pop.show(item('B'));
  assert.deepStrictEqual(ids(pop), ['B', 'A']);
  assert.strictEqual(windows[0].closed, false);
  pop.closeAll();
}

// A reused ID from another phone while every slot is a draft is dropped without pinning the
// draft: a later update from the original phone still reaches it, and no duplicate opens.
{
  const pop = fresh();
  for (const id of ['A', 'B', 'C']) pop.show(item(id));
  for (const win of windows) handlers['notifpop:typing'](from(win));
  pop.show({ ...item('A'), from: 'phone-b', replySession: 'offer-b' }); // dropped: no slot can open
  handlers['notifpop:reply'](from(windows[1]), 'Synthetic answer'); // B leaves, so a slot frees
  pop.show({ ...item('A'), body: 'updated' });
  assert.strictEqual(pop.wins.filter((w) => w.id === 'A').length, 1, 'no duplicate A');
  assert.strictEqual(pop.wins.find((w) => w.id === 'A').item.body, 'updated', 'the original draft got the update');
  pop.closeAll();
}

// A dropped pop-up reports that nothing was shown, so a caller's shown count and an offer's
// presented mark do not move for it.
{
  const pop = fresh();
  for (const id of ['A', 'B', 'C']) pop.show(item(id));
  for (const win of windows) handlers['notifpop:typing'](from(win));
  assert.strictEqual(pop.show(item('D')), null, 'a dropped pop-up returns nothing');
  const n = { cfg: { style: 'twindesk' }, pop };
  assert.strictEqual(present(n, { ...item('D'), app: 'com.fixture' }, {}), 'none', 'a dropped pop-up is not a shown one');
  pop.closeAll();
}

Module._load = load;
console.log('notifpop cap ok');

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with node --test mac/test/clipboard-history.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { HistoryKeeper } = require('../../shared/histkeeper.js');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const { trimHistory, rememberHistory, historyItemView, pinHistoryItem, removeHistoryItem, restoreHistory, clearUnpinned } = require('../clipboard-history.js');

const writes = [];
const clipboard = { readText: async () => '', writeText(text) { writes.push(text); } };
const electron = { clipboard };
const electronLoad = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return electron;
  return electronLoad.call(this, id, ...args);
};
const { Clipboard } = require('../clipboard.js');
const { Clip } = require('../mesh/clipboard.js');
test.after(() => { Module._load = electronLoad; });

const clip = (text, at, dir = 'out') => ({ text, at, dir, size: Buffer.byteLength(text) });
const idOf = (item) => historyItemView(item).historyId;
const texts = (history) => history.map((item) => item.text);

test('Recent keeps pins outside its normal cap and reuses a pin when the text is copied again', () => {
  const original = clip('keep me', 1);
  const id = idOf(original);
  const history = [clip('newest', 4), clip('second', 3), clip('third', 2), original];
  const pinned = pinHistoryItem(history, { id, pinned: true });
  const trimmed = trimHistory(pinned, 2);
  assert.deepEqual(texts(trimmed), ['newest', 'second', 'keep me']);
  assert.deepEqual(trimHistory(pinned, 0), [trimmed[2]]);
  assert.equal(original.pinned, undefined);

  const recopy = rememberHistory(trimmed, 2, clip('keep me', 5, 'in'));
  assert.deepEqual(texts(recopy), ['newest', 'second', 'keep me'], 'a pinned item keeps its place');
  assert.equal(recopy[2].pinned, true);
  assert.equal(idOf(recopy[2]), id);
  assert.equal(recopy[2].at, 5);
  assert.equal(recopy[2].dir, 'in');
  assert.deepEqual(restoreHistory(trimmed, [...trimmed, clip('keep me', 0)], 2), trimmed);

  const unpinned = pinHistoryItem(trimmed, { id, pinned: false });
  assert.equal(unpinned[2].pinned, false);
  assert.deepEqual(texts(trimHistory(unpinned, 2)), ['newest', 'second']);
});

test('Pause Recent lists nothing; Move to the top off keeps the same copy in place', () => {
  const history = [clip('b', 2), clip('a', 1)];
  assert.deepEqual(rememberHistory(history, 5, clip('c', 3), { historyPaused: true }), history);
  // On (the default): the same copy again moves up with its new time.
  const moved = rememberHistory(history, 5, clip('a', 4));
  assert.deepEqual(texts(moved), ['a', 'b']);
  assert.equal(moved[0].at, 4);
  // Off: it stays where it was and isn't listed twice.
  const stayed = rememberHistory(history, 5, clip('a', 4), { historyToTop: false });
  assert.deepEqual(texts(stayed), ['b', 'a']);
  assert.equal(stayed[1].at, 1);
  // The other direction is another item.
  assert.deepEqual(texts(rememberHistory(history, 5, clip('a', 4, 'in'), { historyToTop: false })), ['a', 'b', 'a']);
});

function boards() {
  const direct = new Clipboard(new EventEmitter(), new EventEmitter(), () => ({ clipboard: { historySize: 2 } }));
  const mesh = new Clip({
    bus: { on() {}, onPeer() {}, connectedIds: () => [], selectedId: () => null, send() { return false; } },
    mesh: { selfId: 'mac', peers: () => [], get() { return null; } },
    getSettings: () => ({ clipboard: { historySize: 2, enabled: false } }),
    clipboard,
  });
  mesh.away.destroy();
  return [direct, mesh];
}

test('Direct reuses Recent previews until edits, including pin changes and picture eviction', () => {
  const board = new Clipboard(new EventEmitter(), new EventEmitter(), () => ({ clipboard: { historySize: 20 } }));
  board._remember('in', 'fixture', 1);
  const first = board.view.history;
  board.peerAccepts = false;
  assert.equal(board.view.peerAccepts, false);
  assert.equal(board.view.history, first);
  const id = first[0].historyId;
  board.pinHistory({ id, pinned: true });
  assert.equal(board.view.history[0].pinned, true);
  assert.equal(first[0].pinned, false);
  for (let i = 0; i < 5; i++) board._remember('in', { image: true, png: Buffer.from([i]) }, i + 2);
  const pictures = board.view.history;
  assert.equal(pictures[4].image.copy, true);
  board._remember('in', { image: true, png: Buffer.from([5]) }, 7);
  assert.equal(board.view.history[5].image.copy, false);
  assert.equal(pictures[4].image.copy, true);
  board.clearHistory();
  assert.deepEqual(board.view.history.map((h) => h.historyId), [id]);
  board.removeHistory({ id });
  assert.deepEqual(board.view.history, []);
});

test('Direct and Mesh copy whole live and restored clips, never a saved prefix', (t) => {
  const exact = 'é'.repeat(20000);
  const longer = exact + 'Z';
  const wrap = { encrypt: (b) => b, decrypt: (b) => b };
  const fresh = boards();
  for (const [i, live] of boards().entries()) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-restore-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const keeper = new HistoryKeeper({ dir, clip: live, wrap });
    live.history = [clip(exact, Date.now() - 1)];
    keeper.act({ do: 'set', save: true });
    live._remember('in', longer);
    assert.equal(live.view.history[0].text.length, 300);
    live.copyHistory(0);
    assert.equal(writes.pop(), longer);

    const restored = fresh[i];
    new HistoryKeeper({ dir, clip: restored, wrap }).act({ do: 'unlock', what: 'clip' });
    assert.equal(restored.history[0].text, exact);
    assert.equal(restored.history[0].size, Buffer.byteLength(longer));
    restored.copyHistory(0); // Local index callers also reject a saved prefix.
    assert.equal(writes.length, 0, restored.constructor.name);
    assert.equal(restored.view.history[0].truncated, true);

    restored.copyHistory(1);
    assert.equal(writes.pop(), exact);
    for (const size of [undefined, null, '40000', 39999]) {
      restored.history[0].size = size;
      assert.equal(restored.view.history[0].truncated, true);
      restored.copyHistory(0);
      assert.equal(writes.length, 0);
    }
    restored.restoreHistory([{ text: 'legacy', dir: 'in', at: Date.now() }]);
    restored.copyHistory(0);
    assert.equal(writes.pop(), 'legacy');
  }
});

test('Direct and Mesh dispatch Copy for the selected row even when history moves before delivery', () => {
  for (const board of boards()) {
    const root = board instanceof Clip ? '../mesh' : '..';
    const ipcMain = new EventEmitter();
    ipcMain.handle = () => {};
    const senderFrame = { url: pathToFileURL(path.resolve(__dirname, root, 'control.html')).href };
    const sender = { mainFrame: senderFrame };
    const event = { sender, senderFrame };
    let api, deliver;
    Object.assign(electron, {
      ipcMain,
      contextBridge: { exposeInMainWorld(_, methods) { api = methods; } },
      ipcRenderer: { send(name, request) { deliver = () => ipcMain.emit(name, event, request); } },
    });
    require(root + '/preload-control.js');
    require(root + '/ipc.js').setupIpc({
      clipboard: board, server: new EventEmitter(), state: { connect: {} }, getControlWindow: () => ({ webContents: sender }),
    });

    const prefix = 'x'.repeat(300);
    board._remember('in', prefix + 'selected');
    const id = board.view.history[0].historyId;
    api.copyHistory({ id });
    board._remember('in', prefix + 'new');
    deliver();
    assert.deepEqual(writes.splice(0), [prefix + 'selected']);

    event.senderFrame = { ...senderFrame };
    deliver();
    event.senderFrame = senderFrame;
    event.sender = { mainFrame: senderFrame };
    deliver();
    event.sender = sender;
    board.history[1].text = 'x'.repeat(20000); // Same ID, no longer complete.
    deliver();
    board.history[1].text = null;
    deliver();
    board._remember('in', 'replacement');
    deliver();
    for (const bad of [0, '0', null, {}, { index: 0 }, { id: String(board.view.history[0].historyId) }, { id, index: 0 }]) {
      api.copyHistory(bad);
      deliver();
    }
    assert.deepEqual(writes, []);

    const picture = { image: true, png: Buffer.from([1]), dir: 'in', at: 5 };
    board.history = [picture];
    const copies = [];
    board.images.copy = async (item, dir) => copies.push([item, dir]);
    api.copyHistory({ id: board.view.history[0].historyId });
    board.history.unshift({ image: true, png: Buffer.from([2]), dir: 'in', at: 5 });
    deliver();
    picture.png = null;
    deliver();
    assert.deepEqual(copies, [[picture, 'in']]);
    assert.deepEqual(writes, []);
  }
});

test('Direct and Mesh open only the selected row by history ID', () => {
  const opened = [];
  for (const board of boards()) {
    const root = board instanceof Clip ? '../mesh' : '..';
    const ipcMain = new EventEmitter();
    ipcMain.handle = () => {};
    const senderFrame = { url: pathToFileURL(path.resolve(__dirname, root, 'control.html')).href };
    const sender = { mainFrame: senderFrame };
    const event = { sender, senderFrame };
    let api, deliver;
    Object.assign(electron, {
      ipcMain,
      shell: { openExternal(url) { opened.push(url); } },
      contextBridge: { exposeInMainWorld(_, methods) { api = methods; } },
      ipcRenderer: { send(name, request) { deliver = () => ipcMain.emit(name, event, request); } },
    });
    // The Copy test loaded both preloads and both IPC modules already.
    for (const file of ['/preload-control.js', '/ipc.js']) delete require.cache[require.resolve(root + file)];
    require(root + '/preload-control.js');
    require(root + '/ipc.js').setupIpc({
      clipboard: board, server: new EventEmitter(), state: { connect: {} }, getControlWindow: () => ({ webContents: sender }),
    });

    assert.equal(typeof api.openClip, 'function', board.constructor.name);
    board._remember('in', 'https://selected.invalid/');
    const id = board.view.history[0].historyId;
    api.openClip({ id });
    board._remember('in', 'https://arrival.invalid/');
    deliver();
    assert.deepEqual(opened.splice(0), ['https://selected.invalid/'], board.constructor.name);

    event.senderFrame = { ...senderFrame };
    deliver();
    event.senderFrame = senderFrame;
    event.sender = { mainFrame: senderFrame };
    deliver();
    event.sender = sender;
    board.history[1].text = 'x'.repeat(20000); // Same ID, no longer complete.
    deliver();
    board.history[1].text = null;
    deliver();
    board._remember('in', 'replacement');
    deliver();
    for (const bad of [0, '0', null, {}, { index: 0 }, { id: String(board.view.history[0].historyId) }, { id, index: 0 }]) {
      api.openClip(bad);
      deliver();
    }
    assert.deepEqual(opened, [], board.constructor.name);

    board.history = [{ text: 'https://again.invalid/', dir: 'in', at: 1 }];
    api.openClip({ id: board.view.history[0].historyId, url: 'https://evil.invalid/', text: 'https://evil.invalid/' });
    deliver();
    assert.deepEqual(opened.splice(0), ['https://again.invalid/'], board.constructor.name); // The page's address is ignored.

    board.history = [{ image: true, png: Buffer.from([1]), dir: 'in', at: 5 }];
    api.openClip({ id: board.view.history[0].historyId });
    deliver();

    const item = { text: 'https://one.invalid/', dir: 'in', at: 2 };
    board.history = [item];
    const duplicate = board.view.history[0].historyId;
    board.history = [item, { ...item }];
    api.openClip({ id: duplicate });
    deliver();
    assert.deepEqual(opened, [], board.constructor.name);

    const fullPreview = 'https://selected.invalid/'.padEnd(300, 'a');
    for (const [text, expected] of [
      [fullPreview, fullPreview],
      ['person@example.invalid', 'mailto:person@example.invalid'],
      ['+1 (202) 555-0145', 'tel:+12025550145'],
      [fullPreview + 'b', null],
      [fullPreview.padEnd(2048, 'c'), null],
    ]) {
      board.history = [clip(text, 3, 'in')];
      const shown = board.view.history[0];
      assert.equal(shown.clipped, expected === null);
      api.openClip({ id: shown.historyId });
      board._remember('in', 'https://arrival.invalid/');
      deliver();
      assert.deepEqual(opened.splice(0), expected ? [expected] : [], board.constructor.name);
    }
  }
});

test('Clear drops unpinned rows and keeps pinned ones', () => {
  const picture = { image: true, at: 5, dir: 'in', pinned: true, text: 'picture' };
  const pinA = clip('pin a', 4);
  const loose = clip('loose', 3);
  const pinB = clip('pin b', 2);
  const explicit = clip('explicit off', 1);
  explicit.pinned = false;
  let history = [picture, pinA, loose, pinB, explicit];
  history = pinHistoryItem(history, { id: idOf(pinA), pinned: true });
  history = pinHistoryItem(history, { id: idOf(pinB), pinned: true });
  const kept = history.filter((item) => item.pinned);
  assert.deepEqual(texts(kept), ['picture', 'pin a', 'pin b']);
  const cleared = clearUnpinned(history);
  assert.equal(history.length, 5);
  assert.equal(cleared.length, kept.length);
  kept.forEach((item, i) => assert.equal(cleared[i], item));
  assert.deepEqual(clearUnpinned([]), []);

  for (const board of boards()) {
    board.history = history.slice();
    board.clearHistory();
    assert.equal(board.history.length, kept.length);
    kept.forEach((item, i) => assert.equal(board.history[i], item));
  }
});

test('a twenty-first pin leaves the history unchanged', () => {
  const items = Array.from({ length: 21 }, (_, i) => clip(`clip ${i}`, 21 - i));
  let history = items;
  for (const item of items.slice(0, 20)) {
    history = pinHistoryItem(history, { id: idOf(item), pinned: true });
  }
  assert.equal(trimHistory(history, 0).length, 20);
  assert.strictEqual(pinHistoryItem(history, { id: idOf(items[20]), pinned: true }), history);
  assert.equal(history[20].pinned, undefined);
});

test('Remove takes one Recent row by its local ID, and a bad request changes nothing', () => {
  const a = clip('a', 3);
  const b = clip('b', 2);
  const c = clip('c', 1);
  const history = [a, b, c];
  assert.deepEqual(texts(removeHistoryItem(history, { id: idOf(b) })), ['a', 'c']);
  for (const bad of [undefined, null, {}, { id: '1' }, { id: 0 }, { index: 1 }]) {
    assert.strictEqual(removeHistoryItem(history, bad), history);
  }
  for (const board of boards()) {
    board.history = history.slice();
    board.removeHistory({ id: idOf(b) });
    assert.deepEqual(texts(board.history), ['a', 'c'], board.constructor.name);
    board.removeHistory({ id: 999999 });
    assert.deepEqual(texts(board.history), ['a', 'c'], board.constructor.name);
  }
});

test('Direct and Mesh dispatch Remove only from the current control window', () => {
  for (const board of boards()) {
    const root = board instanceof Clip ? '../mesh' : '..';
    const ipcMain = new EventEmitter();
    ipcMain.handle = () => {};
    const senderFrame = { url: pathToFileURL(path.resolve(__dirname, root, 'control.html')).href };
    const sender = { mainFrame: senderFrame };
    const event = { sender, senderFrame };
    let api, deliver;
    Object.assign(electron, {
      ipcMain,
      contextBridge: { exposeInMainWorld(_, methods) { api = methods; } },
      ipcRenderer: { send(name, request) { deliver = () => ipcMain.emit(name, event, request); } },
    });
    for (const file of ['/preload-control.js', '/ipc.js']) delete require.cache[require.resolve(root + file)];
    require(root + '/preload-control.js');
    require(root + '/ipc.js').setupIpc({
      clipboard: board, server: new EventEmitter(), state: { connect: {} }, getControlWindow: () => ({ webContents: sender }),
    });

    board.history = [clip('one', 2), clip('two', 1)];
    const id = board.view.history[1].historyId;
    assert.equal(typeof api.removeHistory, 'function', board.constructor.name);
    api.removeHistory({ id });
    event.senderFrame = { ...senderFrame };
    deliver();
    assert.equal(board.history.length, 2, board.constructor.name);
    event.senderFrame = senderFrame;
    deliver();
    assert.equal(board.history.length, 1, board.constructor.name);
    assert.equal(board.history[0].text, 'one', board.constructor.name);
  }
});

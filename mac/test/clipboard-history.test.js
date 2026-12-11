// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with node --test mac/test/clipboard-history.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { test } = require('node:test');
const { trimHistory, rememberHistory, historyItemView, pinHistoryItem, restoreHistory, clearUnpinned } = require('../clipboard-history.js');

const electronLoad = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { clipboard: { readText: async () => '', writeText() {} } };
  return electronLoad.call(this, id, ...args);
};
const { Clipboard } = require('../clipboard.js');
const { Clip } = require('../mesh/clipboard.js');
test.after(() => { Module._load = electronLoad; });

const clip = (text, at, dir = 'out') => ({ text, at, dir, size: Buffer.byteLength(text) });
const idOf = (item) => historyItemView(item, 300).historyId;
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
  assert.deepEqual(texts(recopy), ['keep me', 'newest', 'second']);
  assert.equal(recopy[0].pinned, true);
  assert.equal(idOf(recopy[0]), id);
  assert.equal(recopy[0].at, 5);
  assert.equal(recopy[0].dir, 'in');
  assert.deepEqual(restoreHistory(trimmed, [...trimmed, clip('keep me', 0)], 2), trimmed);

  const unpinned = pinHistoryItem(trimmed, { id, pinned: false });
  assert.equal(unpinned[2].pinned, false);
  assert.deepEqual(texts(trimHistory(unpinned, 2)), ['newest', 'second']);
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

  const direct = new Clipboard(new EventEmitter(), new EventEmitter(), () => ({ clipboard: { historySize: 2 } }));
  const mesh = new Clip({
    bus: { on() {}, onPeer() {}, connectedIds: () => [], selectedId: () => null, send() { return false; } },
    mesh: { selfId: 'mac', peers: () => [], get() { return null; } },
    getSettings: () => ({ clipboard: { historySize: 2, enabled: false } }),
    clipboard: { readText: async () => '', writeText() {} },
  });
  mesh.away.destroy();
  for (const board of [direct, mesh]) {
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

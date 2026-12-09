// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with node --test mac/test/clipboard-history.test.js
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { trimHistory, rememberHistory, historyItemView, pinHistoryItem, restoreHistory } = require('../clipboard-history.js');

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

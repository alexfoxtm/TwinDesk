// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac sidebar's group headings are unique (#236): INPUT used to appear twice because Deck and
// Drop were filed under Input as well. And a group whose name was already used gets no heading
// rather than a second one.
// Run with: node shared/test/sidebar-groups.js
'use strict';

const assert = require('assert');
const { GROUPS, labelsFor } = require('../sidebar-groups.js');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('the default sidebar groups have one unique heading each', () => {
  const groups = [
    ['overview', 'connection'],
    ['messages', 'calls'],
    ['mirror', 'share'],
    ['cursor', 'keyboard', 'remote'],
    ['deck', 'drop'],
    ['activity', 'clipboard', 'files'],
    ['audio', 'camera'],
    ['general', 'about'],
  ];
  assert.deepStrictEqual(labelsFor(groups), ['', 'Phone', 'Display', 'Input', 'Tools', 'Sharing', 'Media', '']);
});

test('Deck and Drop are Tools, not a second Input', () => {
  assert.deepStrictEqual(labelsFor([['cursor', 'keyboard'], ['deck', 'drop']]), ['Input', 'Tools']);
  assert.strictEqual(GROUPS.deck, 'Tools');
  assert.strictEqual(GROUPS.drop, 'Tools');
});

test('a repeated heading is left out, never drawn twice', () => {
  // A table where the second group maps only to a name already used above.
  const table = { cursor: 'Input', deck: 'Input' };
  assert.deepStrictEqual(labelsFor([['cursor'], ['deck']], table), ['Input', '']);
});

test('a group with nothing mapped has no heading', () => {
  assert.deepStrictEqual(labelsFor([['overview', 'connection']]), ['']);
  assert.deepStrictEqual(labelsFor([]), []);
});

test('a second name in the group is used when the first is taken', () => {
  const table = { cursor: 'Input', deck: 'Input', drop: 'Tools' };
  assert.deepStrictEqual(labelsFor([['cursor'], ['deck', 'drop']], table), ['Input', 'Tools']);
});

let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); console.log(`ok - ${name}`); } catch (e) { failed++; console.log(`not ok - ${name}\n  ${e.message}`); }
}
process.exit(failed ? 1 : 0);

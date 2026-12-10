// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Pins the normalization rules in shared/debug-settings.js.
// Run with: node shared/test/debug-settings.js
'use strict';

const assert = require('assert');
const debug = require('../debug-settings.js');

const empty = { allow: [], phoneAllow: [], anyCommandUntil: 0, verbose: { tags: [], until: 0 } };
assert.deepStrictEqual(debug.normalizeDebug(), empty);
assert.deepStrictEqual(debug.normalizeDebug(null), empty);
assert.deepStrictEqual(debug.normalizeDebug('x'), empty);
assert.deepStrictEqual(debug.normalizeDebug(1), empty);
assert.deepStrictEqual(debug.normalizeDebug([]), empty);
assert.deepStrictEqual(
  debug.normalizeDebug({ extra: 1, allow: ['Desk-1'] }),
  { allow: ['Desk-1'], phoneAllow: [], anyCommandUntil: 0, verbose: { tags: [], until: 0 } },
  'unknown settings fields are omitted',
);

assert.deepStrictEqual(
  debug.normalizeDebug({ allow: ['Desk-1', 'a.b_c:d-e', 'bad id', '', 'Desk-1', 'a/b'] }).allow,
  ['Desk-1', 'a.b_c:d-e'],
);
assert.deepStrictEqual(debug.normalizeDebug({ allow: 'Desk-1' }).allow, []);
assert.deepStrictEqual(debug.normalizeDebug({ allow: null }).allow, []);
assert.deepStrictEqual(debug.normalizeDebug({ allow: [123, 'Desk-1', null] }).allow, ['Desk-1']);

const boundaryIds = ['a'.repeat(80), 'a'.repeat(81)];
assert.deepStrictEqual(debug.normalizeDebug({ allow: boundaryIds }).allow, boundaryIds.slice(0, 1));

const ids = Array.from({ length: 65 }, (_, i) => `d${i}`);
assert.deepStrictEqual(debug.normalizeDebug({ allow: ids }).allow, ids.slice(0, 64));

const allowWithDuplicate = [...ids.slice(0, 63), 'd0', 'd63'];
assert.deepStrictEqual(
  debug.normalizeDebug({ allow: allowWithDuplicate }).allow,
  ids.slice(0, 64),
  'allow ids are deduped before the cap',
);

const id = 'Desk-1';
const pair = 'ab'.repeat(32);
const epoch = 'cd'.repeat(16);
const grant = { id, pair, epoch };

assert.deepStrictEqual(
  debug.normalizeDebug({ allow: [id], phoneAllow: [{ ...grant, name: 'x' }] }).phoneAllow,
  [{ id, pair, epoch }],
);

const outsideAllow = debug.normalizeDebug({ allow: ['Desk-2'], phoneAllow: [grant] });
assert.deepStrictEqual(outsideAllow.phoneAllow, [], 'a phone grant for an id outside allow is dropped');

for (const invalidGrant of [
  { ...grant, pair: pair.toUpperCase() },
  { ...grant, pair: pair.slice(0, 63) },
  { ...grant, epoch: 'bad-epoch' },
  { ...grant, epoch: epoch.toUpperCase() },
  { ...grant, epoch: epoch.slice(0, 31) },
]) {
  assert.deepStrictEqual(debug.normalizeDebug({ allow: [id], phoneAllow: [invalidGrant] }).phoneAllow, []);
}

assert.deepStrictEqual(debug.normalizeDebug({ allow: [id], phoneAllow: grant }).phoneAllow, []);
assert.deepStrictEqual(debug.normalizeDebug({ allow: [id], phoneAllow: [null] }).phoneAllow, []);
assert.deepStrictEqual(debug.normalizeDebug({ allow: [id], phoneAllow: null }).phoneAllow, []);

const grants = ids.map((id) => ({ id, pair, epoch }));
assert.strictEqual(debug.normalizeDebug({ allow: ids, phoneAllow: grants }).phoneAllow.length, 64);

const secondPair = 'cd'.repeat(32);
assert.deepStrictEqual(
  debug.normalizeDebug({ allow: [id], phoneAllow: [grant, { ...grant, pair: secondPair }] }).phoneAllow,
  [{ id, pair, epoch }, { id, pair: secondPair, epoch }],
  'valid grants for the same id keep their order',
);

const repeatedGrants = Array(65).fill(grant);
assert.strictEqual(
  debug.normalizeDebug({ allow: [id], phoneAllow: repeatedGrants }).phoneAllow.length,
  64,
  'phone grants have their own cap',
);

const uppercaseGrant = { ...grant, pair: pair.toUpperCase() };
const grantsWithInvalidPairs = [...Array(64).fill(uppercaseGrant), grant];
assert.deepStrictEqual(
  debug.normalizeDebug({ allow: [id], phoneAllow: grantsWithInvalidPairs }).phoneAllow,
  [{ id, pair, epoch }],
  'invalid grants do not fill the phone grant cap',
);

assert.strictEqual(debug.normalizeDebug({ anyCommandUntil: 5 }).anyCommandUntil, 5);
for (const invalidUntil of [0, -1, 'not a number']) {
  assert.strictEqual(debug.normalizeDebug({ anyCommandUntil: invalidUntil }).anyCommandUntil, 0);
}
assert.strictEqual(debug.normalizeDebug({ anyCommandUntil: '12' }).anyCommandUntil, 12);
assert.strictEqual(debug.normalizeDebug({ anyCommandUntil: true }).anyCommandUntil, 1);
assert.strictEqual(debug.normalizeDebug({ anyCommandUntil: false }).anyCommandUntil, 0);
assert.strictEqual(
  debug.normalizeDebug({ anyCommandUntil: Infinity }).anyCommandUntil,
  0,
  'infinite any-command expiry is disabled',
);
assert.strictEqual(debug.ANY_MAX, 3600000);
assert.strictEqual(debug.normalizeDebug({ anyCommandUntil: debug.ANY_MAX + 1 }).anyCommandUntil, 3600001);

assert.deepStrictEqual(debug.normalizeDebug({ verbose: { tags: ['link', 'NO', 'lane', ''] } }).verbose.tags, ['link', 'lane']);
assert.deepStrictEqual(debug.normalizeDebug({ verbose: { tags: ['a1', 'link'] } }).verbose.tags, ['link']);
assert.deepStrictEqual(debug.normalizeDebug({ verbose: { tags: 'link' } }).verbose.tags, []);
assert.deepStrictEqual(debug.normalizeDebug({ verbose: 'link' }).verbose, { tags: [], until: 0 });

const boundaryTags = ['a'.repeat(16), 'a'.repeat(17)];
assert.deepStrictEqual(debug.normalizeDebug({ verbose: { tags: boundaryTags } }).verbose.tags, boundaryTags.slice(0, 1));

const tags = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'];
assert.deepStrictEqual(debug.normalizeDebug({ verbose: { tags } }).verbose.tags, tags.slice(0, 10));

const tagsWithInvalidEntries = [...Array(10).fill('NO'), 'link'];
assert.deepStrictEqual(
  debug.normalizeDebug({ verbose: { tags: tagsWithInvalidEntries, until: 100 } }).verbose,
  { tags: ['link'], until: 100 },
  'invalid tags do not fill the verbose tag cap',
);
assert.deepStrictEqual(
  debug.normalizeDebug({ verbose: { tags: ['link', 'link'], until: 100 } }).verbose,
  { tags: ['link', 'link'], until: 100 },
  'duplicate verbose tags are kept',
);
assert.deepStrictEqual(
  debug.normalizeDebug({ verbose: { tags: ['link'], until: '100' } }).verbose,
  { tags: ['link'], until: 100 },
  'verbose expiry coerces numeric strings to numbers',
);

assert.strictEqual(debug.normalizeDebug({ verbose: { tags: ['link'], until: 100 } }).verbose.until, 100);
assert.strictEqual(debug.normalizeDebug({ verbose: { tags: ['NO'], until: 100 } }).verbose.until, 0);
assert.strictEqual(debug.normalizeDebug({ verbose: { tags: ['link'], until: Infinity } }).verbose.until, 0);
assert.strictEqual(debug.normalizeDebug({ verbose: { tags: ['link'], until: true } }).verbose.until, 1);
for (const until of [0, -5]) {
  assert.strictEqual(debug.normalizeDebug({ verbose: { tags: ['link'], until } }).verbose.until, 0);
}

console.log('debug-settings: ok');

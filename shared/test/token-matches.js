// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
// shared/protocol.js tokenMatches: a paired token matches only its own sha256 hash, and any
// other input returns false without throwing.
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const P = require('../protocol.js');

const token = 'session-token';
const hash = crypto.createHash('sha256').update(token).digest('hex');

assert.strictEqual(P.tokenMatches(token, hash), true, 'the real digest matches');
assert.strictEqual(P.tokenMatches(token, hash), true, 'a second call still matches');
assert.strictEqual(P.tokenMatches(token, hash.toUpperCase()), true, 'uppercase hex decodes the same');
assert.strictEqual(P.tokenMatches('session-tokem', hash), false, 'another token of the same length');
const other = hash[0] === '0' ? '1'.repeat(64) : '0'.repeat(64);
assert.strictEqual(P.tokenMatches(token, other), false, 'another 64-character hex hash');

const emptyHash = crypto.createHash('sha256').update('').digest('hex');

const bad = [
  ['token null', null, hash],
  ['token 1', 1, hash],
  ['token Buffer', Buffer.from(token), hash],
  ['token empty', '', hash],
  ['token empty against the empty digest', '', emptyHash],
  ['hash null', token, null],
  ['hash 1', token, 1],
  ['hash ab', token, 'ab'],
  ['hash short by one char', token, hash.slice(0, -1)],
  ['hash empty', token, ''],
  ['hash of 64 z', token, 'z'.repeat(64)],
  ['hash with a trailing space', token, hash + ' '],
  ['hash with a trailing colon', token, hash + ':'],
  ['hash with a trailing newline', token, hash + '\n'],
  ['hash with 65 digits', token, hash + 'a'],
  ['hash with a space inside', token, hash.slice(0, 8) + ' ' + hash.slice(8)],
  ['hash with a colon inside', token, hash.slice(0, 8) + ':' + hash.slice(8)],
];
for (const [name, t, h] of bad) {
  let r;
  assert.doesNotThrow(() => { r = P.tokenMatches(t, h); }, name + ' throws');
  assert.strictEqual(r, false, name + ' is false');
}

console.log('token-matches: ok');

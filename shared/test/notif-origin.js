// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with: node shared/test/notif-origin.js
// originOf decides whether a phone notification click may open the personal app copy. Each
// fixture maps to exactly one kind, and only `own` opens. A malformed profile never becomes one.
'use strict';

const assert = require('node:assert/strict');
const { originOf, keyUser, PROFILE } = require('../notif-origin.js');

const cases = [
  // The phone says who posted it.
  [{ user: 'own' }, { kind: 'own' }, 'the own user'],
  [{ user: 'own', profile: '12' }, { kind: 'own' }, 'an own notification ignores a profile'],
  [{ user: 'other', profile: '12' }, { kind: 'profile', key: '12' }, 'another user with a valid serial'],
  [{ user: 'other' }, { kind: 'other' }, 'another user with no profile'],
  [{ user: 'other', profile: '' }, { kind: 'other' }, 'another user with an empty profile'],

  // A profile is a serial: decimal, no sign, no zero pad, no exponent, no shell text.
  ...[['10; reboot'], ['-3'], ['010'], ['1e3'], ['0'], [' 12'], ['12 '], ['12\n'], ['99999999999'], [12]].map(([profile]) => [
    { user: 'other', profile }, { kind: 'other' }, `a malformed profile ${JSON.stringify(profile)} is not a profile`,
  ]),
  [{ user: 'other', profile: '2147483646' }, { kind: 'profile', key: '2147483646' }, 'a 10-digit serial'],
  [{ user: 'other', profile: '1' }, { kind: 'profile', key: '1' }, 'the smallest serial'],

  // A phone from before `user`: its key is not authority, whatever its first field says.
  [{ id: '0|com.a|1|null|10123' }, { kind: 'unknown' }, 'legacy key for the phone owner is not proven'],
  [{ id: '-1|android|2|null|1000' }, { kind: 'unknown' }, 'legacy key posted to all users names no launch user'],
  [{ id: '10|com.a|1|null|10123' }, { kind: 'unknown' }, 'legacy key for a work profile'],
  [{ id: '95|com.a|1|null|10123' }, { kind: 'unknown' }, 'legacy key for a clone'],

  // Everything else is unknown, and unknown never opens.
  [{}, { kind: 'unknown' }, 'no fields'],
  [{ id: '' }, { kind: 'unknown' }, 'an empty id'],
  [{ id: 'no-separator' }, { kind: 'unknown' }, 'an id with no user field'],
  [{ id: '0|com.a|1|null|10123', user: null }, { kind: 'unknown' }, 'a null user is not legacy'],
  [{ user: 'maybe' }, { kind: 'unknown' }, 'an unknown user value'],
  [{ user: 'OTHER', id: '0|com.a|1' }, { kind: 'unknown' }, 'a user value is exact'],
  [null, { kind: 'unknown' }, 'no message'],
  ['own', { kind: 'unknown' }, 'not an object'],
];

for (const [m, want, label] of cases) {
  assert.deepEqual(originOf(m), want, label);
}

assert.equal(PROFILE.test('12'), true);
assert.equal(PROFILE.test('0'), false, 'user 0 is the phone owner, never a profile serial');

// The key's user, used only to narrow an `own` click before its launch.
const keyCases = [
  ['0|com.a|1|null|10123', 0, 'the usual owner'],
  ['10|com.a|1|null|10123', 10, 'a work user'],
  ['95|com.a|1|null|10123', 95, 'a clone'],
  ['-1|android|2|null|1000', null, 'all users names no one'],
  ['010|com.a|1', null, 'a zero-padded field is not a user id'],
  ['1e3|com.a|1', null, 'an exponent is not a user id'],
  ['no-separator', null, 'no field'],
  ['', null, 'empty'],
  [undefined, null, 'no id'],
  [10, null, 'not a string'],
];
for (const [id, want, label] of keyCases) assert.equal(keyUser(id), want, `key user: ${label}`);

console.log('notif-origin: ok');

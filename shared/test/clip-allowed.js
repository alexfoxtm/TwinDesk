// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
// shared/protocol.js P.clipAllowed: clipboard text may be sent only when it is a string whose UTF-8
// byte length is at most P.CLIP_MAX_BYTES (docs/permissions.md). The cap counts UTF-8 bytes, not
// JavaScript .length. An empty string passes here; shared/clipqueue.js rejects an empty clip on its own.
// Run with: node shared/test/clip-allowed.js
'use strict';
const assert = require('assert');
const P = require('../protocol.js');

const MAX = P.CLIP_MAX_BYTES;
assert.strictEqual(MAX, 256 * 1024, 'CLIP_MAX_BYTES is 256 KiB');
assert.strictEqual(typeof P.clipAllowed, 'function', 'P.clipAllowed is exported');

// Each case states which side of the cap its fixture must land on, checks that with Buffer.byteLength,
// then asserts clipAllowed agrees with that byte count.
function check(label, text, wantAllowed) {
  const bytes = Buffer.byteLength(text, 'utf8');
  const expected = bytes <= MAX;
  assert.strictEqual(expected, wantAllowed,
    `${label}: fixture is ${bytes} UTF-8 bytes (.length ${text.length}), cap ${MAX}`);
  assert.strictEqual(P.clipAllowed(text), expected,
    `${label}: clipAllowed must be ${expected} at ${bytes} UTF-8 bytes (.length ${text.length}), cap ${MAX}`);
}

// Short ASCII.
check('short ASCII', 'hello, desk', true);

// Empty string.
check('empty string', '', true);

// ASCII at the cap and one byte over.
check('ASCII at cap', 'a'.repeat(MAX), true);
check('ASCII cap + 1', 'a'.repeat(MAX + 1), false);

// U+00E9 is two UTF-8 bytes. .length under the cap, bytes over it.
const E = 'é';
assert.strictEqual(Buffer.byteLength(E, 'utf8'), 2, 'U+00E9 encodes to 2 UTF-8 bytes');
const overByBytes = E.repeat(MAX / 2 + 1);
assert.ok(overByBytes.length < MAX, `.length ${overByBytes.length} is under the cap ${MAX}`);
check('U+00E9 x (cap/2 + 1): .length under cap, bytes over', overByBytes, false);

// Multi-byte characters landing exactly on the cap.
check('U+00E9 x cap/2: exactly cap bytes', E.repeat(MAX / 2), true);
// A three-byte character (U+20AC) also counts by bytes: 3 * n + 1 ASCII byte = cap.
const EURO = '€';
assert.strictEqual(Buffer.byteLength(EURO, 'utf8'), 3, 'U+20AC encodes to 3 UTF-8 bytes');
check('U+20AC mix: exactly cap bytes', EURO.repeat((MAX - 1) / 3) + 'a', true);

// Non-strings are refused and do not throw.
for (const [label, value] of [
  ['null', null],
  ['number 1', 1],
  ['Buffer', Buffer.from('hello')],
  ['plain object', { text: 'hello' }],
]) {
  let got;
  assert.doesNotThrow(() => { got = P.clipAllowed(value); }, `${label}: clipAllowed must not throw`);
  assert.strictEqual(got, false, `${label}: clipAllowed must be false for a non-string`);
}

console.log('clip-allowed: ok');

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A certificate fingerprint before compare (shared/protocol.js P.normFingerprint):
// colons go, letters go lowercase, a space stays, and an empty or missing value is ''.
// Run with: node shared/test/norm-fingerprint.js
'use strict';

const assert = require('assert');
const P = require('../protocol.js');

// Node fingerprint256 form: colons out, lowercase.
assert.strictEqual(P.normFingerprint('AB:CD:EF:01'), 'abcdef01');

// Already normalized: unchanged.
assert.strictEqual(P.normFingerprint('abcdef01'), 'abcdef01');

// A full SHA-256 fingerprint, 32 bytes.
assert.strictEqual(
  P.normFingerprint(
    '3F:9A:0C:7E:5B:21:D8:4F:6A:0E:93:C2:B7:15:4D:8E:0A:6F:3C:91:D2:E4:7B:58:C0:6A:19:F3:E8:D2:7B:40'
  ),
  '3f9a0c7e5b21d84f6a0e93c2b7154d8e0a6f3c91d2e47b58c06a19f3e8d27b40'
);

// Only colons are stripped: a space stays.
assert.strictEqual(P.normFingerprint('AB CD'), 'ab cd');

// Missing or empty: '' without throwing.
assert.strictEqual(P.normFingerprint(null), '');
assert.strictEqual(P.normFingerprint(undefined), '');
assert.strictEqual(P.normFingerprint(), '');
assert.strictEqual(P.normFingerprint(''), '');

console.log('norm-fingerprint: ok');

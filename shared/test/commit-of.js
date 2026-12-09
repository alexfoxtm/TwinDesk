// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Windows pairing commit (shared/protocol.js P.commitOf) is sha256 of the decoded nonce bytes,
// not of the hex text. Expected digests are fixed literals checked against node crypto here,
// never derived from P.commitOf or P.sha256Hex.
// Run with: node shared/test/commit-of.js
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const P = require('../protocol.js');

const byteHash = (hex) => crypto.createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex');
const textHash = (text) => crypto.createHash('sha256').update(text).digest('hex');

const NONCE_A = '00112233445566778899aabbccddeeff';
const BYTES_A = 'a8faed6abbf35c12a4b26e40f6feb19d736d90045c83b9f9a31f638d323e6811';
const NONCE_B = 'deadbeefcafebabe0123456789abcdef';
const BYTES_B = 'e7a06416e346c5687d34a002e51549995f886f5465e9ba728f84d9c954b31b81';
const TEXT_A = '5947d7c33d783f94b3b4c1a96ebc8991ed28f1b069b71e03376cba8caa98a720';

// 1. First nonce: the literal is the byte digest, and commitOf returns it.
assert.strictEqual(byteHash(NONCE_A), BYTES_A);
assert.strictEqual(P.commitOf(NONCE_A), BYTES_A);

// 2. Second nonce: same, and the two commits differ.
assert.strictEqual(byteHash(NONCE_B), BYTES_B);
assert.strictEqual(P.commitOf(NONCE_B), BYTES_B);
assert.notStrictEqual(P.commitOf(NONCE_A), P.commitOf(NONCE_B));

// 3. Uppercase hex decodes to the same bytes, so it gives the same commit.
assert.strictEqual(P.commitOf(NONCE_A.toUpperCase()), BYTES_A);

// 4. Hashing the hex characters is a different value, and commitOf is not it.
assert.strictEqual(textHash(NONCE_A), TEXT_A);
assert.strictEqual(P.sha256Hex(NONCE_A), TEXT_A);
assert.notStrictEqual(P.commitOf(NONCE_A), TEXT_A);

// 5. A second call returns the same string.
assert.strictEqual(P.commitOf(NONCE_A), P.commitOf(NONCE_A));
assert.strictEqual(P.commitOf(NONCE_A), BYTES_A);

console.log('commit-of: ok');

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tests for P.sasCode in shared/protocol.js: the 6-digit pairing code both sides show.
// The expected digits are rebuilt here with Node's crypto, never by calling P.sasCode:
// sha256(UTF-8 "macshare-sas-v1" || fingerprint bytes || nw bytes || nm bytes),
// first 4 bytes as a big-endian uint32, mod 1000000, padded to 6 digits.
// Run with: node shared/test/sas-code.js
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const P = require('../protocol.js');

const LABEL = 'macshare-sas-v1';

// Independent construction: one concatenated buffer, one digest, the uint32 read by hand.
function expectedCode(label, fpHex, nwHex, nmHex) {
  const fp = fpHex.replace(/:/g, '').toLowerCase();
  const input = Buffer.concat([
    Buffer.from(label, 'utf8'),
    Buffer.from(fp, 'hex'),
    Buffer.from(nwHex, 'hex'),
    Buffer.from(nmHex, 'hex'),
  ]);
  const d = crypto.createHash('sha256').update(input).digest();
  const n = ((d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) >>> 0;
  return String(n % 1000000).padStart(6, '0');
}

function colonUpper(hex) {
  return hex.toUpperCase().match(/../g).join(':');
}

assert.strictEqual(P.SAS_LABEL, LABEL);
assert.strictEqual(typeof P.sasCode, 'function');

// Vector A: a 32-byte fingerprint (as the TLS fingerprint256 is) and 16-byte nonces.
const A = {
  fp: '3f9a0c7e5b21d84f6a0e93c2b7154d8e0a6f3c91d2e47b58c06a19f3e8d27b40',
  nw: '00112233445566778899aabbccddeeff',
  nm: 'f0e1d2c3b4a5968778695a4b3c2d1e0f',
};
// Vector B: different fingerprint and nonces.
const B = {
  fp: 'c41d7e0a9b3f62e815d40a7c9e2b6f13a58d0e4c7b92f61a3d85e0c4b7f29a6e',
  nw: 'deadbeefcafebabe0123456789abcdef',
  nm: '0a1b2c3d4e5f60718293a4b5c6d7e8f9',
};
// Vector C: B's fingerprint and nw, with nm's last byte changed. Its reference starts with 0,
// so a dropped 6-digit pad returns five digits and fails.
const C = {
  fp: B.fp,
  nw: B.nw,
  nm: '0a1b2c3d4e5f60718293a4b5c6d7e801',
};

for (const [name, v] of [['A', A], ['B', B], ['C', C]]) {
  assert.ok(v.fp.length % 2 === 0 && v.nw.length % 2 === 0 && v.nm.length % 2 === 0, `${name}: even-length hex`);
  const want = expectedCode(LABEL, v.fp, v.nw, v.nm);
  assert.match(want, /^\d{6}$/, `${name}: reference is 6 digits`);

  // The function returns the independently computed digits.
  const got = P.sasCode(v.fp, v.nw, v.nm);
  assert.strictEqual(got, want, `${name}: sasCode matches the reference`);

  // The colon, upper-case form of the fingerprint gives the same digits.
  const colon = colonUpper(v.fp);
  assert.ok(colon.includes(':') && colon !== v.fp);
  assert.strictEqual(P.sasCode(colon, v.nw, v.nm), want, `${name}: colon fingerprint gives the same code`);

  // The same inputs give the same code on a second call.
  assert.strictEqual(P.sasCode(v.fp, v.nw, v.nm), want, `${name}: second call is stable`);

  // A changed label, nw or nm changes the reference digits. Each changed reference is built
  // here, not by calling sasCode, and sasCode must not return it.
  const otherLabel = expectedCode('macshare-sas-v2', v.fp, v.nw, v.nm);
  const nwFlip = v.nw.slice(0, -2) + (parseInt(v.nw.slice(-2), 16) ^ 1).toString(16).padStart(2, '0');
  const nmFlip = v.nm.slice(0, -2) + (parseInt(v.nm.slice(-2), 16) ^ 1).toString(16).padStart(2, '0');
  const otherNw = expectedCode(LABEL, v.fp, nwFlip, v.nm);
  const otherNm = expectedCode(LABEL, v.fp, v.nw, nmFlip);
  const swapped = expectedCode(LABEL, v.fp, v.nm, v.nw);
  for (const [what, other] of [['label', otherLabel], ['nw', otherNw], ['nm', otherNm], ['nw/nm order', swapped]]) {
    assert.notStrictEqual(other, want, `${name}: a changed ${what} changes the reference`);
    assert.notStrictEqual(got, other, `${name}: sasCode does not match the changed-${what} reference`);
  }
  // The changed-nonce codes come out of sasCode as the reference says.
  assert.strictEqual(P.sasCode(v.fp, nwFlip, v.nm), otherNw, `${name}: changed nw matches its reference`);
  assert.strictEqual(P.sasCode(v.fp, v.nw, nmFlip), otherNm, `${name}: changed nm matches its reference`);

  console.log(`${name}: ${want}`);
}

assert.notStrictEqual(expectedCode(LABEL, A.fp, A.nw, A.nm), expectedCode(LABEL, B.fp, B.nw, B.nm), 'the two vectors differ');
assert.ok(expectedCode(LABEL, C.fp, C.nw, C.nm).startsWith('0'), 'vector C pins the 6-digit pad');

// A missing, empty or odd-length hex input gives no code. Buffer.from would drop the last
// nibble or read no bytes, and the 6 digits would be a code another caller could reuse.
const bad = [
  ['missing fp', [undefined, A.nw, A.nm]],
  ['null fp', [null, A.nw, A.nm]],
  ['empty fp', ['', A.nw, A.nm]],
  ['odd fp', [A.fp.slice(0, -1), A.nw, A.nm]],
  ['missing nw', [A.fp, undefined, A.nm]],
  ['null nw', [A.fp, null, A.nm]],
  ['empty nw', [A.fp, '', A.nm]],
  ['odd nw', [A.fp, A.nw.slice(0, -1), A.nm]],
  ['missing nm', [A.fp, A.nw, undefined]],
  ['null nm', [A.fp, A.nw, null]],
  ['empty nm', [A.fp, A.nw, '']],
  ['odd nm', [A.fp, A.nw, A.nm.slice(0, -1)]],
];
for (const [what, args] of bad) {
  const out = P.sasCode(...args);
  assert.ok(!/^\d{6}$/.test(String(out)), `${what}: no 6-digit code, got ${JSON.stringify(out)}`);
}

console.log('sas-code: ok');

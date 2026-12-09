// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
// P.isPhoneOs (shared/protocol.js) says whether a peer is a phone: KVM portals, the clipboard, and
// session takeover branch on it, so a computer must never read as a phone. Only the exact strings
// 'android' and 'ios' are phones. The constants are pinned to their literals too, so a test that only
// fed P.OS.ANDROID back into isPhoneOs cannot stay green when both the constant and the rule move.
// Run with: node shared/test/phone-os.js
'use strict';
const assert = require('assert');
const P = require('../protocol.js');

// The constants still are these literals.
assert.strictEqual(P.OS.ANDROID, 'android');
assert.strictEqual(P.OS.IOS, 'ios');
assert.strictEqual(P.OS.MAC, 'mac');
assert.strictEqual(P.OS.WIN, 'win');
assert.strictEqual(P.OS.LINUX, 'linux');

// Phones.
assert.strictEqual(P.isPhoneOs('android'), true);
assert.strictEqual(P.isPhoneOs('ios'), true);

// Computers.
assert.strictEqual(P.isPhoneOs('mac'), false);
assert.strictEqual(P.isPhoneOs('win'), false);
assert.strictEqual(P.isPhoneOs('linux'), false);

// Anything else is not a phone, and asking does not throw.
for (const os of [null, '', 'Android', 'ANDROID', 1, {}]) {
  let got;
  assert.doesNotThrow(() => { got = P.isPhoneOs(os); }, `isPhoneOs(${JSON.stringify(os)}) threw`);
  assert.strictEqual(got, false, `isPhoneOs(${JSON.stringify(os)}) should be false`);
}

console.log('phone-os: ok');

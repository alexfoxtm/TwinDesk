// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Pins the diagnostic roles and pairing fingerprints in shared/debug-pair.js.
// Run with: node shared/test/debug-pair.js
'use strict';

const assert = require('assert');
const { createHash } = require('crypto');
const debugPair = require('../debug-pair.js');

for (const os of ['mac', 'win', 'linux', 'android', 'ios']) {
  assert.strictEqual(debugPair.diagnosticRole(os), os);
}
for (const os of ['MAC', 'phone', '', null]) {
  assert.strictEqual(debugPair.diagnosticRole(os), null);
}
assert.strictEqual(debugPair.diagnosticRole(), null);

const host = { id: 'desk', diagnosticOs: 'mac', tokenHash: 'ab' };
const hostHash = createHash('sha256')
  .update(JSON.stringify(['debug host pair', 'desk', 'mac', 'ab']))
  .digest('hex');
const hostHashWithoutId = createHash('sha256')
  .update(JSON.stringify(['debug host pair', null, 'mac', 'ab']))
  .digest('hex');
assert.strictEqual(debugPair.hostPair({ ...host, name: 'ignored' }), hostHash);
assert.strictEqual(debugPair.hostPair(host), hostHash);
assert.strictEqual(debugPair.hostPair({ diagnosticOs: 'mac', tokenHash: 'ab' }), hostHashWithoutId);
assert.strictEqual(debugPair.hostPair({ id: 'desk', diagnosticOs: 'mac' }), null);
assert.strictEqual(debugPair.hostPair({ ...host, tokenHash: '' }), null);
assert.strictEqual(debugPair.hostPair({ ...host, diagnosticOs: 'phone' }), null);
assert.strictEqual(debugPair.hostPair({ id: 'desk', tokenHash: 'ab' }), null);
assert.strictEqual(debugPair.hostPair(null), null);

const guest = { macId: 'owner', diagnosticOs: 'ios', fp: 'fp1', token: 'tok', name: 'ignored' };
const guestHash = createHash('sha256')
  .update(JSON.stringify(['debug guest pair', 'owner', 'ios', 'fp1', 'tok']))
  .digest('hex');
assert.strictEqual(debugPair.guestPair(guest), guestHash);
assert.strictEqual(debugPair.guestPair({ macId: 'owner', diagnosticOs: 'ios', token: 'tok' }), null);
assert.strictEqual(debugPair.guestPair({ macId: 'owner', diagnosticOs: 'ios', fp: 'fp1' }), null);
assert.strictEqual(debugPair.guestPair({ ...guest, token: '' }), null);
assert.strictEqual(debugPair.guestPair({ ...guest, fp: '' }), null);
assert.strictEqual(debugPair.guestPair({ ...guest, diagnosticOs: 'phone' }), null);
assert.strictEqual(debugPair.guestPair(null), null);

console.log('debug-pair: ok');

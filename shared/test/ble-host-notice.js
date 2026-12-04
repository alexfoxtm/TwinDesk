// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('assert');
const { bleHostNotice } = require('../blepolicy.js');

// An adapter that cannot advertise does not emit a new state when the switch changes.
// The phone still has to hear the preference.
const quiet = bleHostNotice(false, false);
assert.deepStrictEqual(quiet, { t: 'ble.host', ads: false, ble: false });
const phones = bleHostNotice(true, false);
assert.strictEqual(phones.ads, false);
assert.strictEqual(phones.ble, true);
assert.deepStrictEqual(bleHostNotice(true, true), { t: 'ble.host', ads: true, ble: true });
console.log('ble host notice: ok');

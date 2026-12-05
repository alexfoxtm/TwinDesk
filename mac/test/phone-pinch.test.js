// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One-to-one: pinch gating in PhoneBridge.handle and _gesture (mac/phone-bridge.js).
// The only dialect is upstream's stroke pinch (shared/pinch.js, PhoneInput.pinch).
// While the fingers are down, move and the wheel are not delivered. A click, a button
// release, a key, take, or kvm release lifts them and blocks leftover phase 'change'
// samples until the next begin. That block also holds in the gap after the 150 ms
// Accessibility flush, when the fingers are already up. Maps pan keeps moving in that
// gap: the wheel is held only while the fingers are down.
// Run with: node --test mac/test/phone-pinch.test.js
'use strict';

require('./lib/phone-pinch-cases.js')(() => require('../phone-bridge.js'));

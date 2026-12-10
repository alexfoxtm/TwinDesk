// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Keep aiming (android/…/assets/web/aim.js): off, a motion event with nothing held recenters the
// air mouse's aim; on, it does not; turned off, the next event recenters.
// Run with: node shared/test/airmouse-aim.js
'use strict';

const assert = require('assert');
const { recenterAim } = require('../../android/app/src/main/assets/web/aim.js');

// Off, the existing event (nothing held) recenters.
assert.strictEqual(recenterAim(false, false), true, 'off: the event recenters');
// A held air area aims either way.
assert.strictEqual(recenterAim(false, true), false, 'held: aims with Keep aiming off');
assert.strictEqual(recenterAim(true, true), false, 'held: aims with Keep aiming on');
// On, it does not recenter: the pointer keeps aiming hands-free.
assert.strictEqual(recenterAim(true, false), false, 'on: the event does not recenter');

// Turning it off recenters on the next event, not the one that turned it off.
let keep = true;
assert.strictEqual(recenterAim(keep, false), false, 'on: this event keeps the aim');
keep = false;
assert.strictEqual(recenterAim(keep, false), true, 'turned off: the next event recenters');

console.log('airmouse-aim: ok');

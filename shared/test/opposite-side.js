// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The far edge for screen crossing (shared/protocol.js P.opposite): left and right swap,
// top and bottom swap, twice returns the same edge, and any other value is undefined
// without a throw.
// Run with: node shared/test/opposite-side.js
'use strict';

const assert = require('assert');
const P = require('../protocol.js');

// Each edge names the far one.
assert.strictEqual(P.opposite('left'), 'right');
assert.strictEqual(P.opposite('right'), 'left');
assert.strictEqual(P.opposite('top'), 'bottom');
assert.strictEqual(P.opposite('bottom'), 'top');

// Twice returns the same edge.
assert.strictEqual(P.opposite(P.opposite('left')), 'left');
assert.strictEqual(P.opposite(P.opposite('right')), 'right');
assert.strictEqual(P.opposite(P.opposite('top')), 'top');
assert.strictEqual(P.opposite(P.opposite('bottom')), 'bottom');

// Anything else is undefined, and none of these throw.
assert.strictEqual(P.opposite(''), undefined);
assert.strictEqual(P.opposite(null), undefined);
assert.strictEqual(P.opposite(undefined), undefined);
assert.strictEqual(P.opposite(), undefined);
assert.strictEqual(P.opposite('Left'), undefined);

console.log('opposite-side: ok');

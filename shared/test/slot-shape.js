// TwinDesk — GPL-3.0, see LICENSE.
// Run with: node shared/test/slot-shape.js
// Slot 0's size from the device's usable pane: the pane's aspect (no bars), 2x HiDPI, a long side of
// at least 800 pt, even sizes, inside the helper's envelope. Panes are device pixels, as the viewers
// report them in screen.policy.
'use strict';
const assert = require('assert');
const { slotShape, LONG_MIN_PT, ENVELOPE_PT } = require('../slot-shape.js');

// [what, pane pixels, expected points]. The phones' panes are the picture area their viewers measure.
const table = [
  ['iPad Pro 13-inch landscape', [2752, 2064], [1376, 1032]],
  ['iPad Pro 13-inch portrait', [2064, 2752], [1032, 1376]],
  ['iPad Pro 13-inch Split View half', [1376, 2064], [688, 1032]],
  ['Galaxy Z Fold cover portrait', [1080, 2520], [540, 1260]],
  ['Galaxy Z Fold cover landscape', [2520, 1080], [1260, 540]],
  ['Galaxy Z Fold inner portrait', [1968, 2184], [984, 1092]],
  ['Galaxy Z Fold inner landscape', [2184, 1968], [1092, 984]],
  ['iPhone Duo closed (3x)', [1398, 2034], [700, 1018]],
  ['iPhone Duo closed (2x)', [932, 1356], [550, 800]], // 466 x 678 pt: scaled up whole to the 800 pt floor
  ['iPhone Duo open (book)', [2853, 2007], [1426, 1004]],
  ['iPhone Duo half folded, upper pane', [2853, 944], [1426, 472]],
  ['iPhone Duo half folded, one side', [1367, 2007], [684, 1004]],
  ['phone without a hinge portrait', [1080, 2400], [540, 1200]],
  ['phone without a hinge landscape', [2400, 1080], [1200, 540]],
];

for (const [what, [w, h], [ew, eh]] of table) {
  const s = slotShape({ width: w, height: h });
  assert.deepStrictEqual(s, { width: ew, height: eh, hiDPI: true }, what);
  // No bars: the display's aspect is the pane's, within the even rounding (under half a percent).
  assert.ok(Math.abs(s.width / s.height - w / h) / (w / h) < 0.005, `${what}: aspect ${s.width}x${s.height} vs ${w}x${h}`);
  assert.ok(Math.max(s.width, s.height) >= LONG_MIN_PT, `${what}: long side at least 800 pt (2x HiDPI)`);
  assert.ok(s.width % 2 === 0 && s.height % 2 === 0, `${what}: even`);
  assert.ok(s.width * 2 <= ENVELOPE_PT * 2 && s.height * 2 <= ENVELOPE_PT * 2, `${what}: inside the envelope`);
}

// The old 480 x 360 pt floor clamped one side: a 466 pt wide cover became 480 x 678, a different
// shape from the pane (bars). The new rule keeps the shape.
const cover = slotShape({ width: 932, height: 1356 });
assert.notDeepStrictEqual([cover.width, cover.height], [480, 678]);
assert.ok(Math.abs(cover.width / cover.height - 466 / 678) < 0.002, 'the Duo cover keeps its shape');

// Rotating gives the rotated shape, so a rotation is the same display reshaped in place.
for (const [, [w, h]] of table) {
  const a = slotShape({ width: w, height: h }), b = slotShape({ width: h, height: w });
  assert.deepStrictEqual([a.width, a.height], [b.height, b.width], `${w}x${h} rotates`);
}

// Larger than the envelope: scaled down whole.
const tv = slotShape({ width: 7680, height: 4320 });
assert.deepStrictEqual(tv, { width: 2160, height: 1216, hiDPI: true });

// A sliver keeps a 4:1 shape rather than a display macOS may refuse.
const sliver = slotShape({ width: 2400, height: 200 });
assert.deepStrictEqual(sliver, { width: 1200, height: 300, hiDPI: true });

// No usable pane.
for (const bad of [null, {}, { width: 0, height: 10 }, { width: 10, height: -1 }, { width: NaN, height: 10 }, { width: '1e999', height: 5 }]) {
  assert.strictEqual(slotShape(bad), null, JSON.stringify(bad));
}

console.log('slot-shape: the pane\'s aspect at 2x, 800 pt long side, even, inside the envelope.');

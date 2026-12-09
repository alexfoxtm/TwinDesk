// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Ctrl/Cmd swapping (shared/protocol.js P.keySwapNeeded): only a Mac paired with a non-Mac swaps;
// same-side pairs, Windows with Linux included, never do. A missing peer ('' and null too) counts
// as 'win' for a Mac and as 'mac' for anything else, so it swaps either way.
// Run with: node shared/test/key-swap.js
'use strict';

const assert = require('assert');
const P = require('../protocol.js');

// No swap: both sides Mac, or both sides not Mac.
const noSwap = [
  ['mac', 'mac'],
  ['win', 'win'],
  ['linux', 'linux'],
  ['android', 'android'],
  ['ios', 'ios'],
  ['win', 'linux'],
  ['linux', 'win'],
  ['win', 'android'],
  ['linux', 'android'],
  ['android', 'ios'],
  ['win', 'ios'],
  ['linux', 'ios'],
];
for (const [my, peer] of noSwap) {
  assert.strictEqual(P.keySwapNeeded(my, peer), false, `${my} with ${peer} must not swap`);
}

// Swap: exactly one side is a Mac.
const swap = [
  ['mac', 'win'],
  ['mac', 'linux'],
  ['mac', 'android'],
  ['mac', 'ios'],
  ['win', 'mac'],
  ['linux', 'mac'],
  ['android', 'mac'],
  ['ios', 'mac'],
];
for (const [my, peer] of swap) {
  assert.strictEqual(P.keySwapNeeded(my, peer), true, `${my} with ${peer} must swap`);
}

// Missing peer: a Mac assumes 'win', anything else assumes 'mac'.
assert.strictEqual(P.keySwapNeeded('mac'), true, 'mac with no peer must swap');
assert.strictEqual(P.keySwapNeeded('mac', ''), true, "mac with '' must swap");
assert.strictEqual(P.keySwapNeeded('mac', null), true, 'mac with null must swap');
assert.strictEqual(P.keySwapNeeded('win'), true, 'win with no peer must swap');
assert.strictEqual(P.keySwapNeeded('linux'), true, 'linux with no peer must swap');
assert.strictEqual(P.keySwapNeeded('android'), true, 'android with no peer must swap');
assert.strictEqual(P.keySwapNeeded('ios'), true, 'ios with no peer must swap');

console.log('key-swap: ok');

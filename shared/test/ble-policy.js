// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// blePolicy's contract: look only with no session and the window open, or in the reconnect window
// after settle; keep only while the session is the Bluetooth link; hold for RECONNECT_MS.
'use strict';
const assert = require('assert');
const { blePolicy, RECONNECT_MS, SETTLE_MS } = require('../blepolicy.js');

const NOW = 10 * RECONNECT_MS;
let now = NOW;
const realNow = Date.now;
Date.now = () => now;

function policy({ enabled = true, windowOpen = false, current = null, ended = 0 } = {}) {
  return blePolicy({
    enabled: () => enabled,
    windowOpen: () => windowOpen,
    current: () => current,
    ended,
  });
}

try {
  // No session, window open, long after the last session: looking, nothing to keep or hold.
  now = NOW;
  assert.deepStrictEqual(policy({ windowOpen: true, ended: NOW - RECONNECT_MS - 1 }), { look: true, keep: false, hold: false });

  // No session, window closed, long after the last session: nothing at all.
  assert.deepStrictEqual(policy({ ended: NOW - RECONNECT_MS - 1 }), { look: false, keep: false, hold: false });

  // No session, window closed, inside the reconnect window after settle: looking and holding.
  assert.deepStrictEqual(policy({ ended: NOW - SETTLE_MS }), { look: true, keep: false, hold: true });

  // The first SETTLE_MS after a session ends: no looking, but the links are held.
  assert.deepStrictEqual(policy({ windowOpen: true, ended: NOW - SETTLE_MS + 1 }), { look: false, keep: false, hold: true });

  // The reconnect window ends exactly at RECONNECT_MS.
  assert.deepStrictEqual(policy({ ended: NOW - RECONNECT_MS + 1 }), { look: true, keep: false, hold: true });
  assert.deepStrictEqual(policy({ ended: NOW - RECONNECT_MS }), { look: false, keep: false, hold: false });
  // … even with the window open, where look only needs the settle to have passed.
  assert.deepStrictEqual(policy({ windowOpen: true, ended: NOW - RECONNECT_MS }), { look: true, keep: false, hold: false });

  // A running session: keep only while that session is the Bluetooth link.
  assert.deepStrictEqual(policy({ current: { transport: 'ble' } }), { look: false, keep: true, hold: false });
  assert.deepStrictEqual(policy({ current: { transport: 'ip' }, windowOpen: true }), { look: false, keep: false, hold: false });
  assert.deepStrictEqual(policy({ current: { transport: 'ble' }, windowOpen: true, ended: NOW }), { look: false, keep: true, hold: false });

  // Bluetooth switched off: nothing is on, session or not.
  assert.deepStrictEqual(policy({ enabled: false, windowOpen: true }), { look: false, keep: false, hold: false });
  assert.deepStrictEqual(policy({ enabled: false, current: { transport: 'ble' } }), { look: false, keep: false, hold: false });
} finally {
  Date.now = realNow;
}

console.log('ble policy: ok');

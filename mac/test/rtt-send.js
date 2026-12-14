// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The ping time is sent alone: only a changed number goes, and the rtt handlers in
// mac/main.js never rebuild the whole state. Run: node --test mac/test/rtt-send.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { RttSend } = require('../rtt-send.js');

test('only a changed ping is sent', () => {
  const sent = [];
  const r = new RttSend((m) => sent.push(m));
  assert.equal(r.push(12, null), true);
  assert.deepEqual(sent, [{ id: '', client: 12, phone: null, lane: null }]);
  assert.equal(r.push(12, null), false, 'the same number again sends nothing');
  assert.equal(r.push(13, null), true);
  assert.equal(r.push(13, 40, 'phone-1'), true, 'the phone alone changed');
  assert.deepEqual(sent.at(-1), { id: 'phone-1', client: 13, phone: 40, lane: null });
  assert.equal(r.push(13, 40, 'phone-1', 3), true, 'the input lane alone changed');
  assert.equal(r.push(undefined, 40, 'phone-1', 3), true, 'an unknown ping still clears the old number');
  assert.deepEqual(sent.at(-1), { id: 'phone-1', client: null, phone: 40, lane: 3 });
  r.reset();
  assert.equal(r.push(null, 40, 'phone-1', 3), true, 'after reset the same numbers are sent once more');
});

test('the rtt handlers do not push the whole state', () => {
  const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
  assert.match(main, /peer\.on\('rtt', pushRtt\)/);
  assert.match(main, /server\.on\('rtt', \(ctx\) => \{[\s\S]*?pushRtt\(ctx\);/);
  assert.doesNotMatch(main, /on\('rtt', pushState\)/);
});

// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Tests for shared/kvm-edges.js: which device each screen edge leads to.
// Run with: node shared/test/kvm-edges.js
'use strict';

const assert = require('assert');
const E = require('../kvm-edges.js');

const none = { left: null, right: null, top: null, bottom: null };

// edgeForPeer
{
  const edges = { ...none, top: 'B', right: 'C' };
  assert.strictEqual(E.edgeForPeer(edges, 'B'), 'top');
  assert.strictEqual(E.edgeForPeer(edges, 'C'), 'right');
  assert.strictEqual(E.edgeForPeer(edges, 'Z'), null, 'unknown device: null');
  assert.strictEqual(E.edgeForPeer(edges, null), null);
  assert.strictEqual(E.edgeForPeer(null, 'B'), null);
}

console.log('kvm-edges: all checks passed');

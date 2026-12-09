// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tests for linux/system.js: loading the module where process.getuid is missing.
// Bug: SCOPED_DIR called process.getuid() at load, so requiring the module threw on macOS and
// Windows, where Node has no getuid. A missing getuid means uid 0, only for that path string; the
// setgid checks still call getuid() when a Linux user runs them.
// Run with: node --test linux/test/system-load.test.js
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');

const SYSTEM = require.resolve('../system.js');

function loadWithoutGetuid() {
  const had = Object.prototype.hasOwnProperty.call(process, 'getuid');
  const saved = process.getuid;
  delete process.getuid;
  if (typeof process.getuid === 'function') process.getuid = undefined; // a prototype-level getuid
  delete require.cache[SYSTEM];
  try {
    return require(SYSTEM);
  } finally {
    delete require.cache[SYSTEM];
    if (had) process.getuid = saved;
  }
}

test('requiring linux/system.js without process.getuid does not throw', () => {
  const sys = loadWithoutGetuid();
  assert.equal(typeof sys.fixInput, 'function');
  assert.equal(typeof sys.helperBin, 'function');
});

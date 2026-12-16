// TwinDesk (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The 3 s permission poll of the Multi-device main process (mac/mesh/main.js): it runs only while
// the window is visible and something is still missing, and it stops when the window is hidden or
// nothing is missing any more. It used to be one interval for the app's whole life that guarded its
// own body, so it woke every 3 s even with the window closed.
// Run with: node mac/mesh/test/perm-poll.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const pace = require('../../wake-pace.js');

// The real block of mac/mesh/main.js: the timer and what arms it.
function load() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const start = src.indexOf('  let permTimer = null;');
  const end = src.indexOf('  permArm();', start);
  assert.ok(start > 0 && end > start, 'the permission poll is in mac/mesh/main.js');
  const h = { timer: null, intervals: [], refreshes: 0, visible: true };
  const ctx = {
    wakePace: pace,
    state: { permissions: { screen: 'denied', accessibility: false, inputMonitoring: false } },
    win: { isDestroyed: () => false, isVisible: () => h.visible },
    refreshPermissions: () => h.refreshes++,
    setInterval(fn, ms) {
      const t = { fn, ms, cleared: false, unref() {} };
      h.intervals.push(t);
      return t;
    },
    clearInterval(t) { if (t) t.cleared = true; },
  };
  vm.runInNewContext(src.slice(start, end) + '\npermArm();\nglobalThis.__perm = { permArm, permTick, get timer() { return permTimer; } };', ctx);
  h.arm = ctx.__perm.permArm;
  h.tick = ctx.__perm.permTick;
  h.get = () => ctx.__perm.timer;
  h.setVisibility = (v) => { h.visible = v; };
  h.setPermissions = (p) => Object.assign(ctx.state.permissions, p);
  return h;
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('visible with something missing: one 3 s timer', () => {
  const h = load();
  assert.strictEqual(h.intervals.length, 1);
  assert.strictEqual(h.intervals[0].ms, 3000);
  h.arm();
  assert.strictEqual(h.intervals.length, 1, 'arming again starts no second');
});

test('a tick refreshes while something is still missing', () => {
  const h = load();
  h.tick();
  assert.strictEqual(h.refreshes, 1);
});

test('hidden: it stops, and a leftover tick refreshes nothing', () => {
  const h = load();
  h.setVisibility(false);
  h.arm();
  assert.strictEqual(h.get(), null);
  assert.strictEqual(h.intervals[0].cleared, true, 'the running timer is cleared');
  h.tick(); // a tick that was already queued
  assert.strictEqual(h.refreshes, 0);
  assert.strictEqual(h.get(), null);
});

test('everything granted: it stops', () => {
  const h = load();
  h.setPermissions({ screen: 'granted', accessibility: true, inputMonitoring: true });
  h.arm();
  assert.strictEqual(h.get(), null);
  assert.strictEqual(h.intervals[0].cleared, true);
});

test('shown again with something missing: it starts again', () => {
  const h = load();
  h.setVisibility(false);
  h.arm(); // cleared
  h.setVisibility(true);
  h.arm();
  assert.strictEqual(h.intervals.length, 2);
  assert.strictEqual(h.get(), h.intervals[1]);
});

test('refreshPermissions asks the poll to arm', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const start = src.indexOf('function refreshPermissions() {');
  const end = src.indexOf('// macOS owns privacy grants.', start);
  assert.ok(start > 0 && end > start);
  assert.match(src.slice(start, end), /\n  permArm\(\);\n\}/, 'the refresh re-arms the poll after it pushes the state');
});

(async () => {
  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`passed: ${name}`);
    } catch (e) {
      failed++;
      console.log(`FAILED: ${name}\n${e.stack || e}`);
    }
  }
  process.exit(failed ? 1 : 0);
})();

// TwinDesk (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The 5 s address check of the Multi-device main process (mac/mesh/main.js): an unchanged network
// spawns no /sbin/route and rebuilds no state. It used to do both every 5 seconds, all day, with no
// device connected.
// Run with: node mac/mesh/test/addr-timer.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// Exercise the production timer wiring with a fake clock.
function load(list) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const start = src.indexOf('  let addrKey =');
  const end = src.indexOf('\n});', start);
  assert.ok(start > 0 && end > start);
  const h = { list: list.slice(), routes: 0, pushes: 0, visible: true, timers: new Map() };
  const context = {
    wakePace: require('../../wake-pace'), win: {}, controlWatch: { watching: () => h.visible },
    settingsWin: null, state: { permissions: { screen: 'granted', accessibility: true } },
    refreshPermissions() {}, refreshBlePace() {},
    interfaces: () => h.list,
    readDefaultIf: () => h.routes++,
    pushState: () => h.pushes++,
    setInterval(fn, ms) {
      assert.ok(!h.timers.has(ms));
      h.timers.set(ms, fn);
      return { ms, unref() {} };
    },
    clearInterval(timer) { if (timer) h.timers.delete(timer.ms); },
  };
  vm.runInNewContext(src.slice(start, end), context);
  assert.ok(h.timers.has(5000));
  h.routes = h.pushes = 0;
  h.set = (next) => { h.list = next; h.timers.get(5000)(); };
  h.context = context;
  return h;
}

const A = [{ name: 'en0', address: '192.168.1.10' }, { name: 'lo0', address: '127.0.0.1' }];
const B = [...A, { name: 'en7', address: '10.0.0.2' }]; // a cable or another network

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('an unchanged network: no route process, no state push', () => {
  const h = load(A);
  for (let i = 0; i < 12; i++) h.set(A); // a minute
  assert.deepStrictEqual([h.routes, h.pushes], [0, 0]);
});

test('a changed network: one route read and one push, then quiet again', () => {
  const h = load(A);
  h.set(B);
  assert.deepStrictEqual([h.routes, h.pushes], [1, 1]);
  h.set(B);
  h.set(B);
  assert.deepStrictEqual([h.routes, h.pushes], [1, 1]);
  h.set(A); // unplugged
  assert.deepStrictEqual([h.routes, h.pushes], [2, 2]);
});

test('timers stop while hidden and catch up on return', () => {
  const h = load(A);
  h.set(A);
  assert.deepStrictEqual([h.routes, h.pushes], [0, 0]);
  assert.ok(!h.timers.has(3000));
  h.context.state.permissions.accessibility = false;
  h.context.armPermissions();
  assert.ok(h.timers.has(3000));
  h.visible = false;
  h.context.onWatchEdge();
  assert.strictEqual(h.timers.size, 0);
  h.list = B;
  h.visible = true;
  h.context.onWatchEdge();
  assert.deepStrictEqual([h.routes, h.pushes], [1, 1]);
  assert.strictEqual(h.timers.size, 2);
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

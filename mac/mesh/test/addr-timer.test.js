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

// The real block of mac/mesh/main.js: readDefaultIf(); then the interval.
function load(list) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const end = src.indexOf('}, 5000);');
  const start = src.lastIndexOf('\n  readDefaultIf();', end);
  assert.ok(start > 0 && end > start, 'the address interval is in mac/mesh/main.js');
  const h = { list: list.slice(), routes: 0, pushes: 0, tick: null };
  vm.runInNewContext(src.slice(start, end + '}, 5000);'.length), {
    interfaces: () => h.list,
    readDefaultIf: () => h.routes++,
    pushState: () => h.pushes++,
    setInterval: (fn, ms) => { assert.strictEqual(ms, 5000); h.tick = fn; return 1; },
  });
  assert.ok(h.tick, 'a 5 s interval is scheduled');
  h.routes = 0; // the one read at start is not the interval's
  h.set = (next) => { h.list = next; h.tick(); };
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

test('the list at start is the baseline, not a change', () => {
  const h = load(A);
  h.set(A);
  assert.deepStrictEqual([h.routes, h.pushes], [0, 0]);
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

// TwinDesk (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The 15 s repaint of the Multi-device window (relative times) paints nothing while the window is
// hidden: the window is hidden, not destroyed, when it is closed, so it used to redraw its whole
// page four times a minute for the rest of the day. Coming back paints once at once.
// Run with: node mac/mesh/test/ui-start-repaint.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// The real block of mac/mesh/ui-start.js: the interval and the visibility listener after it.
function load() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'ui-start.js'), 'utf8');
  const start = src.indexOf('// Relative times');
  const end = src.indexOf('api.getState()', start);
  const render = src.slice(src.indexOf('  function render(s)'), src.indexOf("  $('pair-allow').onclick"));
  assert.ok(start > 0 && end > start, 'the repaint block is in ui-start.js');
  const listeners = {};
  let tick = null;
  const painted = [];
  const document = {
    visibilityState: 'visible',
    addEventListener: (type, fn) => { listeners[type] = fn; },
  };
  const UI = { state: null, look() {}, names() {}, setup: { render: () => false } };
  document.body = { classList: { toggle() {} } };
  const api = {
    pageVisible: (v) => reports.push(v),
    onState(fn) { this.publish = fn; },
    onRtt(fn) { this.ping = fn; },
  };
  const reports = [];
  const current = { def: { id: 'overview' } };
  vm.runInNewContext(render + src.slice(start, end), {
    document,
    UI,
    current,
    api, linked() {}, selectionChanged() {}, renderSidebar() {}, renderBanner() {}, renderNet() {},
    renderPage: (page, state) => painted.push([page, state]),
    setInterval: (fn, ms) => { assert.strictEqual(ms, 15000); tick = fn; return 1; },
  });
  assert.ok(tick, 'a 15 s repaint is scheduled');
  const show = (state) => { document.visibilityState = state; if (listeners.visibilitychange) listeners.visibilitychange(); };
  UI.state = { peers: [] };
  return { tick, painted, show, document, UI, reports, api };
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('hidden, the 15 s tick paints nothing', () => {
  const h = load();
  h.document.visibilityState = 'hidden';
  h.tick();
  assert.deepStrictEqual(h.painted, [], 'no paint while hidden');
});

test('visible, it paints the page with the state it has', () => {
  const h = load();
  h.tick();
  assert.strictEqual(h.painted.length, 1);
  assert.strictEqual(h.painted[0][1], h.UI.state);
});

test('shown again, it paints once at once; hidden again, it stops', () => {
  const h = load();
  h.show('hidden');
  h.tick();
  const latest = { peers: [{ id: 'new', rtt: 10 }] };
  h.api.publish(latest);
  h.api.ping({ id: 'new', client: 50 });
  assert.strictEqual(latest.peers[0].rtt, 10);
  assert.strictEqual(h.painted.length, 0);
  h.show('visible');
  assert.deepStrictEqual(h.reports, [true, false, true]);
  assert.strictEqual(h.painted[0][1], latest);
  assert.strictEqual(h.painted.length, 1, 'one catch-up paint');
  h.show('hidden');
  assert.strictEqual(h.painted.length, 1, 'hiding paints nothing');
  h.tick();
  assert.strictEqual(h.painted.length, 1, 'and the tick stays quiet');
});

test('no state or no page: nothing to paint', () => {
  const h = load();
  h.UI.state = null;
  h.tick();
  h.show('visible');
  assert.deepStrictEqual(h.painted, []);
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

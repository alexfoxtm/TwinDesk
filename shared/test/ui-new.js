// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The New pill lives on a control inside a page, never on a sidebar row (#263 1.9): a sidebar
// badge shows a count or status, not marketing. The script keeps UI.newPill and UI.withNew.
// Run with: node shared/test/ui-new.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '../..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'shared/ui-new.js'), 'utf8');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const isPill = (n) => String(n && n.className).split(/\s+/).includes('new-pill');

// A page shell with a real sidebar shape: one .nav-item per page, its .label, and whatever the
// script appends to it. The script runs in its own context; nothing here is a real browser.
function load() {
  const timers = [];
  const storage = new Map();

  const node = (tag, props = {}) => {
    const n = {
      tag, className: props.class || '', textContent: props.text || '', children: [], removed: false,
      append(...cs) { this.children.push(...cs); },
      remove() { this.removed = true; },
    };
    return n;
  };

  const pillOf = (parent) => parent.children.find(isPill) || null;

  const navItems = ['activity', 'files', 'media'].map((base) => {
    const label = node('span', { class: 'label' });
    const item = {
      dataset: { base }, children: [], label,
      append(...cs) { this.children.push(...cs); },
      querySelector(sel) {
        if (sel === '.label') return label;
        if (sel === '.new-pill') return pillOf(this);
        if (sel === '.nav-item[data-base]') return this;
        return null;
      },
      closest() { return nav; },
    };
    label.after = (n) => item.children.push(n);
    return item;
  });
  const nav = { observed: 0, observe() { this.observed++; } };

  const UI = { el: node };

  const document = {
    readyState: 'complete',
    querySelectorAll: (sel) => (sel === '.nav-item[data-base]' ? navItems : []),
    querySelector: (sel) => (sel === '.nav-item' ? navItems[0] : sel === 'nav' ? nav : null),
    getElementById: () => null,
    addEventListener() {},
  };

  class MutationObserver {
    constructor(fn) { this.fn = fn; }
    observe(target) { target.observed++; }
  }

  vm.runInNewContext(SOURCE, {
    UI, document, MutationObserver, CSS: { escape: (s) => s },
    window: {}, localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    setTimeout: (fn) => timers.push(fn),
  });
  while (timers.length) timers.shift()();
  return { UI, navItems, storage };
}

test('no New pill is put on a sidebar row', () => {
  const { navItems } = load();
  for (const item of navItems) {
    assert.strictEqual(item.children.find(isPill) || null, null, `a pill was added to the ${item.dataset.base} row`);
  }
});

test('UI.newPill still gives a pill for a known feature and nothing for an unknown one', () => {
  const { UI } = load();
  const pill = UI.newPill('activity');
  assert.ok(pill, 'a known unseen feature has a pill');
  assert.ok(isPill(pill));
  assert.strictEqual(UI.newPill('not-a-feature'), null);
});

test('UI.withNew puts the pill on the control and drops it once used', () => {
  const { UI, storage } = load();
  const click = [];
  const button = { children: [], append(...cs) { this.children.push(...cs); }, addEventListener(type, fn) { if (type === 'click') click.push(fn); } };
  UI.withNew(button, 'activity');
  const pill = button.children.find(isPill);
  assert.ok(pill, 'the control carries the pill');
  for (const fn of click) fn();
  assert.ok(pill.removed, 'using the control removes its pill');
  assert.ok(String(storage.get('td.new.seen')).includes('activity'), 'what was used is remembered');
  assert.strictEqual(UI.newPill('activity'), null);
});

let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); console.log(`ok - ${name}`); } catch (e) { failed++; console.log(`not ok - ${name}\n  ${e.message}`); }
}
process.exit(failed ? 1 : 0);

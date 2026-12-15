// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Search keyboard navigation: ↑/↓ over a large result list keep the rendered result nodes
// and the input's focus, and each move rewrites only the rows whose selection changes.
// Run: node shared/test/search-keyboard.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '../..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'shared/ui-search.js'), 'utf8');

// A small DOM good enough for the search dialog. Attribute writes, class changes, scrolls and
// focus calls are recorded on every call, as a browser's MutationObserver records them even when
// the value does not change and as focus can leave and come back within one key press.
function harness() {
  const doc = { activeElement: null, body: null };
  const stats = {
    replacements: 0, rowAttrs: 0, rowClassChanges: 0, scrolls: 0,
    scrolled: [], focusCalls: [],
  };
  const el = (tag, props = {}, children = []) => {
    const classes = new Set();
    const node = {
      tag, parent: null, children: [], attrs: {}, listeners: {}, dataset: {},
      hidden: false, disabled: false, textContent: '', value: '',
      classList: {
        has(name) { return classes.has(name); },
        add(name) { if (!classes.has(name)) { classes.add(name); if (tag === 'li') stats.rowClassChanges++; } },
        remove(name) { if (classes.delete(name) && tag === 'li') stats.rowClassChanges++; },
        toggle(name, force) {
          const want = force === undefined ? !classes.has(name) : !!force;
          if (want === classes.has(name)) return;
          if (want) this.add(name); else this.remove(name);
        },
      },
      get isConnected() {
        for (let n = this; n; n = n.parent) if (n === doc.body) return true;
        return false;
      },
      setAttribute(key, value) { this.attrs[key] = value; if (tag === 'li') stats.rowAttrs++; },
      removeAttribute(key) { delete this.attrs[key]; },
      addEventListener(type, fn) { this.listeners[type] = fn; },
      append(...nodes) { for (const n of nodes) { n.parent = this; this.children.push(n); } },
      replaceChildren(...nodes) { stats.replacements++; this.children = []; this.append(...nodes); },
      contains(other) {
        for (let n = other; n; n = n.parent) if (n === this) return true;
        return false;
      },
      remove() {
        if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      },
      focus() { stats.focusCalls.push(this); if (this.isConnected && !this.disabled) doc.activeElement = this; },
      select() {},
      scrollIntoView() { stats.scrolls++; stats.scrolled.push(this); },
      closest() { return null; },
      querySelector() { return null; },
    };
    for (const [k, v] of Object.entries(props)) {
      if (k === 'attrs') for (const [a, av] of Object.entries(v)) node.setAttribute(a, av);
      else node[k] = v;
    }
    for (const c of [].concat(children)) if (c != null && c !== false) node.append(c);
    return node;
  };

  doc.body = el('body');
  doc.activeElement = doc.body;
  doc.getElementById = (id) => (id === 'pages' ? { hidden: false } : null);
  doc.querySelectorAll = () => [];
  doc.querySelector = () => null;

  // A large catalog: the dialog caps what it renders, so a move's cost must not follow this.
  const catalog = Array.from({ length: 5000 }, (_, i) => ({ t: `Feature ${i}`, k: `feature ${i}`, id: 'general' }));
  const UI = {
    tabs: [{ id: 'general' }], baseOf: (d) => d.id, pageEl: () => null,
    el, icon: () => el('i'), go() {}, ensureAllBuilt() {},
  };
  vm.runInNewContext(SOURCE, {
    UI,
    I18n: { t: (s) => s },
    document: doc,
    navigator: { platform: 'MacIntel' },
    setTimeout: (fn) => fn(),
    window: {
      TDSearch: { forApp: () => [], match: () => catalog },
      addEventListener() {},
      matchMedia: () => ({ matches: true }),
    },
  });
  const overlay = () => doc.body.children.find((n) => n.class === 'arrange-overlay search-overlay');
  const input = () => overlay().children[0].children.at(-1).children.at(-1); // pop > bar > input
  const list = () => overlay().children[0].children[0]; // pop > list
  return {
    doc, stats, input, list, open: () => UI.search(),
    type: (text) => { input().value = text; input().listeners.input(); },
    key: (key) => input().listeners.keydown({ key, isComposing: false, preventDefault() {}, stopPropagation() {} }),
  };
}

test('every move keeps the expected row, the input focus and one scroll, and writes only the two rows that change', () => {
  const h = harness();
  h.open();
  h.type('feature');
  const N = 12;
  assert.equal(h.list().children.length, N, 'the dialog caps the rendered results');
  assert.equal(h.doc.activeElement, h.input(), 'the input holds focus while searching');

  let rows = h.list().children;
  let at = 0;

  // The state a draw leaves: every option carries aria-selected, exactly the first is true.
  const assertDrawn = (step) => {
    const now = h.list().children;
    assert.equal(now.filter((n) => n.attrs['aria-selected'] === 'true').length, 1, `${step}: one row is selected`);
    assert.equal(now.filter((n) => n.attrs['aria-selected'] === 'false').length, N - 1, `${step}: every other row is aria-selected=false`);
    assert.equal(now.filter((n) => !('aria-selected' in n.attrs)).length, 0, `${step}: no row is left without aria-selected`);
    assert.equal(now[0].attrs['aria-selected'], 'true', `${step}: the first row is selected`);
    assert.equal(h.input().attrs['aria-activedescendant'], now[0].id, `${step}: the input points at the first row`);
    assert.ok(now[0].classList.has('on'), `${step}: the first row is marked`);
    assert.equal(now.filter((n) => n.classList.has('on')).length, 1, `${step}: only the first row is marked`);
  };
  assertDrawn('initial');

  // One key press, checked in full: the expected row, focus, writes, and scroll target.
  const press = (key, expected) => {
    h.stats.rowAttrs = 0;
    h.stats.rowClassChanges = 0;
    h.stats.scrolled.length = 0;
    h.stats.focusCalls.length = 0;
    h.key(key);
    const now = h.list().children;
    const step = `${key} to ${expected}`;
    assert.equal(now, rows, `${step}: the result DOM is kept`);
    assert.equal(h.doc.activeElement, h.input(), `${step}: the input holds focus`);
    assert.equal(h.stats.focusCalls.length, 0, `${step}: no element is focused, not even briefly`);
    assert.equal(now.filter((n) => n.attrs['aria-selected'] === 'true').length, 1, `${step}: one row is selected`);
    assert.equal(now[expected].attrs['aria-selected'], 'true', `${step}: row ${expected} is selected, not another`);
    assert.equal(h.input().attrs['aria-activedescendant'], now[expected].id, `${step}: the input points at row ${expected}`);
    assert.ok(now[expected].classList.has('on'), `${step}: row ${expected} is marked`);
    assert.equal(now.filter((n) => n.classList.has('on')).length, 1, `${step}: only row ${expected} is marked`);
    assert.ok(h.stats.rowAttrs <= 2, `${step}: aria-selected writes ${h.stats.rowAttrs}, expected at most 2`);
    assert.ok(h.stats.rowClassChanges <= 2, `${step}: class changes ${h.stats.rowClassChanges}, expected at most 2`);
    assert.equal(h.stats.scrolled.length, 1, `${step}: the selected row is scrolled into view once`);
    assert.equal(h.stats.scrolled[0], now[expected], `${step}: the scroll target is row ${expected}`);
  };

  const replacements = h.stats.replacements;
  // ↓ walks forward and wraps; each press is checked, so a ↓ that moves back fails at once.
  for (let i = 0; i < 100; i++) { at = (at + 1) % N; press('ArrowDown', at); }
  // ↑ walks back and wraps; a ↑ that moves down fails at the first one (it would go to at + 2).
  for (let i = 0; i < 100; i++) { at = (at - 1 + N) % N; press('ArrowUp', at); }
  assert.equal(at, 0, '100 ↓ then 100 ↑ return to the first row');
  assert.equal(h.stats.replacements, replacements, 'no move replaces the result DOM');

  // A redraw replaces the rows and starts again from the first, every option unselected first.
  h.type('feature');
  assert.notEqual(h.list().children, rows, 'a redraw replaces the rows');
  rows = h.list().children;
  at = 0;
  assertDrawn('redraw');
  // ↑ from the first row wraps to the last, with the same two-write budget.
  at = N - 1;
  press('ArrowUp', at);
});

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

// A small DOM good enough for the search dialog. Attribute writes are counted on every call,
// as a browser's MutationObserver records them even when the value does not change.
function harness() {
  const doc = { activeElement: null, body: null };
  const stats = { replacements: 0, rowAttrs: 0, rowClassChanges: 0, scrolls: 0 };
  const el = (tag, props = {}, children = []) => {
    const classes = new Set();
    const node = {
      tag, parent: null, children: [], attrs: {}, listeners: {}, dataset: {},
      hidden: false, disabled: false, textContent: '', value: '',
      classList: {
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
      focus() { if (this.isConnected && !this.disabled) doc.activeElement = this; },
      select() {},
      scrollIntoView() { stats.scrolls++; },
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

test('a move keeps the rendered nodes and the input focus, and rewrites only the two rows that change', () => {
  const h = harness();
  h.open();
  h.type('feature');
  assert.equal(h.list().children.length, 12, 'the dialog caps the rendered results');
  assert.equal(h.doc.activeElement, h.input(), 'the input holds focus while searching');

  const rows = [...h.list().children];
  const replacements = h.stats.replacements;
  h.stats.rowAttrs = 0;
  h.stats.rowClassChanges = 0;
  h.stats.scrolls = 0;
  const MOVES = 100;
  for (let i = 0; i < MOVES; i++) h.key('ArrowDown');
  for (let i = 0; i < MOVES; i++) h.key('ArrowUp');

  assert.equal(h.stats.replacements, replacements, 'a move does not replace the result DOM');
  assert.deepEqual(h.list().children, rows, 'the rendered rows are the same nodes');
  assert.equal(h.doc.activeElement, h.input(), 'a move does not move focus off the input');
  assert.equal(h.list().children.filter((n) => n.attrs['aria-selected'] === 'true').length, 1, 'one row is selected');
  assert.equal(h.list().children.filter((n) => n.attrs['aria-selected'] === 'false').length, 11, 'the others are not');
  assert.equal(h.input().attrs['aria-activedescendant'], h.list().children.find((n) => n.attrs['aria-selected'] === 'true').id,
    'the input points at the selected row');
  // Two rows change per move. A full pass over the list writes every row (12) each time.
  assert.ok(h.stats.rowAttrs <= 2 * 2 * MOVES, `aria-selected writes: ${h.stats.rowAttrs}, expected at most ${2 * 2 * MOVES}`);
  assert.ok(h.stats.rowClassChanges <= 2 * 2 * MOVES, `class changes: ${h.stats.rowClassChanges}, expected at most ${2 * 2 * MOVES}`);
  assert.equal(h.stats.scrolls, 2 * MOVES, 'each move scrolls the selected row into view');
});

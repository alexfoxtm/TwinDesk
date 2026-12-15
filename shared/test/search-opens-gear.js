// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Search: a setting found inside a page's settings (the gear) opens them first, so the lit row is
// visible; a setting that is already shown, or outside any settings, is left as it is.
// Run: node shared/test/search-opens-gear.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '../..');

function el(tag, props = {}, children = []) {
  const node = {
    tag, children: [], attrs: {}, listeners: {}, hidden: false, textContent: '', value: '',
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute(key, value) { this.attrs[key] = value; },
    removeAttribute(key) { delete this.attrs[key]; },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    remove() { this.removed = true; },
    focus() {}, select() {}, scrollIntoView() {},
  };
  Object.assign(node, props);
  node.children = children.filter(Boolean);
  return node;
}

// One search over a page 'x' whose one row ('Battery alerts') lives in a settings view.
// The row has the real parent chain (row -> settings -> page): ui-search.js walks it and skips a
// row hidden under the settings, so a closed gear's rows are never offered. `closeBeforePick`
// hides the settings after the results are drawn, the one way a found row meets a closed gear.
function search({ settingsHidden = true, inSettings = true, closeBeforePick = false } = {}) {
  const opened = [];
  const went = [];
  const queued = [];
  const settings = { hidden: settingsHidden, parentElement: null, open() { opened.push('open'); } };
  const row = {
    dataset: {}, parentElement: null, hidden: false,
    closest: (sel) => (inSettings && sel === '.feed-settings, .gear-settings' ? settings : null),
    querySelector: (sel) => (sel === ':scope > .text > .label' ? { textContent: 'Battery alerts' }
      : sel === ':scope > .text > .hint' ? { hidden: true, textContent: '' } : null),
    scrollIntoView() {}, classList: { add() {}, remove() {} },
  };
  const pageX = { querySelectorAll: (sel) => (sel === '.row' ? [row] : []) };
  row.parentElement = inSettings ? settings : pageX;
  settings.parentElement = pageX;
  const navItem = { dataset: { base: 'x' }, querySelector: () => ({ textContent: 'Page X' }), closest: () => null };
  let tab;
  const UI = {
    tabs: [], baseOf: (d) => d.id, pageEl: (id) => (id === 'x' ? pageX : null),
    el, icon: () => el('i'), go: (id) => went.push(id),
    tab(def) { tab = def; },
  };
  const document = {
    activeElement: null, body: el('body'),
    getElementById: (id) => (id === 'pages' ? { hidden: false } : null),
    querySelectorAll: (sel) => (sel.startsWith('#nav') ? [navItem] : []),
    querySelector: () => null, // no shell button here: closing has nothing to fall back to
  };
  const S = { forApp: () => [], match: (q, all, label) => all.filter((e) => label(e).toLowerCase().includes(q.toLowerCase())) };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'shared/ui-search.js'), 'utf8'), {
    UI, I18n: { t: (s) => s }, document, navigator: { platform: 'MacIntel' }, setTimeout: (fn) => queued.push(fn),
    window: { TDSearch: S, addEventListener() {}, matchMedia: () => ({ matches: true }) },
  });
  UI.search();
  const pop = document.body.children[0].children[0]; // overlay > pop
  const list = pop.children[0];
  const box = pop.children.at(-1).children.at(-1); // bar > input
  box.value = 'battery';
  box.listeners.input();
  const results = list.children;
  if (closeBeforePick) settings.hidden = true;
  if (results[0]) results[0].onclick();
  for (const fn of queued.splice(0)) fn();
  return { opened, went, results };
}

test('a setting in a closed gear is skipped, not offered', () => {
  const { results } = search({ settingsHidden: true });
  assert.equal(results.length, 0, 'the row hidden under the settings is not a result');
});

test('a setting whose gear closes before the pick reopens it', () => {
  const { opened, went } = search({ settingsHidden: false, closeBeforePick: true });
  assert.deepEqual(went, ['x']);
  assert.deepEqual(opened, ['open']);
});

test('a setting already shown does not reopen the settings', () => {
  assert.deepEqual(search({ settingsHidden: false }).opened, []);
});

test('a setting outside any settings is left alone', () => {
  assert.deepEqual(search({ inSettings: false }).opened, []);
});

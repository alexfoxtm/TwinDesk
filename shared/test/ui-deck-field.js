// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/ui-deck.js's field(label, control, hint): a control that is itself an input, select or
// textarea is named by the visible (translated) field label, unless it already has an explicit
// name; a compound control (a slider row, a colour row, buttons and a path) is left alone.
// And its tile buttons: aria-pressed says whether the tile is the selected one, in step with its
// selected class from the first draw and after every selection change.
// Run with: node shared/test/ui-deck-field.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const M = require('../deck-model.js');
const C = require('../deck-catalog.js');

const filename = require.resolve('../ui-deck.js');
const source = fs.readFileSync(filename, 'utf8');

// A synthetic DOM: the handful of node methods ui-deck.js and its fake UI kit use.
function makeNode(tag, props = {}, children = []) {
  const style = { setProperty() {}, removeProperty() {} };
  const n = {
    tag, className: '', textContent: '', value: '', hidden: false, disabled: false,
    attrs: {}, children: [], dataset: {}, style,
    append(...items) { this.children.push(...items.filter((x) => x != null && x !== false)); },
    prepend(...items) { this.children.unshift(...items); },
    replaceChildren(...items) { this.children = items.filter((x) => x != null && x !== false); },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener() {}, removeEventListener() {},
    focus() {}, remove() {},
    contains(x) {
      if (x == null) return false;
      if (x === this) return true;
      return this.children.some((c) => c && c.contains && c.contains(x));
    },
    matches(sel) { return String(sel).split(',').map((s) => s.trim()).includes(this.tag); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getClientRects() { return []; },
    getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; },
    get firstChild() { return this.children[0]; },
    classList: {
      add(c) { if (!n.className.split(/\s+/).includes(c)) n.className = `${n.className} ${c}`.trim(); },
      remove(c) { n.className = n.className.split(/\s+/).filter((x) => x && x !== c).join(' '); },
      contains(c) { return n.className.split(/\s+/).includes(c); },
      toggle(c, on) { if (on === undefined ? !this.contains(c) : on) this.add(c); else this.remove(c); },
    },
  };
  Object.assign(n, props);
  if (props.attrs) n.attrs = { ...props.attrs };
  n.children = [...children].filter((x) => x != null && x !== false);
  return n;
}

const el = (tag, props = {}, children = []) => {
  const p = { ...props };
  if (p.class) { p.className = p.class; delete p.class; }
  if (p.text != null) { p.textContent = p.text; delete p.text; }
  return makeNode(tag, p, children);
};

const flat = (n) => [n, ...(n.children || []).filter((c) => c && c.children).flatMap(flat)];
const hasClass = (n, c) => String(n.className).split(/\s+/).includes(c);

// The app's own I18n is a global; the label text the field shows is already translated.
const I18n = { t: (text, vars) => `⟨${String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m))}⟩` };

function mount({ selectAttrs } = {}) {
  const tabs = [];
  const document = {
    head: makeNode('head'), body: makeNode('body'), activeElement: null, hidden: false,
    createElement: (tag) => makeNode(tag),
    addEventListener() {}, removeEventListener() {},
  };
  const window = {
    DeckModel: M, DeckCatalog: C, DeckIcons: { svg: () => makeNode('svg') },
    I18n, innerWidth: 1400,
    addEventListener() {}, removeEventListener() {}, confirm: () => true,
  };
  const UI = {
    el,
    api: {
      deckSave() {}, deckPick: async () => null, deckRun: async () => ({ ok: true }),
      deckState: async () => ({}), deckApps: async () => [],
      deckGitHub: async () => ({ hasToken: false }), deckObs: async () => null, deckSetObs: async () => ({}),
    },
    tab: (def) => tabs.push(def),
    button: (label) => el('button', { text: label }),
    card: (title, children = []) => el('div', { class: 'card' }, children),
    row: (label, hint, controls = []) => el('div', { class: 'row' }, controls),
    segmented: () => ({ el: el('div', { class: 'seg' }), set() {} }),
    select: () => {
      const n = makeNode('select');
      if (selectAttrs) Object.assign(n.attrs, selectAttrs);
      return { el: n, options() {}, set(v) { n.value = String(v); } };
    },
    slider: () => ({ el: el('div', { class: 'slider' }), set() {} }),
    switch: () => ({ el: el('input', { type: 'checkbox' }), set() {}, disable() {} }),
  };
  const context = {
    UI, window, document, I18n, navigator: { platform: 'MacIntel' },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
  };
  vm.runInNewContext(source, context, { filename });
  assert.equal(tabs.length, 1, 'the Deck page is registered once');
  const body = el('main');
  const render = tabs[0].build(body);
  return { body, render };
}

const state = (layout) => ({ deck: { layout, can: [], caps: {}, platform: 'mac', surface: ['Pixel'] } });

const fields = (body) => flat(body).filter((n) => hasClass(n, 'deck-field'));
const fieldFor = (body, label) => fields(body).find((f) => f.children[0] && f.children[0].textContent === label);
const controlOf = (field) => field.children[1];

test('a direct input, select and textarea are named by the visible field label', () => {
  const { body, render } = mount();
  render(state(M.starter()));
  for (const f of fields(body)) {
    if (f.children[0].textContent !== '⟨Name⟩') continue;
    assert.equal(controlOf(f).tag, 'input');
    assert.equal(controlOf(f).attrs['aria-label'], '⟨Name⟩', 'the page and space Name inputs');
  }
  const rows = fieldFor(body, '⟨Rows⟩');
  assert.ok(rows, 'the landscape grid shows Rows');
  assert.equal(controlOf(rows).tag, 'select');
  assert.equal(controlOf(rows).attrs['aria-label'], '⟨Rows⟩', 'the select is named by the row label');

  const layout = M.normalize({ spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', tiles: [
    { id: 'txt', x: 0, y: 0, action: { k: 'text', text: 'hi' } },
  ] }] }] });
  render(state(layout));
  const tile = flat(body).find((n) => hasClass(n, 'deck-tile') && n.attrs.role === 'button');
  assert.ok(tile, 'the text tile is drawn');
  tile.onclick();
  const text = fieldFor(body, '⟨Text⟩');
  assert.ok(text, 'the selected tile shows its Text field');
  assert.equal(controlOf(text).tag, 'textarea');
  assert.equal(controlOf(text).attrs['aria-label'], '⟨Text⟩', 'the textarea is named by the row label');
});

test('a compound control is not named, and an explicit name is kept', () => {
  const { body, render } = mount();
  const layout = M.normalize({ spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', tiles: [
    { id: 'one', x: 0, y: 0, action: { k: 'keys', combo: 'Mod+KeyC' } },
  ] }] }] });
  render(state(layout));
  const tile = flat(body).find((n) => hasClass(n, 'deck-tile') && n.attrs.role === 'button');
  tile.onclick();
  const colour = fieldFor(body, '⟨Colour⟩');
  assert.ok(colour, 'the selected tile shows its Colour field');
  assert.equal(controlOf(colour).tag, 'div');
  assert.equal(controlOf(colour).getAttribute('aria-label'), null, 'a compound control is left alone');
  const shortcut = fieldFor(body, '⟨Shortcut⟩');
  assert.ok(shortcut, 'the keys action shows its Shortcut field');
  assert.equal(controlOf(shortcut).tag, 'div');
  assert.equal(controlOf(shortcut).getAttribute('aria-label'), null, 'its wrapper is left alone');

  const explicit = mount({ selectAttrs: { 'aria-label': 'Kept name' } });
  explicit.render(state(M.starter()));
  const kept = fieldFor(explicit.body, '⟨Rows⟩');
  assert.ok(kept);
  assert.equal(controlOf(kept).attrs['aria-label'], 'Kept name', 'an explicit name is not overwritten');
});

test('a tile says whether it is the selected one, in step with its selected class', () => {
  const { body, render } = mount();
  const layout = M.normalize({ spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', tiles: [
    { id: 'one', x: 0, y: 0, label: 'One', action: { k: 'sys', what: 'lock' } },
    { id: 'two', x: 1, y: 0, label: 'Two', action: { k: 'sys', what: 'lock' } },
  ] }] }] });
  render(state(layout));
  // Each draw makes new tile nodes, so they are looked up again every time.
  const tiles = () => flat(body).filter((n) => hasClass(n, 'deck-tile') && n.attrs.role === 'button');
  const tile = (label) => tiles().find((n) => n.attrs['aria-label'] === label);
  const pressed = () => Object.fromEntries(tiles().map((n) => [n.attrs['aria-label'], n.attrs['aria-pressed']]));
  // The pressed state and the selected class always say the same thing.
  const inStep = () => {
    for (const n of tiles()) assert.equal(n.attrs['aria-pressed'], String(hasClass(n, 'selected')), `${n.attrs['aria-label']}: pressed matches selected`);
  };
  assert.deepEqual(Object.keys(pressed()), ['One', 'Two'], 'both tiles are drawn');
  inStep();
  assert.deepEqual(pressed(), { One: 'false', Two: 'false' }, 'nothing is selected at first');

  tile('One').onclick();
  inStep();
  assert.deepEqual(pressed(), { One: 'true', Two: 'false' }, 'the picked tile is pressed');

  tile('Two').onclick();
  inStep();
  assert.deepEqual(pressed(), { One: 'false', Two: 'true' }, 'the pressed state moves with the selection');

  // A key that removes the selected tile clears the selection, and the pressed state with it.
  tile('Two').onkeydown({ key: 'Delete', preventDefault() {} });
  inStep();
  assert.deepEqual(pressed(), { One: 'false' }, 'the remaining tile is not pressed');
});

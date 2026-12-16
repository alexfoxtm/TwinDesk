// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/ui-deck.js's field(label, control, hint): a control that is itself an input, select or
// textarea is named by the visible (translated) field label, unless it already has an explicit
// name; a compound control (a slider row, a colour row, buttons and a path) is left alone.
// Its tile buttons: aria-pressed says whether the tile is the selected one, in step with its
// selected class from the first draw and after every selection change.
// And its size radios: one tab stop (the checked size, else the first usable one), arrow keys
// moving through the usable sizes only, and the focus kept across the redraw a pick causes.
// Run with: node shared/test/ui-deck-field.js
// DECK_SRC points it at another ui-deck.js (a receipt against an older one: the checkout one otherwise).
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const M = require('../deck-model.js');
const C = require('../deck-catalog.js');

const filename = process.env.DECK_SRC ? path.resolve(process.env.DECK_SRC) : require.resolve('../ui-deck.js');
const source = fs.readFileSync(filename, 'utf8');

// A synthetic DOM: the handful of node methods ui-deck.js and its fake UI kit use, plus the
// focus a redraw loses when it detaches the focused node (a browser drops it to the body).
function makeNode(tag, props = {}, children = [], doc = () => null) {
  const style = { setProperty() {}, removeProperty() {} };
  const n = {
    tag, className: '', textContent: '', value: '', hidden: false, disabled: false,
    attrs: {}, children: [], dataset: {}, style,
    append(...items) { this.children.push(...items.filter((x) => x != null && x !== false)); },
    prepend(...items) { this.children.unshift(...items); },
    replaceChildren(...items) {
      const d = doc();
      if (d && d.activeElement && d.body && this.children.some((c) => c && c.contains && c.contains(d.activeElement))) d.activeElement = d.body;
      this.children = items.filter((x) => x != null && x !== false);
    },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener() {}, removeEventListener() {},
    focus() { if (n.disabled) return; const d = doc(); if (d) d.activeElement = n; },
    remove() {},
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
  const timers = []; // every setTimeout the page queues, so a test can see a save waiting
  let document = null;
  const doc = () => document;
  document = {
    head: makeNode('head', {}, [], doc), body: makeNode('body', {}, [], doc), activeElement: null, hidden: false,
    createElement: (tag) => makeNode(tag, {}, [], doc),
    addEventListener() {}, removeEventListener() {},
  };
  document.activeElement = document.body;
  // Nodes made for this page know the document, so focus and its loss on a redraw are seen.
  const el = (tag, props = {}, children = []) => {
    const p = { ...props };
    if (p.class) { p.className = p.class; delete p.class; }
    if (p.text != null) { p.textContent = p.text; delete p.text; }
    return makeNode(tag, p, children, doc);
  };
  const window = {
    DeckModel: M, DeckCatalog: C, DeckIcons: { svg: () => makeNode('svg', {}, [], doc) },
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
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: (id) => { if (id) timers[id - 1] = null; },
    setInterval: () => 0, clearInterval() {},
  };
  vm.runInNewContext(source, context, { filename });
  assert.equal(tabs.length, 1, 'the Deck page is registered once');
  const body = el('main');
  const render = tabs[0].build(body);
  return { body, render, document, timers };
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

// ---- the size radios ----
const sizeLayout = (tile = {}, page = {}, orient = 'landscape') => M.normalize({ orient, spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, ...page, tiles: [
  { id: 'sz', x: 0, y: 0, w: 2, h: 2, label: 'Sized', action: { k: 'sys', what: 'lock' }, ...tile },
] }] }] });
const selectTile = (body) => {
  const tile = flat(body).find((n) => hasClass(n, 'deck-tile') && n.getAttribute('aria-label') === 'Sized');
  assert.ok(tile, 'the tile is drawn');
  tile.onclick();
};
// The radios are rebuilt on every draw, so they are looked up again each time.
const sizeRadios = (body) => flat(body).filter((n) => hasClass(n, 'deck-size'));
const radioLabel = (n) => (n.children.find((c) => c && /^\d×\d$/.test(c.textContent || '')) || {}).textContent;
const radio = (body, label) => sizeRadios(body).find((n) => radioLabel(n) === label);
const checkedRadios = (body) => sizeRadios(body).filter((n) => n.getAttribute('aria-checked') === 'true');
const tabStops = (body) => sizeRadios(body).filter((n) => n.getAttribute('tabindex') === '0');
const arrow = (n, key) => {
  assert.equal(typeof n.onkeydown, 'function', `${radioLabel(n)} handles arrow keys`);
  let prevented = false;
  n.onkeydown({ key, preventDefault() { prevented = true; } });
  return prevented;
};

test('the size radios are one tab stop, the checked size', () => {
  const { body, render } = mount();
  render(state(sizeLayout()));
  selectTile(body);
  const all = sizeRadios(body);
  assert.equal(all.length, 8, 'every size is offered');
  const on = checkedRadios(body);
  assert.equal(on.length, 1, 'the tile’s size is the checked radio');
  assert.equal(radioLabel(on[0]), '2×2');
  assert.deepEqual(tabStops(body), [on[0]], 'the checked size is the only tab stop');
  for (const n of all) if (n !== on[0]) assert.equal(n.getAttribute('tabindex'), '-1', `${radioLabel(n)} is not a second tab stop`);
});

test('a size no radio shows leaves the first usable size as the tab stop', () => {
  // 2×3 is a real tile size, but not one of the offered radios.
  const { body, render } = mount();
  render(state(sizeLayout({ w: 2, h: 3 })));
  selectTile(body);
  assert.equal(checkedRadios(body).length, 0, 'no radio claims a size it does not show');
  assert.deepEqual(tabStops(body).map(radioLabel), ['1×1'], 'the first usable size is the tab stop');
});

test('arrow keys move through the usable sizes only, and the pick keeps the focus', () => {
  const { body, render, document } = mount();
  render(state(sizeLayout({ w: 1, h: 1 }, { cols: 3 }, 'portrait')));
  selectTile(body);
  // Three columns: 4×1 and 4×2 cannot fit anywhere on this page.
  const disabled = sizeRadios(body).filter((n) => n.disabled);
  assert.deepEqual(disabled.map(radioLabel), ['4×1', '4×2'], 'sizes that do not fit stay disabled');
  for (const n of disabled) {
    assert.equal(n.getAttribute('aria-checked'), 'false', `${radioLabel(n)} is not checked`);
    assert.equal(n.getAttribute('tabindex'), '-1', `${radioLabel(n)} is no tab stop`);
  }

  assert.equal(arrow(radio(body, '1×1'), 'ArrowRight'), true, 'the arrow is handled');
  assert.deepEqual(checkedRadios(body).map(radioLabel), ['2×1'], 'the next size is picked');
  assert.equal(document.activeElement, checkedRadios(body)[0], 'the redrawn checked radio has the focus');

  radio(body, '3×1').onclick(); // a direct pick first
  assert.deepEqual(checkedRadios(body).map(radioLabel), ['3×1'], 'a direct pick is checked');
  arrow(radio(body, '3×1'), 'ArrowRight');
  assert.deepEqual(checkedRadios(body).map(radioLabel), ['3×2'], 'the disabled 4×1 is skipped');
  assert.equal(document.activeElement, checkedRadios(body)[0], 'and the focus is on the new checked radio');
  arrow(radio(body, '3×2'), 'ArrowRight');
  assert.deepEqual(checkedRadios(body).map(radioLabel), ['1×1'], 'the last usable wraps to the first, past the disabled 4×2');
  arrow(radio(body, '1×1'), 'ArrowLeft');
  assert.deepEqual(checkedRadios(body).map(radioLabel), ['3×2'], 'left wraps back the same way');
  arrow(radio(body, '3×2'), 'ArrowUp');
  assert.deepEqual(checkedRadios(body).map(radioLabel), ['3×1'], 'up steps back one usable size');
});

test('picking a size returns the focus to the checked radio after the redraw', () => {
  const { body, render, document, timers } = mount();
  render(state(sizeLayout()));
  selectTile(body);
  const r = radio(body, '2×1');
  assert.equal(r.disabled, false);
  r.onclick();
  const on = checkedRadios(body);
  assert.deepEqual(on.map(radioLabel), ['2×1'], 'the picked size is checked');
  assert.equal(document.activeElement, on[0], 'the pick keeps the keyboard on the new radio');
  const tile = flat(body).find((n) => hasClass(n, 'deck-tile') && n.getAttribute('aria-label') === 'Sized');
  assert.equal(tile.style.gridArea, '1 / 1 / span 1 / span 2', 'the tile is the picked size');
  assert.equal(timers.filter((x) => x && x.ms === 300).length, 1, 'a real pick queues its save');
});

test('an arrow on the only pickable size queues no save, so an incoming layout still lands', () => {
  // A full 4×2 page: the 1×1 tile's only pickable size is the one it already has.
  const packed = (tile = {}) => M.normalize({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 2, tiles: [
    { id: 'sz', x: 0, y: 0, w: 1, h: 1, label: 'Sized', action: { k: 'sys', what: 'lock' }, ...tile },
    { id: 'blk', x: 1, y: 0, w: 3, h: 2, label: 'Block', action: { k: 'sys', what: 'lock' } },
    { id: 'low', x: 0, y: 1, w: 1, h: 1, label: 'Low', action: { k: 'sys', what: 'lock' } },
  ] }] }] });
  const { body, render, timers } = mount();
  const queuedSaves = () => timers.filter((x) => x && x.ms === 300);
  render(state(packed()));
  selectTile(body);
  assert.deepEqual(sizeRadios(body).filter((n) => !n.disabled).map(radioLabel), ['1×1'], 'only the checked size can be picked');
  assert.equal(arrow(radio(body, '1×1'), 'ArrowRight'), true, 'the arrow is handled');
  assert.deepEqual(queuedSaves(), [], 'the no-op arrow queues no save');

  // An edit from the device arrives inside the 300 ms save window: it is applied, not dropped.
  render(state(packed({ label: 'Incoming' })));
  assert.ok(flat(body).find((n) => hasClass(n, 'deck-tile') && n.getAttribute('aria-label') === 'Incoming'), 'the incoming layout is drawn');
});

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/ui-deck.js's action picker: while the sheet is open it is the only thing the keyboard
// can reach. Tab and Shift+Tab cycle its own controls (a disabled action is not a stop), the
// page behind it is inert, and Escape closes it and gives the opener its focus back. What the
// picker does stays the same: a chosen action still closes it and lands on the tile. A newer
// modal opened above it (the real updater) keeps its own keyboard and focus, and the picker
// takes them back when it closes.
// The synthetic DOM and stand-in UI kit follow shared/test/ui-deck-refresh.js.
// Run with: node shared/test/ui-deck-picker.js
// DECK_SRC points it at another ui-deck.js (a receipt against an older one: the checkout one otherwise).
// DECK_CSS does the same for shared/ui-deck.css (the stacking check).
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const M = require('../deck-model.js');
const C = require('../deck-catalog.js');

const filename = process.env.DECK_SRC ? path.resolve(process.env.DECK_SRC) : require.resolve('../ui-deck.js');
const source = fs.readFileSync(filename, 'utf8');

const hasClass = (n, c) => String(n.className).split(/\s+/).includes(c);

// A node is in the page only when every step up is a real child link. A browser clears a removed
// child's parent pointer, so a replaced child is detached and nothing above it can be found.
function inDocument(n, d) {
  for (let x = n; x;) {
    if (x === d.body) return true;
    const p = x.parent;
    if (!p || !Array.isArray(p.children) || !p.children.includes(x)) return false;
    x = p;
  }
  return false;
}

// A selector as simple as ui-deck.js asks for: a tag, .classes, [attr] or [attr="value"], and one
// :not(...) around the same, or :disabled.
function matchesPart(n, raw) {
  let part = String(raw).trim();
  if (!part) return false;
  let neg = null;
  part = part.replace(/:not\(([^)]*)\)/g, (m, inner) => { neg = inner; return ''; });
  let disabled = false;
  if (part.includes(':disabled')) { disabled = true; part = part.replace(':disabled', ''); }
  const tag = (part.match(/^[a-z][a-z0-9-]*/i) || [])[0];
  if (tag && String(n.tag).toLowerCase() !== tag.toLowerCase()) return false;
  for (const m of part.matchAll(/\.([\w-]+)/g)) if (!hasClass(n, m[1])) return false;
  for (const m of part.matchAll(/\[([\w-]+)(?:=["']?([^\]"']*)["']?)?\]/g)) {
    let v = n.getAttribute(m[1]);
    // As in a browser, the hidden and inert properties reflect their attributes, so a
    // selector sees a value the page set as a property, not only one written as an attribute.
    if (v == null && m[1] === 'hidden' && n.hidden) v = '';
    if (v == null && m[1] === 'inert' && n.inert) v = '';
    if (v == null) return false;
    if (m[2] != null && v !== m[2]) return false;
  }
  if (disabled && !n.disabled) return false;
  if (neg && matchesPart(n, neg)) return false;
  return true;
}
const matches = (n, sel) => String(sel).split(',').some((p) => matchesPart(n, p));

// A synthetic DOM: the handful of node methods ui-deck.js and its fake UI kit use, with the
// focus a browser keeps (activeElement) and the document's key listener, so the test can press
// keys the way the page receives them.
function makeNode(tag, props = {}, children = [], doc = () => null) {
  const style = { setProperty() {}, removeProperty() {} };
  // A node has one parent: inserting it elsewhere takes it out of its old parent's children,
  // as the real DOM does.
  const take = (parent, x) => {
    if (!x || typeof x !== 'object' || !x.parent || x.parent === parent) return;
    const old = x.parent;
    if (Array.isArray(old.children)) old.children = old.children.filter((c) => c !== x);
  };
  const n = {
    tag, className: '', textContent: '', value: '', hidden: false, disabled: false, inert: false,
    attrs: {}, children: [], dataset: {}, style, parent: null,
    append(...items) {
      for (const x of items.filter((v) => v != null && v !== false)) { if (x && typeof x === 'object') take(this, x); this.children.push(x); if (x && typeof x === 'object') x.parent = this; }
    },
    prepend(...items) { items.reverse(); for (const x of items.filter((v) => v != null && v !== false)) { if (x && typeof x === 'object') take(this, x); this.children.unshift(x); if (x && typeof x === 'object') x.parent = this; } },
    replaceChildren(...items) {
      const d = doc();
      if (d && d.activeElement && this.children.some((c) => c && c.contains && c.contains(d.activeElement))) d.activeElement = d.body;
      const keep = items.filter((v) => v != null && v !== false);
      // A replaced child is detached: its parent is cleared, so closest() cannot walk out of it.
      for (const x of this.children) if (x && typeof x === 'object' && !keep.includes(x)) x.parent = null;
      this.children = keep;
      for (const x of this.children) { if (x && typeof x === 'object') take(this, x); if (x && typeof x === 'object') x.parent = this; }
    },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener() {}, removeEventListener() {},
    // As a browser does: only a node in the page can take the focus, never a detached one.
    get isConnected() { const d = doc(); return !!(d && inDocument(n, d)); },
    focus() { const d = doc(); if (d && n.isConnected) d.activeElement = n; },
    remove() {
      const d = doc();
      if (d && d.activeElement && n.contains && n.contains(d.activeElement)) d.activeElement = d.body;
      if (n.parent) n.parent.children = n.parent.children.filter((x) => x !== n);
      n.parent = null;
    },
    contains(x) {
      if (x == null) return false;
      if (x === this) return true;
      return this.children.some((c) => c && c.contains && c.contains(x));
    },
    matches(sel) { return matches(n, sel); },
    closest(sel) {
      for (let x = n; x; x = x.parent) if (x.matches && x.matches(sel)) return x;
      return null;
    },
    querySelector(sel) { return n.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) {
      const out = [];
      const walk = (x) => { for (const c of x.children || []) { if (c && c.matches && c.matches(sel)) out.push(c); if (c && c.children) walk(c); } };
      walk(n);
      return out;
    },
    getClientRects() { return [{}]; },
    getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; },
    scrollIntoView() {},
    get firstChild() { return this.children[0]; },
    get parentElement() { return n.parent; },
    classList: {
      add(c) { if (!hasClass(n, c)) n.className = `${n.className} ${c}`.trim(); },
      remove(c) { n.className = n.className.split(/\s+/).filter((x) => x && x !== c).join(' '); },
      contains(c) { return hasClass(n, c); },
      toggle(c, on) { if (on === undefined ? !this.contains(c) : on) this.add(c); else this.remove(c); },
    },
  };
  Object.assign(n, props);
  if (props.attrs) n.attrs = { ...props.attrs };
  n.children = [...children].filter((x) => x != null && x !== false);
  for (const c of n.children) if (c && typeof c === 'object') c.parent = n;
  return n;
}

// The app's own I18n is a global; the text is already the English source.
const I18n = { t: (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m)) };

function mount({ updater = false, deckState } = {}) {
  const tabs = [];
  const saves = [];
  const intervals = [];
  const timers = [];
  let now = 0;
  let timerId = 0;
  const setTimeoutFake = (fn, ms = 0) => { const id = ++timerId; timers.push({ id, fn, at: now + ms }); return id; };
  const clearTimeoutFake = (id) => { const i = timers.findIndex((x) => x.id === id); if (i >= 0) timers.splice(i, 1); };
  const advance = (ms) => {
    now += ms;
    let t;
    while ((t = timers.find((x) => x.at <= now))) { timers.splice(timers.indexOf(t), 1); t.fn(); }
  };
  let document = null;
  const doc = () => document;
  const el = (tag, props = {}, children = []) => {
    const p = { ...props };
    if (p.class) { p.className = p.class; delete p.class; }
    if (p.text != null) { p.textContent = p.text; delete p.text; }
    return makeNode(tag, p, children, doc);
  };
  const UI = {
    el,
    api: {
      deckSave(l) { saves.push(JSON.parse(JSON.stringify(l))); },
      deckState: deckState || (async () => ({})), deckPick: async () => null, deckRun: async () => ({ ok: true }),
      deckApps: async () => [], deckGitHub: async () => ({ hasToken: false }),
      deckObs: async () => null, deckSetObs: async () => ({}),
    },
    tab: (def) => tabs.push(def),
    button: (label, onClick) => { const b = el('button', { text: label }); b.onclick = onClick; return b; },
    card: (title, children = []) => el('div', { class: 'card' }, children),
    row: (label, hint, controls = []) => el('div', { class: 'row' }, controls),
    segmented: () => ({ el: el('div', { class: 'seg' }), set() {} }),
    select: () => { const n = makeNode('select', {}, [], doc); return { el: n, options() {}, set(v) { n.value = String(v); } }; },
    slider: () => ({ el: el('div', { class: 'slider' }), set() {} }),
    switch: () => ({ el: el('input', { type: 'checkbox' }), set() {}, disable() {} }),
  };
  const listeners = [];
  document = {
    head: makeNode('head', {}, [], doc), body: makeNode('body', {}, [], doc), activeElement: null, hidden: false,
    readyState: 'complete',
    createElement: (tag) => makeNode(tag, {}, [], doc),
    getElementById: () => null,
    addEventListener(type, fn, capture) { listeners.push({ type, fn, capture: !!capture }); },
    removeEventListener(type, fn, capture) {
      const i = listeners.findIndex((x) => x.type === type && x.fn === fn && x.capture === !!capture);
      if (i >= 0) listeners.splice(i, 1);
    },
  };
  document.activeElement = document.body;
  const window = {
    DeckModel: M, DeckCatalog: C, DeckIcons: { svg: () => makeNode('svg', {}, [], doc) },
    I18n, innerWidth: 1400,
    addEventListener() {}, removeEventListener() {}, confirm: () => true,
  };
  const context = vm.createContext({
    UI, window, document, I18n, navigator: { platform: 'MacIntel' },
    setTimeout: setTimeoutFake, clearTimeout: clearTimeoutFake, setInterval: (fn) => intervals.push(fn), clearInterval() {},
  });
  vm.runInContext(source, context, { filename });
  // The real updater, mounted in the same page the way the app loads it: hidden until shown.
  // Its banner stays out (no #content here); the modal is what this test opens over the sheet.
  if (updater) vm.runInContext(fs.readFileSync(require.resolve('../ui-updater-modal.js'), 'utf8'), context, { filename: require.resolve('../ui-updater-modal.js') });
  assert.equal(tabs.length, 1, 'the Deck page is registered once');
  const body = makeNode('main', {}, [], doc);
  document.body.append(body); // the page is a child of body, beside the sheet's shade
  const render = tabs[0].build(body);
  const settle = async () => { await Promise.resolve(); await new Promise((r) => setImmediate(r)); };
  // The key the page hears, as the document receives it: capture listeners first, then
  // bubble ones, as a browser dispatches them.
  const press = (key, shiftKey = false) => {
    let prevented = false;
    const ev = { key, shiftKey, preventDefault() { prevented = true; } };
    const ls = listeners.filter((x) => x.type === 'keydown');
    for (const l of ls.filter((x) => x.capture)) l.fn(ev);
    for (const l of ls.filter((x) => !x.capture)) l.fn(ev);
    return prevented;
  };
  const shade = () => document.body.children.find((n) => hasClass(n, 'deck-sheet-shade')) || null;
  const sheet = () => { const s = shade(); return s ? s.children[0] : null; };
  // What Tab may land on: the same rule the sheet uses, read here to check it.
  const stops = () => [...sheet().querySelectorAll('button, input, select, textarea, a[href], [tabindex]')]
    .filter((n) => !n.disabled && n.getAttribute('tabindex') !== '-1' && n.getClientRects().length);
  const tick = () => { for (const fn of intervals) fn(); };
  const stage = () => body.querySelector('.deck-stage');
  const side = () => body.querySelector('.deck-side');
  return { body, render, document, window, saves, settle, advance, tick, press, shade, sheet, stops, stage, side, listeners, el };
}

const flat = (n) => [n, ...(n.children || []).filter((c) => c && c.children).flatMap(flat)];
const layout = () => M.normalize({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [
  { id: 'one', x: 0, y: 0, label: 'One', action: { k: 'sys', what: 'lock' } },
] }] }] });
const state = (l) => ({ deck: { layout: l, can: [], caps: {}, platform: 'mac', surface: ['Pixel'] } });

// Open the picker from an empty grid cell, with that cell as the opener.
function open(h) {
  const cell = flat(h.body).find((n) => hasClass(n, 'deck-cell') && n.getAttribute('aria-label') === 'Add a tile here');
  assert.ok(cell, 'an empty cell is drawn');
  cell.focus();
  cell.onclick();
  assert.ok(h.shade(), 'the picker opened');
  return cell;
}

// Select a tile: the side panel then shows that tile's own controls.
function selectTile(h, id) {
  const tile = [...h.stage().querySelectorAll('.deck-tile')].find((n) => n.getAttribute('data-tile') === id);
  assert.ok(tile, `the tile ${id} is drawn`);
  tile.focus();
  tile.onclick();
  h.advance(0); // focusSel puts the keyboard back on the selected tile a moment later
  assert.ok(h.stage().querySelector('.deck-tile.selected'), 'the tile is selected');
}

const macroLayout = () => M.normalize({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [
  { id: 'steps', x: 0, y: 0, label: 'Steps', action: { k: 'macro', steps: [] } },
] }] }] });
const sideButtons = (h) => [...h.side().querySelectorAll('button')];

test('the page behind the picker is inert while it is open, and restored on Escape', () => {
  const h = mount();
  h.render(state(layout()));
  const behind = h.el('button', { text: 'Behind' });
  const alreadyInert = h.el('div');
  alreadyInert.inert = true;
  h.document.body.append(behind, alreadyInert);
  const opener = open(h);
  assert.equal(h.body.inert, true, 'the page is inert');
  assert.equal(behind.inert, true, 'so is another control beside it');
  assert.notEqual(h.shade().inert, true, 'the sheet itself is not');
  assert.equal(h.press('Escape'), true, 'Escape is handled');
  assert.equal(h.shade(), null, 'the sheet is gone');
  assert.equal(h.body.inert, false, 'the page works again');
  assert.equal(behind.inert, false, 'and so does the control beside it');
  assert.equal(alreadyInert.inert, true, 'an inert one stays inert');
  assert.equal(h.document.activeElement, opener, 'the opener has the focus back');
});

test('Tab and Shift+Tab stay inside the picker and cycle its controls, skipping disabled ones', () => {
  const h = mount();
  h.render(state(layout()));
  open(h);
  const items = h.stops();
  assert.ok(items.length > 2, 'the sheet has several stops');
  assert.ok(items.every((n) => !n.disabled), 'a disabled action is not a stop');
  const first = items[0];
  const last = items[items.length - 1];
  assert.equal(h.document.activeElement, first, 'the search field starts with the focus');

  // Forward from the first, one full turn: every stop in order, then back to the first.
  for (const want of [...items.slice(1), first]) {
    assert.equal(h.press('Tab'), true, 'Tab is handled');
    assert.equal(h.document.activeElement, want, 'Tab goes to the next stop');
    assert.ok(h.sheet().contains(h.document.activeElement), 'and never leaves the sheet');
  }
  // Back from the first: the last stop, then the one before it.
  assert.equal(h.press('Tab', true), true, 'Shift+Tab is handled');
  assert.equal(h.document.activeElement, last, 'Shift+Tab wraps to the last stop');
  assert.equal(h.press('Tab', true), true);
  assert.equal(h.document.activeElement, items[items.length - 2], 'and goes backwards');
  // A focus that is not on a stop is pulled to the first (or last) one.
  h.document.activeElement = h.document.body;
  h.press('Tab');
  assert.equal(h.document.activeElement, first);
  h.document.activeElement = h.document.body;
  h.press('Tab', true);
  assert.equal(h.document.activeElement, last);
});

test('a chosen action still closes the sheet and lands on the tile', () => {
  const h = mount();
  h.render(state(layout()));
  open(h);
  const pick = h.sheet().querySelectorAll('.deck-sheet-item').find((n) => !n.disabled);
  assert.ok(pick, 'an action can be chosen');
  pick.onclick();
  assert.equal(h.shade(), null, 'choosing closes the sheet');
  h.advance(300);
  assert.equal(h.saves.length, 1, 'the new tile is saved');
  assert.equal(h.saves[0].spaces[0].pages[0].tiles.length, 2, 'the tile was added');
});

test('a chosen action leaves the keyboard on the tile that took the cell, never the body', { timeout: 5000 }, () => {
  const h = mount();
  h.render(state(layout()));
  open(h);
  const pick = h.sheet().querySelectorAll('.deck-sheet-item').find((n) => !n.disabled);
  assert.ok(pick, 'an action can be chosen');
  pick.onclick();
  assert.equal(h.shade(), null, 'choosing closes the sheet');
  h.advance(0); // focusSel waits a moment for the redraw
  const tile = h.stage().querySelector('.deck-tile.selected');
  assert.ok(tile, 'the new tile is drawn selected');
  // Nodes are compared by identity as booleans: a failed assert.equal on two node graphs
  // spends its time formatting them instead of reporting the failure.
  assert.equal(h.document.activeElement === tile, true, 'the tile in the chosen cell has the keyboard');
  assert.equal(h.document.activeElement === h.document.body, false, 'not the page body');
});

test('a newer updater modal above the picker keeps its focus, Escape and Tab, then the picker takes them back', () => {
  const h = mount({ updater: true });
  h.render(state(layout()));
  const opener = open(h);
  const search = h.document.activeElement;
  const overlay = h.document.body.children.find((n) => hasClass(n, 'updater-overlay'));
  assert.ok(overlay, 'the real updater is mounted');
  assert.equal(overlay.hidden, true, 'and starts hidden');

  h.window.UpdaterModal.show({ latest: '3.3.4-172', current: '3.3.4-168', releaseNotes: '' });
  assert.equal(overlay.hidden, false, 'the updater opened over the picker');
  assert.notEqual(overlay.inert, true, 'the picker did not make the updater inert');
  const updateBtn = overlay._refs.updateBtn;
  assert.equal(h.document.activeElement, updateBtn, 'the updater holds the focus');

  const buttons = overlay.querySelectorAll('button').filter((b) => !b.disabled && !b.hidden);
  assert.ok(buttons.length > 2, 'the updater has several stops');
  assert.equal(h.press('Tab'), true, 'Tab is handled');
  assert.equal(h.document.activeElement, buttons[0], 'Tab wraps at the updater\'s end, inside it');
  // From a middle stop the updater leaves Tab to the browser's own next stop: nothing above
  // it moves the focus, and nothing above it prevents the key.
  buttons[1].focus();
  assert.equal(h.press('Tab'), false, 'the picker does not take Tab');
  assert.equal(h.document.activeElement, buttons[1], 'and does not move the updater\'s focus');
  buttons[0].focus();
  assert.equal(h.press('Tab', true), true);
  assert.equal(h.document.activeElement, buttons[buttons.length - 1], 'Shift+Tab wraps the other way inside it');

  assert.equal(h.press('Escape'), true, 'Escape is handled');
  assert.equal(overlay.hidden, true, 'it closed the updater');
  assert.ok(h.shade(), 'not the picker');
  assert.equal(h.document.activeElement, search, 'the picker has the focus back');

  assert.equal(h.press('Escape'), true);
  assert.equal(h.shade(), null, 'the picker is the only modal again, so Escape closes it');
  assert.equal(h.document.activeElement, opener, 'and the opener has the focus back');
});

// The z-index a stylesheet gives a selector: its first block that sets one.
function zIndex(css, selector) {
  const re = new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'g');
  for (const m of css.matchAll(re)) {
    const z = m[1].match(/z-index\s*:\s*(-?\d+)/);
    if (z) return Number(z[1]);
  }
  return null;
}

test('the action picker is painted below the updater', () => {
  const deckCss = fs.readFileSync(process.env.DECK_CSS ? path.resolve(process.env.DECK_CSS) : path.join(__dirname, '..', 'ui-deck.css'), 'utf8');
  const updaterCss = fs.readFileSync(path.join(__dirname, '..', 'updater.css'), 'utf8');
  const pick = zIndex(deckCss, '.deck-sheet-shade');
  const up = zIndex(updaterCss, '.updater-overlay');
  assert.equal(typeof pick, 'number', 'the shade has a stacking level');
  assert.equal(typeof up, 'number', 'the updater has one');
  assert.ok(pick < up, `the picker (${pick}) is painted below the updater (${up})`);
});

test('a visible updater owns Escape, Tab and arrows even with nothing focused', () => {
  const h = mount({ updater: true });
  h.render(state(layout()));
  open(h);
  h.window.UpdaterModal.show({ latest: '3.3.4-172', current: '3.3.4-168', releaseNotes: '' });
  const overlay = h.document.body.children.find((n) => hasClass(n, 'updater-overlay'));
  const buttons = overlay.querySelectorAll('button').filter((b) => !b.disabled && !b.hidden);
  h.document.activeElement = h.document.body; // nothing focused

  // An arrow never moves the picker's list while the updater is up.
  assert.equal(h.press('ArrowDown'), false, 'the updater has no arrow handler, and the picker yields');
  assert.equal(h.document.activeElement, h.document.body, 'the picker did not take the arrow');

  assert.equal(h.press('Tab'), true, 'the updater takes Tab');
  assert.equal(h.document.activeElement, buttons[0], 'and puts the focus on its first stop');

  h.document.activeElement = h.document.body;
  assert.equal(h.press('Escape'), true, 'Escape is handled');
  assert.equal(overlay.hidden, true, 'it closed the updater');
  assert.ok(h.shade(), 'not the picker');
});

test('the picker yields to a key the updater already handled, even after it hid itself', () => {
  const h = mount({ updater: true });
  h.render(state(layout()));
  open(h);
  h.window.UpdaterModal.show({ latest: '3.3.4-172', current: '3.3.4-168', releaseNotes: '' });
  const overlay = h.document.body.children.find((n) => hasClass(n, 'updater-overlay'));

  // The updater's own listener runs first (as if it were registered before the picker's) and
  // hides the dialog; the picker then sees the same event.
  const ev = { key: 'Escape', shiftKey: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  const updaterKey = h.listeners.find((x) => x.type === 'keydown' && !x.capture);
  assert.ok(updaterKey, 'the updater listens for keys');
  updaterKey.fn(ev);
  assert.equal(overlay.hidden, true, 'the updater hid itself first');
  assert.equal(ev.defaultPrevented, true, 'and marked the key handled');
  const pickerKey = h.listeners.find((x) => x.type === 'keydown' && x.capture);
  assert.ok(pickerKey, 'the picker listens for keys');
  pickerKey.fn(ev);
  assert.ok(h.shade(), 'the picker did not also close');
});

test('a delayed deckState redraw keeps the opener: the same cell gets the focus back', async () => {
  const pending = [];
  const h = mount({ deckState: () => new Promise((res) => pending.push(res)) });
  h.render(state(layout()));
  const opener = open(h);
  assert.equal(h.document.activeElement, h.sheet().querySelector('.deck-sheet-search'), 'the search field has the focus');

  pending.shift()({ dark: true }); // the delayed state lands while the sheet is open
  await h.settle();
  const cell = () => flat(h.body).find((n) => hasClass(n, 'deck-cell') && n.getAttribute('aria-label') === 'Add a tile here');
  assert.notEqual(cell(), opener, 'the redraw replaced the opener');

  assert.equal(h.press('Escape'), true);
  assert.equal(h.shade(), null, 'the sheet closes');
  assert.equal(h.document.activeElement, cell(), 'the equivalent cell has the focus back');
});

test('the 3 s refresh redraw keeps the opener too', async () => {
  let dev = {};
  const h = mount({ deckState: async () => JSON.parse(JSON.stringify(dev)) });
  const widget = M.normalize({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [
    { id: 'agents', x: 0, y: 0, w: 2, h: 2, label: 'Agents', action: { k: 'widget', what: 'agents' } },
  ] }] }] });
  h.render(state(widget));
  await h.settle();
  const opener = open(h);
  dev = { dark: true }; // what the next 3 s fetch returns
  h.tick();
  await h.settle();
  const cell = () => flat(h.body).find((n) => hasClass(n, 'deck-cell') && n.getAttribute('aria-label') === 'Add a tile here');
  assert.notEqual(cell(), opener, 'the refresh redrew the grid');

  assert.equal(h.press('Escape'), true);
  assert.equal(h.document.activeElement, cell(), 'the equivalent cell has the focus back');
});

test('the fixture keeps the focus off a detached node, as a browser does', () => {
  const h = mount();
  const gone = h.el('button', { text: 'Gone' });
  gone.focus();
  assert.ok(h.document.activeElement === h.document.body, 'a detached control cannot take the focus');
  h.document.body.append(gone);
  gone.focus();
  assert.ok(h.document.activeElement === gone, 'once it is in the page it can');
});

test('a delayed deckState redraw keeps the Change action opener for the same tile', async () => {
  const pending = [];
  const h = mount({ deckState: () => new Promise((res) => pending.push(res)) });
  h.render(state(layout()));
  selectTile(h, 'one');
  const row = h.side().querySelector('.deck-action-row');
  assert.ok(row, 'the tile panel has a Change action row');
  row.focus();
  row.onclick();
  assert.ok(h.shade(), 'the picker opened');
  assert.equal(h.sheet().querySelector('h2').textContent, 'Change action', 'it is the Change action sheet');

  pending.shift()({ dark: true }); // the delayed state lands while the sheet is open
  await h.settle();
  const again = h.side().querySelector('.deck-action-row');
  assert.ok(again && again !== row, 'the redraw replaced the opener');

  assert.equal(h.press('Escape'), true);
  assert.ok(!h.shade(), 'the sheet closes');
  assert.ok(h.document.activeElement === again, 'the same tile’s Change action row has the focus back');
});

test('a delayed deckState redraw keeps the Add a step opener for the same tile', async () => {
  const pending = [];
  const h = mount({ deckState: () => new Promise((res) => pending.push(res)) });
  h.render(state(macroLayout()));
  selectTile(h, 'steps');
  const find = () => sideButtons(h).find((b) => /^Add a step/.test(b.textContent));
  const add = find();
  assert.ok(add, 'the macro editor has an Add a step button');
  add.focus();
  add.onclick();
  assert.ok(h.shade(), 'the step picker opened');
  assert.equal(h.sheet().querySelector('h2').textContent, 'Add a step', 'it is the Add a step sheet');

  pending.shift()({ dark: true }); // the delayed state lands while the sheet is open
  await h.settle();
  const again = find();
  assert.ok(again && again !== add, 'the redraw replaced the opener');

  assert.equal(h.press('Escape'), true);
  assert.ok(!h.shade(), 'the sheet closes');
  assert.ok(h.document.activeElement === again, 'the same tile’s Add a step button has the focus back');
});

test('Escape does not follow a tile id onto another page', async () => {
  // Two pages carry the same tile id (a page copied in): only the page the sheet was opened on
  // counts, so once that page is gone the id on the next page is not the opener.
  const pending = [];
  const h = mount({ deckState: () => new Promise((res) => pending.push(res)) });
  const two = M.normalize({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [
    { id: 'p1', name: 'One', cols: 4, rows: 4, tiles: [{ id: 'one', x: 0, y: 0, label: 'One', action: { k: 'sys', what: 'lock' } }] },
    { id: 'p2', name: 'Two', cols: 4, rows: 4, tiles: [{ id: 'one', x: 1, y: 1, label: 'Moved', action: { k: 'sys', what: 'lock' } }] },
  ] }] });
  h.render(state(two));
  selectTile(h, 'one');
  const row = h.side().querySelector('.deck-action-row');
  row.focus();
  row.onclick();
  assert.ok(h.shade(), 'the picker opened');

  // The device's next layout drops page One: the same tile id is only left on page Two.
  h.render(state({ ...two, spaces: [{ ...two.spaces[0], pages: two.spaces[0].pages.slice(1) }] }));
  assert.ok(h.side().querySelector('.deck-action-row'), 'page Two draws a row for the same id');
  assert.equal(h.press('Escape'), true);
  assert.ok(!h.shade(), 'the sheet closes');
  assert.ok(h.document.activeElement === h.document.body, 'the other page’s row is not focused');
});

// What a person can still reach in a section: the same rule the picker's fallback reads.
const reachableStops = (root) => [...root.querySelectorAll('button, input, select, textarea, a[href], [tabindex]')]
  .filter((n) => !n.disabled && !n.hidden && !n.closest('[hidden], [inert]') && n.getAttribute('tabindex') !== '-1' && n.getClientRects().length);

test('a redrawn opener that is now disabled hands the focus to its section, never the body', async () => {
  const pending = [];
  const h = mount({ deckState: () => new Promise((res) => pending.push(res)) });
  h.render(state(layout()));
  selectTile(h, 'one');
  const row = h.side().querySelector('.deck-action-row');
  row.focus();
  row.onclick();
  assert.ok(h.shade(), 'the picker opened');

  pending.shift()({ dark: true });
  await h.settle();
  const again = h.side().querySelector('.deck-action-row');
  assert.ok(again && again !== row, 'the redraw replaced the opener');
  again.disabled = true; // its action is no longer on offer

  assert.equal(h.press('Escape'), true);
  assert.ok(!h.shade(), 'the sheet closes');
  const want = reachableStops(h.side())[0];
  assert.ok(want && want !== again, 'the section has a reachable control beside the disabled one');
  assert.ok(h.document.activeElement === want, 'the first reachable control of the section has the focus');
  assert.ok(h.document.activeElement !== h.document.body, 'never the page body');
});

test('a redrawn opener that is now hidden hands the focus to its section, never the body', async () => {
  const pending = [];
  const h = mount({ deckState: () => new Promise((res) => pending.push(res)) });
  h.render(state(layout()));
  selectTile(h, 'one');
  const row = h.side().querySelector('.deck-action-row');
  row.focus();
  row.onclick();

  pending.shift()({ dark: true });
  await h.settle();
  const again = h.side().querySelector('.deck-action-row');
  again.hidden = true; // a narrower window hides it

  assert.equal(h.press('Escape'), true);
  assert.ok(!h.shade(), 'the sheet closes');
  const want = reachableStops(h.side())[0];
  assert.ok(want && want !== again, 'the section has a reachable control beside the hidden one');
  assert.ok(h.document.activeElement === want, 'the first reachable control of the section has the focus');
  assert.ok(h.document.activeElement !== h.document.body, 'never the page body');
});

test('a redrawn-away grid cell falls back inside the grid, never the body', () => {
  const one = M.normalize({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 1, rows: 1, tiles: [] }] }] });
  const h = mount();
  h.render(state(one));
  const opener = open(h);
  assert.equal(opener.getAttribute('data-cell'), 'p:0,0', 'the only cell opened the sheet');

  // The next draw fills the grid: that cell is gone, and no empty cell is left to hold the id.
  const filled = M.normalize({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 1, rows: 1, tiles: [
    { id: 'one', x: 0, y: 0, label: 'One', action: { k: 'sys', what: 'lock' } },
  ] }] }] });
  h.render(state(filled));
  assert.equal(flat(h.body).filter((n) => hasClass(n, 'deck-cell') && n.getAttribute('data-cell') === 'p:0,0').length, 0, 'the opener cell is gone');

  assert.equal(h.press('Escape'), true);
  assert.ok(!h.shade(), 'the sheet closes');
  const want = reachableStops(h.stage())[0];
  assert.ok(want, 'the grid has a reachable control');
  assert.ok(h.document.activeElement === want, 'the first reachable control of the grid has the focus');
  assert.ok(h.document.activeElement !== h.document.body, 'never the page body');
});

test('the redrawn Change action opener is found by its focus key, not by its place in the section', { timeout: 5000 }, async () => {
  const pending = [];
  const h = mount({ deckState: () => new Promise((res) => pending.push(res)) });
  h.render(state(layout()));
  selectTile(h, 'one');
  const row = h.side().querySelector('.deck-action-row');
  row.focus();
  row.onclick();
  assert.ok(h.shade(), 'the picker opened');
  pending.shift()({ dark: true }); // the side is redrawn while the sheet is open
  await h.settle();
  const again = h.side().querySelector('.deck-action-row');
  assert.ok(again && again !== row, 'the redraw replaced the opener');
  // A control earlier in the section: a positional fallback would take it instead.
  h.side().prepend(h.el('button', { text: 'Earlier' }));
  assert.equal(h.press('Escape'), true);
  assert.ok(h.document.activeElement === again, 'the same action row has the focus, not the earlier control');
});

test('the picker never hands the keyboard to the page body', { timeout: 5000 }, () => {
  const h = mount();
  h.render(state(layout()));
  const cell = flat(h.body).find((n) => hasClass(n, 'deck-cell') && n.getAttribute('aria-label') === 'Add a tile here');
  assert.ok(cell, 'an empty cell is drawn');
  let bodyFocus = 0;
  const real = h.document.body.focus;
  h.document.body.focus = () => { bodyFocus++; };
  h.document.activeElement = h.document.body; // the sheet opens with nothing focused
  cell.onclick();
  assert.ok(h.shade(), 'the picker opened');
  assert.equal(h.press('Escape'), true);
  assert.equal(bodyFocus, 0, 'the body was never given the keyboard');
  h.document.body.focus = real;
});

test('an equivalent opener inside a hidden or inert ancestor is skipped', { timeout: 5000 }, async () => {
  for (const mark of ['hidden', 'inert']) {
    const pending = [];
    const h = mount({ deckState: () => new Promise((res) => pending.push(res)) });
    h.render(state(layout()));
    selectTile(h, 'one');
    const row = h.side().querySelector('.deck-action-row');
    row.focus();
    row.onclick();
    pending.shift()({ dark: true });
    await h.settle();
    const again = h.side().querySelector('.deck-action-row');
    assert.ok(again && again !== row, `${mark}: the redraw replaced the opener`);
    const box = h.el('div');
    h.side().prepend(box);
    box.append(again); // moves it out of the panel into the wrapper
    box[mark] = true;
    assert.equal(h.press('Escape'), true);
    assert.ok(h.document.activeElement !== again, `${mark}: the unreachable opener is not focused`);
    assert.ok(h.document.activeElement !== h.document.body, `${mark}: never the page body`);
    const want = reachableStops(h.side())[0];
    assert.ok(want && !box.contains(want), `${mark}: another control of the section is reachable`);
    assert.ok(h.document.activeElement === want, `${mark}: the first reachable control has the focus`);
  }
});

test('a picker that closes under an open updater leaves the focus with the updater', () => {
  const h = mount({ updater: true });
  h.render(state(layout()));
  open(h);
  h.window.UpdaterModal.show({ latest: '3.3.4-172', current: '3.3.4-168', releaseNotes: '' });
  const overlay = h.document.body.children.find((n) => hasClass(n, 'updater-overlay'));
  const updateBtn = overlay._refs.updateBtn;
  assert.ok(h.document.activeElement === updateBtn, 'the updater holds the focus');

  h.sheet().querySelectorAll('button').find((b) => b.textContent === 'Cancel').onclick(); // while the updater is up
  assert.ok(!h.shade(), 'the sheet closes');
  assert.equal(overlay.hidden, false, 'the updater is still open');
  assert.ok(h.document.activeElement === updateBtn, 'and it keeps the focus');
});

test('a picker that closes while the updater is up and nothing is focused does not push focus behind it', () => {
  const h = mount({ updater: true });
  h.render(state(layout()));
  const opener = open(h);
  h.window.UpdaterModal.show({ latest: '3.3.4-172', current: '3.3.4-168', releaseNotes: '' });
  h.document.activeElement = h.document.body; // the focus fell to the body

  h.sheet().querySelectorAll('button').find((b) => b.textContent === 'Cancel').onclick();
  assert.ok(!h.shade(), 'the sheet closes');
  assert.ok(h.document.activeElement !== opener, 'the opener behind the updater is not focused');
  assert.ok(h.document.activeElement === h.document.body, 'the focus is left where it was');
});

test('one Escape closes only the topmost dialog, and the picker keeps the rest', () => {
  const h = mount({ updater: true });
  h.render(state(layout()));
  const opener = open(h);
  h.window.UpdaterModal.show({ latest: '3.3.4-172', current: '3.3.4-168', releaseNotes: '' });
  const overlay = h.document.body.children.find((n) => hasClass(n, 'updater-overlay'));
  assert.ok(!overlay.hidden && h.shade(), 'two dialogs are open');
  assert.notEqual(overlay.inert, true, 'the hidden updater was never made inert by the sheet');

  assert.equal(h.press('Escape'), true);
  assert.equal(overlay.hidden, true, 'the updater closed');
  assert.ok(h.shade(), 'and only it');

  assert.equal(h.press('Escape'), true);
  assert.ok(!h.shade(), 'the picker closes on the next Escape');
  assert.ok(h.document.activeElement === opener, 'and the opener has the focus back');
});

// ---- what a pick does after it closes: where the keyboard goes, and the late focus ----

const pickEnabled = (h) => {
  const pick = h.sheet().querySelectorAll('.deck-sheet-item').find((n) => !n.disabled);
  assert.ok(pick, 'an action can be chosen');
  return pick;
};

test('choosing an action through Change action keeps the keyboard on the redrawn row', () => {
  const h = mount();
  h.render(state(layout()));
  selectTile(h, 'one');
  const row = h.side().querySelector('.deck-action-row');
  row.focus();
  row.onclick();
  pickEnabled(h).onclick();
  const again = h.side().querySelector('.deck-action-row');
  assert.ok(again && again !== row, 'the pick redrew the row');
  assert.equal(h.document.activeElement === again, true, 'the same tile’s Change action row has the keyboard');
  assert.equal(h.document.activeElement === h.document.body, false, 'never the body');
});

test('choosing an action through Add a step keeps the keyboard on the redrawn button', () => {
  const h = mount();
  const l = macroLayout();
  h.render({ deck: { layout: l, can: ['text'], caps: {}, platform: 'mac', surface: ['Pixel'] } });
  selectTile(h, 'steps');
  const find = () => sideButtons(h).find((b) => /^Add a step/.test(b.textContent));
  const add = find();
  add.focus();
  add.onclick();
  pickEnabled(h).onclick();
  const again = find();
  assert.ok(again && again !== add, 'the pick redrew the button');
  assert.equal(h.document.activeElement === again, true, 'the Add a step button has the keyboard back');
  assert.equal(h.document.activeElement === h.document.body, false, 'never the body');
});

test('choosing a picker group keeps the keyboard on that group', () => {
  const h = mount();
  h.render(state(layout()));
  open(h);
  const group = h.sheet().querySelectorAll('.deck-sheet-group').find((n) => n.getAttribute('data-group'));
  assert.ok(group, 'a named group is drawn');
  group.onclick();
  const again = h.sheet().querySelector(`[data-group="${group.getAttribute('data-group')}"]`);
  assert.ok(again && again !== group, 'the group row was redrawn');
  assert.equal(h.document.activeElement === again, true, 'the chosen group has the keyboard');
  assert.equal(h.document.activeElement === h.document.body, false, 'never the body');
});

test('choosing an action after the device deleted the selected tile does nothing and does not throw', () => {
  const h = mount();
  h.render(state(layout()));
  selectTile(h, 'one');
  const row = h.side().querySelector('.deck-action-row');
  row.focus();
  row.onclick();
  h.render(state(M.normalize({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [] }] }] })));
  assert.doesNotThrow(() => pickEnabled(h).onclick());
  h.advance(300);
  assert.equal(h.saves.length, 0, 'nothing was saved');
});

test('a dialog shown before the late focus keeps it', () => {
  const h = mount({ updater: true });
  h.render(state(layout()));
  open(h);
  pickEnabled(h).onclick();
  h.window.UpdaterModal.show({ latest: '3.3.4-172', current: '3.3.4-168', releaseNotes: '' });
  const overlay = h.document.body.children.find((n) => hasClass(n, 'updater-overlay'));
  h.advance(0);
  assert.equal(h.document.activeElement === overlay._refs.updateBtn, true, 'the dialog keeps the keyboard');
  assert.equal(h.document.activeElement === h.stage().querySelector('.deck-tile.selected'), false, 'not the tile behind it');

  // The dialog can be up with nothing focused: the focus must still not land behind it.
  const h2 = mount({ updater: true });
  h2.render(state(layout()));
  open(h2);
  pickEnabled(h2).onclick();
  h2.window.UpdaterModal.show({ latest: '3.3.4-172', current: '3.3.4-168', releaseNotes: '' });
  h2.document.activeElement = h2.document.body;
  h2.advance(0);
  assert.equal(h2.document.activeElement === h2.stage().querySelector('.deck-tile.selected'), false, 'a dialog on screen keeps the late focus off the tile even with nothing focused');
});

test('the late focus does not follow when the keyboard has moved on', () => {
  const h = mount();
  h.render(state(layout()));
  open(h);
  pickEnabled(h).onclick();
  const moved = h.side().querySelector('button');
  moved.focus();
  h.advance(0);
  assert.equal(h.document.activeElement === moved, true, 'the control the person moved to keeps it');
});

test('a redrawn opener that is inert itself, hidden by visibility or has no box hands the focus to its section', async () => {
  const cases = {
    'inert itself': (again) => { again.inert = true; },
    'visibility hidden': (again) => { again.style.visibility = 'hidden'; },
    'no box': (again) => { again.getClientRects = () => []; },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const pending = [];
    const h = mount({ deckState: () => new Promise((res) => pending.push(res)) });
    h.render(state(layout()));
    selectTile(h, 'one');
    const row = h.side().querySelector('.deck-action-row');
    row.focus();
    row.onclick();
    pending.shift()({ dark: true });
    await h.settle();
    const again = h.side().querySelector('.deck-action-row');
    assert.ok(again && again !== row, `${name}: the redraw replaced the opener`);
    mutate(again);
    assert.equal(h.press('Escape'), true);
    assert.ok(h.document.activeElement !== again, `${name}: the unreachable opener is not focused`);
    assert.ok(h.document.activeElement !== h.document.body, `${name}: never the page body`);
    assert.ok(h.side().contains(h.document.activeElement), `${name}: a control of the section takes it`);
  }
});

test('the fallback skips a control that is not a tab stop', async () => {
  const pending = [];
  const h = mount({ deckState: () => new Promise((res) => pending.push(res)) });
  h.render(state(layout()));
  selectTile(h, 'one');
  const row = h.side().querySelector('.deck-action-row');
  row.focus();
  row.onclick();
  pending.shift()({ dark: true });
  await h.settle();
  h.side().querySelector('.deck-action-row').disabled = true;
  const earlier = h.el('button', { text: 'Earlier' });
  earlier.setAttribute('tabindex', '-1');
  h.side().prepend(earlier);
  assert.equal(h.press('Escape'), true);
  assert.ok(h.document.activeElement !== earlier, 'a -1 tab stop is not the fallback');
  assert.ok(h.document.activeElement !== h.document.body, 'never the page body');
});

test('closing the picker removes its key listener', () => {
  const h = mount();
  h.render(state(layout()));
  open(h);
  assert.equal(h.listeners.filter((x) => x.type === 'keydown').length, 1, 'the picker listens while it is open');
  assert.equal(h.press('Escape'), true);
  assert.equal(h.listeners.filter((x) => x.type === 'keydown').length, 0, 'and not after it closed');
  assert.equal(h.press('Tab'), false, 'a key after the close is not handled');
});

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/ui-deck.js and the layout pushes that arrive while a local edit waits for its save:
// - a control acting on a page, tile or cell the layout no longer has queues no save;
// - a drop rechecks the destination page and the cell it saw empty;
// - a held gesture or a deleted tile refuses a keyboard move;
// - a push that arrives while a field has the keyboard is kept, drawn after the field is left.
// The synthetic DOM and stand-in UI kit follow shared/test/ui-deck-refresh.js.
// Run with: node shared/test/ui-deck-merge.js
// DECK_SRC points it at another ui-deck.js (a receipt against an older one: the checkout one otherwise).
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const M = require('../deck-model.js');
const C = require('../deck-catalog.js');

const filename = process.env.DECK_SRC ? path.resolve(process.env.DECK_SRC) : require.resolve('../ui-deck.js');
const source = fs.readFileSync(filename, 'utf8');

// A synthetic DOM: the handful of node methods ui-deck.js and its fake UI kit use, plus the
// focus it can lose when a redraw detaches its node (as a browser does, to the body).
function makeNode(tag, props = {}, children = [], doc = () => null) {
  const style = { setProperty() {}, removeProperty() {} };
  const n = {
    tag, className: '', textContent: '', value: '', hidden: false, disabled: false,
    attrs: {}, children: [], dataset: {}, style, parent: null,
    append(...items) {
      for (const x of items.filter((v) => v != null && v !== false)) { this.children.push(x); if (x && typeof x === 'object') x.parent = this; }
    },
    prepend(...items) { items.reverse(); for (const x of items.filter((v) => v != null && v !== false)) { this.children.unshift(x); if (x && typeof x === 'object') x.parent = this; } },
    replaceChildren(...items) {
      const d = doc();
      if (d && d.activeElement && d.body && this.children.some((c) => c && c.contains && c.contains(d.activeElement))) d.activeElement = d.body;
      if (n.onReplace) n.onReplace();
      this.children = items.filter((v) => v != null && v !== false);
      for (const x of this.children) if (x && typeof x === 'object') x.parent = this;
    },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener() {}, removeEventListener() {},
    focus() { const d = doc(); if (d) d.activeElement = n; },
    remove() {
      const d = doc();
      if (d && d.activeElement && n.contains && n.contains(d.activeElement)) d.activeElement = d.body;
      if (n.parent) n.parent.children = n.parent.children.filter((x) => x !== n);
    },
    contains(x) {
      if (x == null) return false;
      if (x === this) return true;
      return this.children.some((c) => c && c.contains && c.contains(x));
    },
    matches(sel) { return matches(n, sel); },
    querySelector(sel) { return n.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) {
      const out = [];
      const walk = (x) => { for (const c of x.children || []) { if (c && c.matches && c.matches(sel)) out.push(c); if (c && c.children) walk(c); } };
      walk(n);
      return out;
    },
    getClientRects() { return [{}]; },
    getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; },
    get firstChild() { return this.children[0]; },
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

const hasClass = (n, c) => String(n.className).split(/\s+/).includes(c);
// Tag names and class chains (enough for the selectors ui-deck.js uses on a drawn Deck).
const matches = (n, sel) => String(sel).split(',').some((part) => {
  part = part.trim();
  if (!part) return false;
  const tag = (part.match(/^[a-z][a-z0-9-]*/i) || [])[0];
  if (tag && String(n.tag).toLowerCase() !== tag.toLowerCase()) return false;
  return [...part.matchAll(/\.([\w-]+)/g)].map((m) => m[1]).every((c) => hasClass(n, c));
});
const flat = (n) => [n, ...(n.children || []).filter((c) => c && c.children).flatMap(flat)];
const text = (n) => (typeof n === 'string' ? n : `${n.textContent || ''}${(n.children || []).map(text).join('')}`);

// The app's own I18n is a global; the text is already the English source.
const I18n = { t: (s, vars) => String(s).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m)) };

function mount() {
  const tabs = [];
  let document = null;
  const doc = () => document;
  const node = (tag, props, children) => makeNode(tag, props, children, doc);
  const el = (tag, props = {}, children = []) => {
    const p = { ...props };
    if (p.class) { p.className = p.class; delete p.class; }
    if (p.text != null) { p.textContent = p.text; delete p.text; }
    return node(tag, p, children);
  };

  // A clock the test drives: the real 3 s interval and the 300 ms save timer are callbacks here.
  let now = 0;
  let timerId = 0;
  const timers = [];
  const intervals = [];
  const setTimeoutFake = (fn, ms = 0) => { const id = ++timerId; timers.push({ id, fn, at: now + ms }); return id; };
  const clearTimeoutFake = (id) => { const i = timers.findIndex((x) => x.id === id); if (i >= 0) timers.splice(i, 1); };
  const advance = (ms) => {
    now += ms;
    let t;
    while ((t = timers.find((x) => x.at <= now))) { timers.splice(timers.indexOf(t), 1); t.fn(); }
  };

  // Window and document listeners are real enough to start and end a pointer session.
  const winL = new Map();
  const docL = new Map();
  const addTo = (m) => (type, fn) => { const a = m.get(type) || []; a.push(fn); m.set(type, a); };
  const removeFrom = (m) => (type, fn) => { const a = m.get(type) || []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); };
  const win = (type, ev) => { for (const fn of [...(winL.get(type) || [])]) fn(ev); };
  const docEvent = (type, ev) => { for (const fn of [...(docL.get(type) || [])]) fn(ev); };

  const saves = [];
  const dev = { mix: [{ name: 'Music', level: 0.4, muted: false }], volume: 0.4, displays: [], bt: { radio: true, devices: [] }, agents: { sessions: [], usage: [] }, builds: [] };
  const UI = {
    el,
    api: {
      deckSave(l) { saves.push(JSON.parse(JSON.stringify(l))); },
      deckState: async () => JSON.parse(JSON.stringify(dev)),
      deckPick: async () => null, deckRun: async () => ({ ok: true }),
      deckApps: async () => [], deckGitHub: async () => ({ hasToken: false }),
      deckObs: async () => null, deckSetObs: async () => ({}),
    },
    tab: (def) => tabs.push(def),
    button: (label, onClick) => { const b = el('button', { text: label }); b.onclick = onClick; return b; },
    card: (title, children = []) => el('div', { class: 'card' }, children),
    row: (label, hint, controls = []) => el('div', { class: 'row' }, controls),
    segmented: () => ({ el: el('div', { class: 'seg' }), set() {} }),
    select: () => { const n = node('select'); return { el: n, options() {}, set(v) { n.value = String(v); } }; },
    slider: () => ({ el: el('div', { class: 'slider' }), set() {} }),
    switch: () => ({ el: el('input', { type: 'checkbox' }), set() {}, disable() {} }),
  };
  document = {
    head: node('head'), body: node('body'), activeElement: null, hidden: false,
    createElement: (tag) => node(tag),
    addEventListener: addTo(docL), removeEventListener: removeFrom(docL),
  };
  document.activeElement = document.body;
  const window = {
    DeckModel: M, DeckCatalog: C, DeckIcons: { svg: () => node('svg') },
    I18n, innerWidth: 1400,
    addEventListener: addTo(winL), removeEventListener: removeFrom(winL), confirm: () => true,
  };
  const context = {
    UI, window, document, I18n, navigator: { platform: 'MacIntel' },
    setTimeout: setTimeoutFake, clearTimeout: clearTimeoutFake, setInterval: (fn) => intervals.push(fn), clearInterval() {},
  };
  vm.runInNewContext(source, context, { filename });
  assert.equal(tabs.length, 1, 'the Deck page is registered once');
  const body = node('main');
  const render = tabs[0].build(body);
  const settle = async () => { await Promise.resolve(); await new Promise((r) => setImmediate(r)); };
  const tile = (label) => flat(body).find((n) => hasClass(n, 'deck-tile') && n.getAttribute('aria-label') === label);
  const cellAt = (x, y) => flat(body).find((n) => hasClass(n, 'deck-cell') && n.style.gridArea === `${y + 1} / ${x + 1}`);
  const tabByName = (name) => flat(body).find((n) => n.getAttribute && n.getAttribute('role') === 'tab' && text(n) === name);
  const fieldsByName = (name) => flat(body).filter((n) => ['input', 'textarea', 'select'].includes(n.tag) && n.getAttribute('aria-label') === name);
  const fieldByName = (name) => flat(body).find((n) => ['input', 'textarea', 'select'].includes(n.tag) && n.getAttribute('aria-label') === name);
  const transfer = () => {
    const store = {};
    const dt = {
      types: [], effectAllowed: '', dropEffect: '',
      setData(k, v) { store[k] = String(v); if (!dt.types.includes(k)) dt.types.push(k); },
      getData(k) { return store[k] || ''; },
    };
    return dt;
  };
  const drop = (n, dt) => n.ondrop({ preventDefault() {}, dataTransfer: dt });
  return { body, render, document, saves, settle, advance, tile, cellAt, tabByName, fieldByName, fieldsByName, transfer, drop, win, docEvent, dev };
}

const state = (l) => ({ deck: { layout: l, can: [], caps: {}, platform: 'mac', surface: ['Pixel'] } });
// Two 1×1 tiles on p1 with (1,0) free, and an empty p2.
const twoPages = () => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [
  { id: 'p1', name: 'One', cols: 4, rows: 4, tiles: [
    { id: 'a', x: 0, y: 0, w: 1, h: 1, label: 'Alpha', action: { k: 'volume', what: 'up' } },
    { id: 'b', x: 2, y: 0, w: 1, h: 1, label: 'Beta', action: { k: 'volume', what: 'down' } },
  ] },
  { id: 'p2', name: 'Two', cols: 4, rows: 4, tiles: [] },
] }] });
const clone = (l) => JSON.parse(JSON.stringify(l));

const results = [];
async function check(name, fn) {
  try { await fn(); results.push({ name, ok: true }); }
  catch (e) { results.push({ name, ok: false, why: (e && e.message) || String(e) }); }
}

(async () => {
  // A no-op edit queues no save: a move a tile cannot make leaves the layout as it was.
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    const a = h.tile('Alpha');
    a.onclick();
    h.advance(0);
    const again = h.tile('Alpha');
    again.onkeydown({ key: 'ArrowLeft', preventDefault() {} });
    h.advance(300);
    await check('a keyboard move into the grid edge saves nothing', () => assert.equal(h.saves.length, 0));
  }

  // A. A page tab can outlive its page: a drop on it after the phone deleted the page changes
  // nothing, so it saves nothing (and cannot drop the phone's next push).
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    const tab = h.tabByName('Two');
    assert.ok(tab, 'the second page has a tab');
    const pushed = twoPages();
    pushed.spaces[0].pages = pushed.spaces[0].pages.filter((p) => p.id !== 'p2');
    h.render(state(pushed));
    await h.settle();
    const dt = h.transfer();
    dt.setData('text/x-deck', 'a');
    h.drop(tab, dt);
    h.advance(300);
    await check('a drop on a page the phone deleted saves nothing', () => assert.equal(h.saves.length, 0));
  }

  // A. A cell that was empty when drawn now holds a tile the person never saw: no unseen swap.
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    const cell = h.cellAt(1, 0);
    assert.ok(cell, 'the empty cell is drawn');
    const pushed = twoPages();
    pushed.spaces[0].pages[0].tiles.push({ id: 'c', x: 1, y: 0, w: 1, h: 1, label: 'Gamma', action: { k: 'volume', what: 'up' } });
    h.render(state(M.normalize(pushed)));
    await h.settle();
    const dt = h.transfer();
    dt.setData('text/x-deck', 'a');
    h.drop(cell, dt);
    h.advance(300);
    await check('a drop on a cell a tile arrived in saves nothing', () => assert.equal(h.saves.length, 0));
  }

  // B. A held resize with its tile deleted by the phone: the retained key handler must not save.
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    h.tile('Alpha').onclick();
    h.advance(0);
    const src = h.tile('Alpha');
    const handle = flat(src).find((n) => hasClass(n, 'deck-resize'));
    assert.ok(handle, 'the selected tile has a resize handle');
    handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0, pointerId: 7 });
    const pushed = twoPages();
    pushed.spaces[0].pages[0].tiles = pushed.spaces[0].pages[0].tiles.filter((t) => t.id !== 'a');
    h.render(state(pushed));
    await h.settle();
    src.onkeydown({ key: 'ArrowRight', preventDefault() {} });
    h.advance(300);
    await check('a key move while resizing a tile the phone deleted saves nothing', () => assert.equal(h.saves.length, 0));
    h.win('pointerup', { pointerId: 7 });
  }

  // C. A push while a field has the keyboard is kept, even with no pending save: the next edit
  // saves it, and the field is drawn again only after it is left.
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    const name = h.fieldByName('Name');
    assert.ok(name, 'the page Name field is drawn');
    name.focus();
    const pushed = twoPages();
    pushed.spaces[0].pages[0].tiles[1].label = 'Beta from phone';
    h.render(state(pushed));
    await h.settle();
    assert.equal(h.fieldByName('Name'), name, 'the field is not replaced under the keyboard');
    name.value = 'Typed';
    name.oninput();
    h.advance(300);
    await check('a push during typing is kept and saved with the next edit', () => {
      assert.equal(h.saves.length, 1);
      assert.equal(h.saves[0].spaces[0].pages[0].tiles[1].label, 'Beta from phone');
      assert.equal(h.saves[0].spaces[0].pages[0].name, 'Typed');
    });
  }

  // D. The Name field of a page or space that a push deleted names nothing else.
  for (const kind of ['page', 'space']) {
    const h = mount();
    const two = twoPages();
    if (kind === 'space') two.spaces.push({ ...clone(two.spaces[0]), id: 's2', name: 'Second' });
    h.render(state(two));
    await h.settle();
    const fields = () => h.fieldsByName('Name');
    const field = fields()[kind === 'page' ? 0 : 1];
    assert.ok(field, `the ${kind} Name field is drawn`);
    field.focus();
    const pushed = clone(two);
    if (kind === 'page') pushed.spaces[0].pages.shift(); else pushed.spaces.shift();
    h.render(state(pushed));
    await h.settle();
    field.value = 'Typed';
    field.oninput();
    h.advance(300);
    await check(`typing in the Name of a ${kind} the phone deleted renames nothing`, () => assert.equal(h.saves.length, 0));
  }

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.ok ? '' : `: ${r.why}`}`);
  if (failed.length) process.exit(1);
  console.log('ui-deck-merge: ok');
})().catch((e) => { console.error(e); process.exit(1); });

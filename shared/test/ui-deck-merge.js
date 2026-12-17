// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/ui-deck.js and the layout pushes that arrive while a local edit waits for its save:
// - a control acting on a page, tile or cell the layout no longer has queues no save;
// - a drop rechecks the destination page and the cell it saw empty;
// - a held gesture or a deleted tile refuses a keyboard move;
// - a push that arrives while a field has the keyboard is kept, drawn after the field is left;
// - a push that arrives inside the 300 ms save window keeps both its own edit and the local
//   one, which is reapplied to it by ids (the local value winning the same field of a tile).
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
      for (const x of items.filter((v) => v != null && v !== false)) { this.children.push(x); if (x && typeof x === 'object') x.parentElement = this; }
    },
    prepend(...items) { items.reverse(); for (const x of items.filter((v) => v != null && v !== false)) { this.children.unshift(x); if (x && typeof x === 'object') x.parentElement = this; } },
    replaceChildren(...items) {
      const d = doc();
      if (d && d.activeElement && d.body && this.children.some((c) => c && c.contains && c.contains(d.activeElement))) d.activeElement = d.body;
      if (n.onReplace) n.onReplace();
      this.children = items.filter((v) => v != null && v !== false);
      for (const x of this.children) if (x && typeof x === 'object') x.parentElement = this;
    },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener() {}, removeEventListener() {},
    focus() { const d = doc(); if (d) d.activeElement = n; },
    remove() {
      const d = doc();
      if (d && d.activeElement && n.contains && n.contains(d.activeElement)) d.activeElement = d.body;
      if (n.parentElement) n.parentElement.children = n.parentElement.children.filter((x) => x !== n);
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
  for (const c of n.children) if (c && typeof c === 'object') c.parentElement = n;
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
  const runs = [];
  const dev = { mix: [{ name: 'Music', level: 0.4, muted: false }], volume: 0.4, displays: [], bt: { radio: true, devices: [] }, agents: { sessions: [], usage: [] }, builds: [] };
  const UI = {
    el,
    api: {
      deckSave(l) { saves.push(JSON.parse(JSON.stringify(l))); },
      deckState: async () => JSON.parse(JSON.stringify(dev)),
      deckPick: async () => null, deckRun: async (a) => { runs.push(JSON.parse(JSON.stringify(a))); return { ok: true }; },
      deckApps: async () => [], deckGitHub: async () => ({ hasToken: false }),
      deckObs: async () => null, deckSetObs: async () => ({}),
    },
    tab: (def) => tabs.push(def),
    button: (label, onClick) => { const b = el('button', { text: label }); b.onclick = onClick; return b; },
    card: (title, children = []) => el('div', { class: 'card' }, children),
    row: (label, hint, controls = []) => el('div', { class: 'row' }, controls),
    segmented: () => ({ el: el('div', { class: 'seg' }), set() {} }),
    select: (opts, onPick) => { const n = node('select'); n.onchange = () => onPick && onPick(n.value); return { el: n, options() {}, set(v) { n.value = String(v); } }; },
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
  return { body, render, document, saves, runs, settle, advance, tile, cellAt, tabByName, fieldByName, transfer, drop, win, docEvent, dev };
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
const pageTiles = (h, n = 0) => h.saves[n].spaces[0].pages[0].tiles;
const byId = (h, id, n = 0) => {
  for (const s of h.saves[n].spaces) for (const p of s.pages || []) { const t = p.tiles.find((x) => x.id === id); if (t) return t; }
  return undefined;
};
const button = (h, label) => flat(h.body).find((n) => n.tag === 'button' && n.textContent === label);
const sizeRadio = (h, label) => flat(h.body).find((n) => hasClass(n, 'deck-size') && text(n).includes(label));
const nameFields = (h) => flat(h.body).filter((n) => n.tag === 'input' && n.getAttribute('aria-label') === 'Name');
// Select a tile, type into its Label field, and leave the keyboard in the field (as typing does).
const typeLabel = (h, tileLabel, value) => {
  h.tile(tileLabel).onclick();
  h.advance(0);
  const f = h.fieldByName('Label');
  assert.ok(f, `the ${tileLabel} tile has a Label field`);
  f.focus();
  f.value = value;
  f.oninput();
  return f;
};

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

  // The fault: a local edit on one tile and a pushed edit on another, inside the 300 ms window.
  // Both must be saved once, and the field being typed in is not redrawn under the keyboard.
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    const field = typeLabel(h, 'Alpha', 'Alpha mine');
    const pushed = twoPages();
    pushed.spaces[0].pages[0].tiles[1].label = 'Beta from phone';
    h.render(state(pushed));
    await h.settle();
    assert.equal(h.fieldByName('Label'), field, 'the pushed layout does not replace the field being typed in');
    h.advance(300);
    await check('a push in the save window keeps the local edit and its own', () => {
      assert.equal(h.saves.length, 1, 'one save');
      assert.equal(byId(h, 'a').label, 'Alpha mine');
      assert.equal(byId(h, 'b').label, 'Beta from phone');
    });
  }

  // A real conflict, the same field of the same tile: the local edit is the later one and wins.
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    typeLabel(h, 'Alpha', 'Mine');
    const pushed = twoPages();
    pushed.spaces[0].pages[0].tiles[0].label = 'Theirs';
    pushed.spaces[0].pages[0].tiles[1].label = 'Phone';
    h.render(state(pushed));
    await h.settle();
    h.advance(300);
    await check('the same field of the same tile keeps the local value', () => {
      assert.equal(byId(h, 'a').label, 'Mine');
      assert.equal(byId(h, 'b').label, 'Phone', 'the other tile keeps the pushed edit');
    });
  }

  // A tile the phone deleted stays deleted, even with a local edit of it waiting.
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    typeLabel(h, 'Beta', 'Mine on Beta');
    const pushed = twoPages();
    pushed.spaces[0].pages[0].tiles = pushed.spaces[0].pages[0].tiles.filter((t) => t.id !== 'b');
    pushed.spaces[0].pages[0].tiles[0].label = 'Alpha phone';
    h.render(state(pushed));
    await h.settle();
    h.advance(300);
    await check('a tile the phone deleted stays deleted', () => {
      assert.equal(byId(h, 'b'), undefined);
      assert.equal(byId(h, 'a').label, 'Alpha phone');
    });
  }

  // A tile added by the phone stays, and so does a tile the local side added.
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    typeLabel(h, 'Alpha', 'Mine');
    const pushed = twoPages();
    pushed.spaces[0].pages[0].tiles.push({ id: 'c', x: 1, y: 0, w: 1, h: 1, label: 'Gamma', action: { k: 'volume', what: 'up' } });
    h.render(state(M.normalize(pushed)));
    await h.settle();
    h.advance(300);
    await check('a tile added by the phone stays', () => {
      assert.ok(byId(h, 'c'), 'the pushed tile is kept');
      assert.equal(byId(h, 'a').label, 'Mine');
    });
  }

  // Size, move and swap: each is reapplied to the pushed layout by tile id.
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    h.tile('Alpha').onclick();
    h.advance(0);
    sizeRadio(h, '2×2').onclick();
    const pushed = twoPages();
    pushed.spaces[0].pages[0].tiles[1].label = 'Beta phone';
    h.render(state(pushed));
    await h.settle();
    h.advance(300);
    await check('a size pick is kept on the pushed layout', () => {
      assert.deepEqual([byId(h, 'a').w, byId(h, 'a').h], [2, 2]);
      assert.equal(byId(h, 'b').label, 'Beta phone');
    });
  }
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    h.tile('Alpha').onclick();
    h.advance(0);
    h.tile('Alpha').onkeydown({ key: 'ArrowRight', preventDefault() {} });
    const pushed = twoPages();
    pushed.spaces[0].pages[0].tiles[1].label = 'Beta phone';
    h.render(state(pushed));
    await h.settle();
    h.advance(300);
    await check('a keyboard move is kept on the pushed layout', () => {
      assert.deepEqual([byId(h, 'a').x, byId(h, 'a').y], [1, 0]);
      assert.equal(byId(h, 'b').label, 'Beta phone');
    });
  }
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    h.tile('Alpha').onclick();
    h.advance(0);
    h.tile('Alpha').onkeydown({ key: 'ArrowRight', preventDefault() {} });
    h.tile('Alpha').onkeydown({ key: 'ArrowRight', preventDefault() {} }); // onto Beta: they swap
    const pushed = twoPages();
    pushed.spaces[0].pages[0].tiles[1].label = 'Beta phone';
    h.render(state(pushed));
    await h.settle();
    h.advance(300);
    await check('a swap is kept on the pushed layout', () => {
      assert.deepEqual([byId(h, 'a').x, byId(h, 'a').y], [2, 0]);
      assert.deepEqual([byId(h, 'b').x, byId(h, 'b').y], [1, 0]);
      assert.equal(byId(h, 'b').label, 'Beta phone');
    });
  }

  // Duplicate and delete: the tile keeps the id the edit was made with, so a reapply adds one copy.
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    h.tile('Alpha').onclick();
    h.advance(0);
    button(h, 'Duplicate').onclick();
    const pushed = twoPages();
    pushed.spaces[0].pages[0].tiles[1].label = 'Beta phone';
    h.render(state(pushed));
    await h.settle();
    h.advance(300);
    await check('a duplicate is added once to the pushed layout', () => {
      assert.equal(pageTiles(h).length, 3);
      assert.equal(new Set(pageTiles(h).map((t) => t.id)).size, 3, 'no shared id');
      assert.equal(byId(h, 'b').label, 'Beta phone');
    });
  }
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    h.tile('Beta').onclick();
    h.advance(0);
    button(h, 'Delete').onclick();
    const pushed = twoPages();
    pushed.spaces[0].pages[0].tiles[0].label = 'Alpha phone';
    h.render(state(pushed));
    await h.settle();
    h.advance(300);
    await check('a local delete is kept on the pushed layout', () => {
      assert.equal(byId(h, 'b'), undefined);
      assert.equal(byId(h, 'a').label, 'Alpha phone');
    });
  }

  // Steps: a step's pause is an edit of one tile's action, reapplied to that tile.
  {
    const macro = () => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [
      { id: 'm', x: 0, y: 0, w: 1, h: 1, label: 'Macro', action: { k: 'macro', steps: [{ action: { k: 'keys', combo: 'Mod+KeyA' }, wait: 0 }, { action: { k: 'keys', combo: 'Mod+KeyB' }, wait: 0 }] } },
      { id: 'b', x: 2, y: 0, w: 1, h: 1, label: 'Beta', action: { k: 'volume', what: 'up' } },
    ] }] }] });
    const h = mount();
    h.render(state(macro()));
    await h.settle();
    h.tile('Macro').onclick();
    h.advance(0);
    const wait = h.fieldByName('Pause before it, in milliseconds');
    assert.ok(wait, 'the step has a pause field');
    wait.value = '500';
    wait.onchange();
    const pushed = macro();
    pushed.spaces[0].pages[0].tiles[1].label = 'Beta phone';
    h.render(state(pushed));
    await h.settle();
    h.advance(300);
    await check('a step edit is kept on the pushed layout', () => {
      assert.equal(byId(h, 'm').action.steps[0].wait, 500);
      assert.equal(byId(h, 'b').label, 'Beta phone');
    });
  }

  // Spaces and pages: their names are edited the same way, the pushed tile edit kept.
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    const names = nameFields(h);
    assert.equal(names.length, 2, 'the page and the space Name fields');
    names[0].focus();
    names[0].value = 'Page mine';
    names[0].oninput();
    names[1].value = 'Space mine';
    names[1].oninput();
    const pushed = twoPages();
    pushed.spaces[0].pages[0].tiles[1].label = 'Beta phone';
    h.render(state(pushed));
    await h.settle();
    h.advance(300);
    await check('page and space names are kept on the pushed layout', () => {
      assert.equal(h.saves[0].spaces[0].pages[0].name, 'Page mine');
      assert.equal(h.saves[0].spaces[0].name, 'Space mine');
      assert.equal(byId(h, 'b').label, 'Beta phone');
    });
  }

  // An edit made while a gesture defers the redraw follows the same rule: a resize held when
  // the push lands is merged, and drawn and saved once the gesture ends.
  {
    const resizeBase = () => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [
      { id: 'p1', name: 'One', cols: 4, rows: 4, tiles: [{ id: 'one', x: 0, y: 0, w: 1, h: 1, label: 'One', action: { k: 'volume', what: 'up' } }] },
      { id: 'p2', name: 'Two', cols: 4, rows: 4, tiles: [{ id: 'b', x: 0, y: 0, w: 1, h: 1, label: 'Beta', action: { k: 'volume', what: 'up' } }] },
    ] }] });
    const h = mount();
    h.render(state(resizeBase()));
    await h.settle();
    h.tile('One').onclick();
    h.advance(0);
    const handle = flat(h.tile('One')).find((n) => hasClass(n, 'deck-resize'));
    assert.ok(handle, 'the selected tile has a resize handle');
    handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0, pointerId: 9 });
    h.win('pointermove', { pointerId: 9, clientX: 100, clientY: 100 });
    const pushed = resizeBase();
    pushed.spaces[0].pages[1].tiles[0].label = 'Beta phone';
    h.render(state(pushed));
    await h.settle();
    h.win('pointerup', { pointerId: 9 });
    h.advance(300);
    await check('a resize held when the push lands is kept with it', () => {
      assert.equal(h.saves.length, 1);
      assert.deepEqual([byId(h, 'one').w, byId(h, 'one').h], [4, 4]);
      assert.equal(byId(h, 'b').label, 'Beta phone');
    });
  }

  // A save due while the Deck tab is hidden waits, and merges both edits when it is shown.
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    typeLabel(h, 'Alpha', 'Mine');
    h.body.parentElement = { hidden: true }; // the page the Deck sits in, hidden by another tab
    const pushed = twoPages();
    pushed.spaces[0].pages[0].tiles[1].label = 'Beta phone';
    h.render(state(pushed));
    await h.settle();
    h.advance(300);
    await check('a save due while the Deck tab is hidden saves nothing', () => assert.equal(h.saves.length, 0));
    h.body.parentElement.hidden = false;
    h.render(state(pushed));
    await h.settle();
    await check('... and when shown, both edits are saved', () => {
      assert.equal(h.saves.length, 1);
      assert.equal(h.saves[0].spaces[0].pages[0].tiles[0].label, 'Mine');
      assert.equal(h.saves[0].spaces[0].pages[0].tiles[1].label, 'Beta phone');
    });
  }

  // ---- the redesign's cases (deck652-findings.md) ----

  // 1. A recorded macro survives an unrelated push (recording used to be consumed by a replay).
  {
    const macro = () => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [
      { id: 'm', x: 0, y: 0, w: 1, h: 1, label: 'Macro', action: { k: 'macro', steps: [] } },
      { id: 'b', x: 2, y: 0, w: 1, h: 1, label: 'Beta', action: { k: 'volume', what: 'up' } },
    ] }] }] });
    const h = mount();
    h.render(state(macro()));
    await h.settle();
    h.tile('Macro').onclick();
    h.advance(0);
    const rec = button(h, 'Record steps');
    rec.onclick();
    rec.onkeydown({ code: 'KeyA', key: 'a', preventDefault() {}, stopPropagation() {} });
    rec.onclick();
    const pushed = macro();
    pushed.spaces[0].pages[0].tiles[1].label = 'Beta phone';
    h.render(state(pushed));
    await h.settle();
    h.advance(300);
    await check('a recorded macro survives an unrelated push', () => {
      const m = byId(h, 'm');
      assert.equal(m.action.steps.length, 1);
      assert.equal(m.action.steps[0].action.k, 'text');
      assert.equal(m.action.steps[0].action.text, 'a');
      assert.equal(byId(h, 'b').label, 'Beta phone');
    });
  }

  // 2. The same tile id on two pages: an edit on page two changes page two only.
  {
    const dup = () => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [
      { id: 'p1', name: 'One', cols: 4, rows: 4, tiles: [{ id: 'dup', x: 0, y: 0, w: 1, h: 1, label: 'One tile', action: { k: 'text', text: 'one' } }] },
      { id: 'p2', name: 'Two', cols: 4, rows: 4, tiles: [{ id: 'dup', x: 0, y: 0, w: 1, h: 1, label: 'Two tile', action: { k: 'text', text: 'two' } }] },
    ] }] });
    const h = mount();
    h.render(state(dup()));
    await h.settle();
    h.tabByName('Two').onclick();
    h.advance(0);
    h.tile('Two tile').onclick();
    h.advance(0);
    const f = h.fieldByName('Text');
    f.focus();
    f.value = 'two mine';
    f.oninput();
    const pushed = dup();
    pushed.spaces[0].pages[0].tiles[0].action.text = 'one phone';
    h.render(state(pushed));
    await h.settle();
    h.advance(300);
    await check('the same tile id on two pages: the edit stays on its page', () => {
      assert.equal(h.saves[0].spaces[0].pages[0].tiles[0].action.text, 'one phone');
      assert.equal(h.saves[0].spaces[0].pages[1].tiles[0].action.text, 'two mine');
    });
  }
  {
    const dup = () => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [
      { id: 'p1', name: 'One', cols: 4, rows: 4, tiles: [{ id: 'dup', x: 0, y: 0, w: 1, h: 1, label: 'One tile', action: { k: 'none' } }] },
      { id: 'p2', name: 'Two', cols: 4, rows: 4, tiles: [{ id: 'dup', x: 0, y: 0, w: 1, h: 1, label: 'Two tile', action: { k: 'none' } }] },
    ] }] });
    const h = mount();
    h.render(state(dup()));
    await h.settle();
    h.tabByName('Two').onclick();
    h.advance(0);
    h.tile('Two tile').onclick();
    h.advance(0);
    button(h, 'Delete').onclick();
    const pushed = dup();
    pushed.spaces[0].pages[0].tiles[0].label = 'One phone';
    h.render(state(pushed));
    await h.settle();
    h.advance(300);
    await check('the same tile id on two pages: a delete on page two leaves page one', () => {
      assert.equal(h.saves[0].spaces[0].pages[0].tiles[0].label, 'One phone');
      assert.equal(h.saves[0].spaces[0].pages[1].tiles.length, 0);
    });
  }

  // 3. The phone adds a blank tile and cancels it while the Mac types: the second push is
  // honoured and the blank tile does not come back.
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    typeLabel(h, 'Alpha', 'Mine');
    const added = twoPages();
    added.spaces[0].pages[0].tiles.push({ id: 'c', x: 1, y: 0, w: 1, h: 1, label: '', action: { k: 'none' } });
    h.render(state(M.normalize(added)));
    await h.settle();
    h.render(state(twoPages())); // the phone cancelled it: the layout is the original again
    await h.settle();
    h.advance(300);
    await check('a phone tile added and cancelled while typing does not come back', () => {
      assert.equal(byId(h, 'c'), undefined);
      assert.equal(byId(h, 'a').label, 'Mine');
    });
  }

  // 4. Duplicate Alpha, then the phone renames Alpha: the copy stays as it was made.
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    h.tile('Alpha').onclick();
    h.advance(0);
    button(h, 'Duplicate').onclick();
    const pushed = twoPages();
    pushed.spaces[0].pages[0].tiles[0].label = 'Alpha phone';
    h.render(state(pushed));
    await h.settle();
    h.advance(300);
    await check('a copy stays as it was made when the phone renames the original', () => {
      const ts = pageTiles(h);
      assert.equal(ts.length, 3);
      assert.equal(ts.find((t) => t.id === 'a').label, 'Alpha phone');
      assert.equal(ts.find((t) => t.id !== 'a' && t.id !== 'b').label, 'Alpha');
    });
  }

  // a. Rows focused on page One, One deleted on the phone, press 2: page Two keeps its tile.
  {
    const grid = () => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [
      { id: 'p1', name: 'One', cols: 4, rows: 4, tiles: [{ id: 'a1', x: 0, y: 0, w: 1, h: 1, label: 'One tile', action: { k: 'none' } }] },
      { id: 'p2', name: 'Two', cols: 4, rows: 4, tiles: [{ id: 'b4', x: 0, y: 3, w: 1, h: 1, label: 'Fourth row', action: { k: 'none' } }] },
    ] }] });
    const h = mount();
    h.render(state(grid()));
    await h.settle();
    const rows = h.fieldByName('Rows');
    rows.focus();
    const pushed = grid();
    pushed.spaces[0].pages = pushed.spaces[0].pages.filter((p) => p.id !== 'p1');
    h.render(state(pushed));
    await h.settle();
    rows.value = '2';
    rows.onchange();
    h.advance(300);
    h.document.activeElement = h.document.body;
    h.docEvent('focusout');
    h.advance(0);
    await check('a Rows pick on a page the phone deleted leaves the other page alone', () => {
      assert.equal(h.saves.length, 0, 'the pick of a deleted page saves nothing');
      assert.ok(h.tabByName('Two'), 'page Two is drawn');
      assert.ok(h.tile('Fourth row'), 'page Two kept its fourth-row tile');
    });
  }

  // b. Name of page One focused, Two deleted on the phone, click Delete page: no throw, never
  // an empty page list, and the next letter saves nothing broken.
  {
    const two = () => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [
      { id: 'p1', name: 'One', cols: 4, rows: 4, tiles: [] }, { id: 'p2', name: 'Two', cols: 4, rows: 4, tiles: [] },
    ] }] });
    const h = mount();
    h.render(state(two()));
    await h.settle();
    const name = nameFields(h)[0];
    name.focus();
    const pushed = two();
    pushed.spaces[0].pages = pushed.spaces[0].pages.filter((p) => p.id !== 'p2');
    h.render(state(pushed));
    await h.settle();
    button(h, 'Delete page').onclick();
    h.advance(300);
    name.value = 'X';
    name.oninput();
    h.advance(300);
    await check('deleting the shown page after the phone deleted another never empties the list', () => {
      assert.ok(h.saves.length >= 1);
      for (const l of h.saves) assert.ok(l.spaces[0].pages.length >= 1, 'never an empty page list');
    });
  }

  // c. Text tile's field focused, the phone turns it into Next track, Try: it runs what was shown.
  {
    const one = (action) => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [
      { id: 't', x: 0, y: 0, w: 1, h: 1, label: 'The tile', action },
    ] }] }] });
    const h = mount();
    h.render(state(one({ k: 'text', text: 'hi' })));
    await h.settle();
    h.tile('The tile').onclick();
    h.advance(0);
    const f = h.fieldByName('Text');
    f.focus();
    h.render(state(one({ k: 'media', what: 'next' })));
    await h.settle();
    button(h, 'Try on this computer').onclick();
    await h.settle();
    await check('Try refuses when the pushed tile is another action', () => {
      assert.equal(h.runs.length, 0);
    });
  }

  // d. Output select focused, the phone turns the tile into Open app, choose a speaker: saved as
  // the output it was. A step's Wait changed, the phone turns the tile into Next track: no throw.
  {
    const one = (action) => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [
      { id: 't', x: 0, y: 0, w: 1, h: 1, label: 'The tile', action },
    ] }] }] });
    const h = mount();
    h.render(state(one({ k: 'output', id: '', name: '' })));
    await h.settle();
    h.tile('The tile').onclick();
    h.advance(0);
    const out = h.fieldByName('Output');
    out.focus();
    h.render(state(one({ k: 'app', id: 'app1', name: 'Music' })));
    await h.settle();
    out.value = 'speakerID';
    out.onchange();
    h.advance(300);
    await check('an output pick after the tile became an app saves nothing', () => {
      assert.equal(h.saves.length, 0);
    });
  }
  {
    const one = (action) => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [
      { id: 't', x: 0, y: 0, w: 1, h: 1, label: 'The tile', action },
    ] }] }] });
    const macro = { k: 'macro', steps: [{ action: { k: 'keys', combo: 'Mod+KeyA' }, wait: 0 }] };
    const h = mount();
    h.render(state(one(macro)));
    await h.settle();
    h.tile('The tile').onclick();
    h.advance(0);
    const wait = h.fieldByName('Pause before it, in milliseconds');
    assert.ok(wait, 'the step has a pause field');
    wait.focus();
    h.render(state(one({ k: 'media', what: 'next' })));
    await h.settle();
    wait.value = '500';
    await check('a step Wait committed after the tile became media does not throw', () => {
      assert.doesNotThrow(() => wait.onchange());
    });
    h.advance(300);
  }

  // f. Name of A focused in [A, B, C], A deleted on the phone, Move right: B is not moved.
  {
    const three = () => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: ['A', 'B', 'C'].map((n) => ({ id: `p${n}`, name: n, cols: 4, rows: 4, tiles: [] })) }] });
    const h = mount();
    h.render(state(three()));
    await h.settle();
    const name = nameFields(h)[0];
    name.focus();
    const pushed = three();
    pushed.spaces[0].pages = pushed.spaces[0].pages.filter((p) => p.id !== 'pA');
    h.render(state(pushed));
    await h.settle();
    button(h, 'Move right').onclick();
    h.document.activeElement = h.document.body;
    h.docEvent('focusout');
    h.advance(0);
    await check('Move right after the phone deleted the shown page moves nothing else', () => {
      assert.ok(h.tabByName('B') && h.tabByName('C'), 'B and C are still there');
      assert.equal(h.tabByName('A'), undefined, 'A is gone');
    });
  }

  // 5. A save moves the base to what was saved: a rename the phone undoes next is not restored,
  // and an echo push (the layout this page already shows) clears a push kept aside, so a tile
  // deleted here stays deleted.
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    typeLabel(h, 'Alpha', 'Mine');
    h.document.activeElement = h.document.body; // the field is left
    h.advance(300);
    assert.equal(h.saves.length, 1, 'the rename is saved');
    const pushed = twoPages(); // the phone puts the label back and edits another tile
    pushed.spaces[0].pages[0].tiles[1].label = 'Beta phone';
    h.render(state(pushed));
    await h.settle();
    typeLabel(h, 'Beta phone', 'Beta mine');
    h.advance(300);
    await check('a rename the phone undid is not restored by the next save', () => {
      assert.equal(h.saves.length, 2);
      assert.equal(byId(h, 'a', 1).label, 'Alpha');
      assert.equal(byId(h, 'b', 1).label, 'Beta mine');
    });
  }
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    typeLabel(h, 'Alpha', 'Mine'); // a local rename, the field keeps the keyboard
    const deleted = twoPages();
    deleted.spaces[0].pages[0].tiles = deleted.spaces[0].pages[0].tiles.filter((t) => t.id !== 'b');
    h.render(state(deleted)); // the phone deletes Beta: kept aside while typing
    await h.settle();
    const back = twoPages();
    back.spaces[0].pages[0].tiles[0].label = 'Mine';
    // A push as the computer sends it is normalized, so this one is exactly what the page shows.
    h.render(state(M.normalize(back))); // the phone puts Beta back
    await h.settle();
    h.document.activeElement = h.document.body;
    h.advance(300);
    await check('an echo push replaces one kept aside: the tile it had deleted stays', () => {
      assert.ok(byId(h, 'b'), 'Beta is still there');
      assert.equal(byId(h, 'a').label, 'Mine');
    });
  }

  // 6. A save still waiting when the Deck window is hidden or closed is sent now: the page may
  // never be shown again to send it.
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    typeLabel(h, 'Alpha', 'Mine');
    h.document.hidden = true;
    h.docEvent('visibilitychange', {});
    h.advance(300); // the timer was cleared: no second save
    await check('a save due when the window is hidden is saved', () => {
      assert.equal(h.saves.length, 1);
      assert.equal(byId(h, 'a').label, 'Mine');
    });
    h.document.hidden = false;
  }
  {
    const h = mount();
    h.render(state(twoPages()));
    await h.settle();
    typeLabel(h, 'Alpha', 'Mine');
    h.win('pagehide', {});
    h.advance(300);
    await check('a save due when the window closes is saved', () => assert.equal(h.saves.length, 1));
  }

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.ok ? '' : `: ${r.why}`}`);
  if (failed.length) process.exit(1);
  console.log('ui-deck-merge: ok');
})().catch((e) => { console.error(e); process.exit(1); });

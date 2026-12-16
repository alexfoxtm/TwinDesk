// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Deck's 3 s widget refresh interacting with a held gesture:
//   - a tile drag (HTML5 dragstart … drop / dragend) must not have its source detached by a
//     refresh, or the browser cancels the drag;
//   - a corner resize (pointerdown … pointermove … pointerup) must not be rebuilt by a refresh,
//     a canceled pointer must end the session, and only the pointer that started it may move
//     or end it;
//   - a changed fetch that lands during a gesture is deferred, not lost: it is drawn once the
//     gesture ends through the normal guarded paint (a field being typed in is left alone, and
//     the tile that had the keyboard gets it back), and an unchanged fetch still draws nothing;
//   - every other redraw route is deferred the same way while a gesture is held (a device
//     layout push, a side's async redraw), and a drag source that left the page is cleared
//     instead of holding the refresh forever;
//   - a resize that changed the size updates the side's Size controls when it ends by release,
//     cancel or blur, without replacing a Label field focused meanwhile: the checked size and
//     the single tab stop move with it, picking the size it just set queues no save, and the
//     size it left is still offered and still picks;
//   - the window losing focus releases the handlers instead of holding the refresh forever.
// The synthetic DOM and stand-in UI kit follow shared/test/ui-deck-refresh.js.
// Run with: node shared/test/ui-deck-drag-refresh.js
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

// ---- a synthetic DOM ------------------------------------------------------------------------
function makeNode(tag, props = {}, children = [], doc = () => null) {
  const style = { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } };
  const n = {
    tag, className: '', textContent: '', value: '', hidden: false, disabled: false,
    attrs: {}, children: [], style, parent: null,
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
    getBoundingClientRect() { return { left: 0, top: 0, right: 700, bottom: 400, width: 700, height: 400 }; },
    scrollIntoView() {},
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
const matches = (n, sel) => String(sel).split(',').some((part) => {
  part = part.trim();
  if (!part) return false;
  const tag = (part.match(/^[a-z][a-z0-9-]*/i) || [])[0];
  if (tag && String(n.tag).toLowerCase() !== tag.toLowerCase()) return false;
  return [...part.matchAll(/\.([\w-]+)/g)].map((m) => m[1]).every((c) => hasClass(n, c));
});
const flat = (n) => [n, ...(n.children || []).filter((c) => c && c.children).flatMap(flat)];

const I18n = { t: (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m)) };

// ---- mounting the real page -----------------------------------------------------------------
function mount() {
  const tabs = [];
  const stats = { created: 0, replaced: 0 };
  const reset = () => { stats.created = 0; stats.replaced = 0; };
  const counts = () => ({ created: stats.created, replaced: stats.replaced });
  let document = null;
  const doc = () => document;
  const node = (tag, props, children) => { stats.created++; const n = makeNode(tag, props, children, doc); n.onReplace = () => { stats.replaced++; }; return n; };
  const el = (tag, props = {}, children = []) => {
    const p = { ...props };
    if (p.class) { p.className = p.class; delete p.class; }
    if (p.text != null) { p.textContent = p.text; delete p.text; }
    return node(tag, p, children);
  };

  // The real 3 s interval and 300 ms save timer, driven by the test.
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
  const winCount = (type) => (winL.get(type) || []).length;
  const docEvent = (type, ev) => { for (const fn of [...(docL.get(type) || [])]) fn(ev); };
  const docCount = (type) => (docL.get(type) || []).length;

  const saves = [];
  let dev = { mix: [{ name: 'Music', level: 0.4, muted: false }], volume: 0.4, displays: [], bt: { radio: true, devices: [] }, agents: { sessions: [], usage: [] }, builds: [] };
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
  const tick = () => { for (const fn of intervals) fn(); };
  const tile = (label) => flat(body).find((n) => hasClass(n, 'deck-tile') && n.getAttribute('aria-label') === label);
  const stage = () => flat(body).find((n) => hasClass(n, 'deck-stage'));
  const cellAt = (x, y) => flat(body).find((n) => hasClass(n, 'deck-cell') && n.style.gridArea === `${y + 1} / ${x + 1}`);
  const page = () => saves.length ? saves[saves.length - 1].spaces[0].pages[0] : null;
  const transfer = () => {
    const store = {};
    const dt = {
      types: [], effectAllowed: '', dropEffect: '',
      setData(k, v) { store[k] = String(v); if (!dt.types.includes(k)) dt.types.push(k); },
      getData(k) { return store[k] || ''; },
    };
    return dt;
  };
  return {
    body, render, document, stats, reset, counts, saves, settle, tick, advance, tile, stage, cellAt, page,
    win, winCount, docEvent, docCount, transfer, dev: () => dev, el,
  };
}

const layout = () => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [
  { id: 'mix', x: 0, y: 0, w: 2, h: 2, label: 'Mixer', action: { k: 'widget', what: 'mixer' } },
  { id: 'other', x: 5, y: 3, label: 'Volume', action: { k: 'volume', what: 'up' } },
] }] }] });
// A page with no widget: its 3 s interval never fetches, so only a resize's own end can update
// the side.
const plain = () => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [
  { id: 'other', x: 0, y: 0, w: 2, h: 2, label: 'Volume', action: { k: 'volume', what: 'up' } },
] }] }] });
// A build tile: its side asks deckGitHub() once, whose answer arrives asynchronously.
const withBuild = () => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [
  { id: 'bld', x: 0, y: 0, w: 2, h: 2, label: 'Build', action: { k: 'widget', what: 'build' } },
  { id: 'mix', x: 2, y: 2, w: 2, h: 2, label: 'Mixer', action: { k: 'widget', what: 'mixer' } },
] }] }] });
// One 1x1 tile with room around it, for a resize that changes its size.
const small = () => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [
  { id: 'one', x: 0, y: 0, w: 1, h: 1, label: 'One', action: { k: 'volume', what: 'up' } },
] }] }] });
const sideButton = (h, prefix) => flat(h.body).find((n) => n.tag === 'button' && String(n.textContent).startsWith(prefix));
const state = (l) => ({ deck: { layout: l, can: [], caps: {}, platform: 'mac', surface: ['Pixel'] } });
const barWidth = (n) => { const bar = flat(n).find((x) => hasClass(x, 'deck-tile-bar')); return bar && bar.firstChild && bar.firstChild.style.width; };
const sizeOn = (h) => {
  const b = flat(h.body).find((n) => hasClass(n, 'deck-size') && n.attrs['aria-checked'] === 'true');
  return b ? b.children[b.children.length - 1].textContent : null;
};
const sizeRadios = (body) => flat(body).filter((n) => hasClass(n, 'deck-size'));
const radioLabel = (n) => n.children[n.children.length - 1].textContent;
const checkedRadios = (body) => sizeRadios(body).filter((n) => n.getAttribute('aria-checked') === 'true');
const tabStops = (body) => sizeRadios(body).filter((n) => n.getAttribute('tabindex') === '0');
const radio = (body, label) => sizeRadios(body).find((n) => radioLabel(n) === label);
// Select a tile and resize it by dragging its corner handle to a cell (100 px cells here).
const resizeTile = (h, label, clientX, clientY, pointerId = 31) => {
  h.tile(label).onclick();
  h.advance(0);
  const handle = flat(h.tile(label)).find((n) => hasClass(n, 'deck-resize'));
  assert.ok(handle, 'the selected tile has a resize handle');
  handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0, pointerId });
  h.win('pointermove', { pointerId, clientX, clientY });
  h.advance(300);
};

const results = [];
async function check(name, fn) {
  try { await fn(); results.push({ name, ok: true }); }
  catch (e) { results.push({ name, ok: false, why: (e && e.message) || String(e) }); }
}

(async () => {
  // 1. Baseline: the digest still skips an unchanged fetch and draws a changed one.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    h.tile('Volume').focus();
    h.reset();
    h.tick();
    await h.settle();
    await check('an unchanged 3 s tick draws nothing', () => assert.deepEqual(h.counts(), { created: 0, replaced: 0 }));
    h.dev().mix[0].level = 0.6;
    h.reset();
    h.tick();
    await h.settle();
    await check('a changed 3 s tick draws and shows the new level', () => {
      assert.ok(h.stats.created > 0, 'the changed fetch draws');
      assert.equal(barWidth(h.tile('Mixer')), '60%');
    });
  }

  // 2. A resize held by the pointer: a refresh must not rebuild the grid under it, the session
  //    must survive, and the deferred state must be drawn once it ends.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    h.tile('Mixer').onclick();
    h.advance(0);
    const handle = flat(h.tile('Mixer')).find((n) => hasClass(n, 'deck-resize'));
    assert.ok(handle, 'the selected tile has a resize handle');
    handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0 });
    h.win('pointermove', { clientX: 200, clientY: 200 });
    h.advance(300);
    assert.equal(h.page().tiles.find((t) => t.id === 'mix').w, 3, 'the first move resized to 3 wide');

    h.reset();
    h.tick();
    await h.settle();
    await check('an unchanged tick during a resize hold draws nothing', () => assert.deepEqual(h.counts(), { created: 0, replaced: 0 }));

    h.dev().mix[0].level = 0.9;
    h.reset();
    h.tick();
    await h.settle();
    await check('a changed tick during a resize hold draws nothing (deferred)', () => assert.deepEqual(h.counts(), { created: 0, replaced: 0 }));

    const savesBefore = h.saves.length;
    h.win('pointermove', { clientX: 300, clientY: 300 });
    h.advance(300);
    await check('the pointer session still follows the pointer after the tick', () => {
      assert.ok(h.saves.length > savesBefore, 'the move was saved');
      const tl = h.page().tiles.find((t) => t.id === 'mix');
      assert.deepEqual([tl.w, tl.h], [4, 4]);
    });

    h.win('pointerup', {});
    h.reset();
    const afterUp = h.saves.length;
    h.win('pointermove', { clientX: 100, clientY: 100 });
    h.advance(300);
    await check('after release a later pointermove changes nothing', () => assert.equal(h.saves.length, afterUp));

    h.tick();
    await h.settle();
    await check('the deferred changed state is drawn once the gesture ends', () => assert.equal(barWidth(h.tile('Mixer')), '90%'));
  }

  // 3. A canceled pointer (pointercancel: the OS took the pointer away) must end the session.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    h.tile('Mixer').onclick();
    h.advance(0);
    const handle = flat(h.tile('Mixer')).find((n) => hasClass(n, 'deck-resize'));
    handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0 });
    h.win('pointermove', { clientX: 200, clientY: 200 });
    h.advance(300);
    h.dev().mix[0].level = 0.9;
    h.tick();
    await h.settle();
    h.win('pointercancel', {});
    const saves = h.saves.length;
    h.win('pointermove', { clientX: 300, clientY: 300 });
    h.advance(300);
    await check('a canceled pointer ends the resize session', () => assert.equal(h.saves.length, saves));
    h.tick();
    await h.settle();
    await check('and the deferred changed state is still drawn after the cancel', () => assert.equal(barWidth(h.tile('Mixer')), '90%'));
  }

  // 4. A tile drag held by the browser: a changed refresh must not detach the drag source
  //    (a detached source cancels the native drag), and an unchanged one draws nothing either.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    const src = h.tile('Volume');
    const dt = h.transfer();
    src.ondragstart({ dataTransfer: dt });

    h.reset();
    h.tick();
    await h.settle();
    await check('an unchanged tick during a tile drag draws nothing', () => assert.deepEqual(h.counts(), { created: 0, replaced: 0 }));

    h.dev().mix[0].level = 0.9;
    h.reset();
    h.tick();
    await h.settle();
    await check('a changed tick during a tile drag draws nothing (the source is not detached)', () => {
      assert.deepEqual(h.counts(), { created: 0, replaced: 0 });
      assert.ok(h.stage().contains(src), 'the drag source is still in the page');
    });

    const savesBeforeEnd = h.saves.length;
    src.ondragend({});
    h.advance(300);
    await check('a canceled tile drag moves nothing', () => assert.equal(h.saves.length, savesBeforeEnd));

    h.tick();
    await h.settle();
    await check('after the drag ends the changed widget is drawn', () => assert.equal(barWidth(h.tile('Mixer')), '90%'));
  }

  // 5. A normal drag and drop (no refresh in between) still moves the tile and saves it.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    const src = h.tile('Volume');
    const dt = h.transfer();
    src.ondragstart({ dataTransfer: dt });
    const cell = h.cellAt(6, 0);
    assert.ok(cell, 'the target cell is drawn');
    cell.ondragover({ preventDefault() {}, dataTransfer: dt });
    cell.ondrop({ preventDefault() {}, dataTransfer: dt });
    h.advance(300);
    await check('a drop still moves the tile to the cell', () => {
      const tl = h.page().tiles.find((t) => t.id === 'other');
      assert.deepEqual([tl.x, tl.y], [6, 0]);
    });
  }

  // 6. Only the pointer that started a resize session moves or ends it: a second finger's
  //    move, up or cancel is ignored, and the first pointer's own release still ends it.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    h.tile('Mixer').onclick();
    h.advance(0);
    const handle = flat(h.tile('Mixer')).find((n) => hasClass(n, 'deck-resize'));
    handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0, pointerId: 29 });
    h.win('pointermove', { pointerId: 42, clientX: 300, clientY: 300 });
    h.win('pointerup', { pointerId: 42 });
    h.win('pointercancel', { pointerId: 42 });
    h.advance(300);
    await check('a second pointer cannot move or end the resize session', () => assert.equal(h.saves.length, 0));
    h.win('pointermove', { pointerId: 29, clientX: 200, clientY: 200 });
    h.advance(300);
    await check('the pointer that started it still moves it', () => {
      const tl = h.page().tiles.find((t) => t.id === 'mix');
      assert.deepEqual([tl.w, tl.h], [3, 3]);
    });
    h.win('pointerup', { pointerId: 29 });
    const saves = h.saves.length;
    h.win('pointermove', { pointerId: 29, clientX: 300, clientY: 300 });
    h.advance(300);
    await check('and after its own release later moves change nothing', () => assert.equal(h.saves.length, saves));
  }

  // 7. A deferred draw is the normal guarded paint: it gives the tile that had the keyboard
  //    its focus back on the new nodes, and shows the latest fetch, not the one that was
  //    deferred first.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    h.tile('Mixer').onclick();
    h.advance(0);
    const src = h.tile('Mixer');
    h.tile('Volume').focus();
    src.ondragstart({ dataTransfer: h.transfer() });
    h.dev().mix[0].level = 0.81;
    h.tick();
    await h.settle();
    h.dev().mix[0].level = 0.61;
    h.tick();
    await h.settle();
    src.ondragend({});
    await check('a deferred draw keeps the keyboard on the tile that had it', () => {
      assert.equal(h.document.activeElement.getAttribute('aria-label'), 'Volume');
      assert.ok(h.stage().contains(h.document.activeElement), 'the focused tile is in the page');
    });
    await check('and draws the latest fetch, not the first deferred one', () => assert.equal(barWidth(h.tile('Mixer')), '61%'));
  }

  // 8. A field focused after the fetch landed is never replaced by the deferred draw; the
  //    value is drawn on the next tick once the field is left.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    h.tile('Mixer').onclick();
    h.advance(0);
    const src = h.tile('Mixer');
    src.ondragstart({ dataTransfer: h.transfer() });
    h.dev().mix[0].level = 0.61;
    h.tick();
    await h.settle();
    const label = flat(h.body).find((n) => n.tag === 'input' && n.getAttribute('aria-label') === 'Label');
    assert.ok(label, 'the selected tile has a Label field');
    label.focus();
    src.ondragend({});
    await check('a deferred draw leaves the field being typed in alone', () => {
      assert.ok(h.document.activeElement === label, 'the field keeps the keyboard');
      assert.ok(flat(h.body).includes(label), 'the field is still in the page');
    });
    h.document.activeElement = h.document.body;
    h.tick();
    await h.settle();
    await check('and draws the deferred value once the field is left', () => assert.equal(barWidth(h.tile('Mixer')), '61%'));
  }

  // 9. A canceled resize before any move draws the latest fetch, saves nothing extra and
  //    keeps the focused tile.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    h.tile('Mixer').onclick();
    h.advance(0);
    h.tile('Volume').focus();
    const handle = flat(h.tile('Mixer')).find((n) => hasClass(n, 'deck-resize'));
    handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0, pointerId: 29 });
    h.dev().mix[0].level = 0.81;
    h.tick();
    await h.settle();
    h.dev().mix[0].level = 0.61;
    h.tick();
    await h.settle();
    const saves = h.saves.length;
    h.win('pointercancel', { pointerId: 29 });
    await check('a canceled resize before a move draws the latest value, saves nothing and keeps the focused tile', () => {
      assert.equal(barWidth(h.tile('Mixer')), '61%');
      assert.equal(h.saves.length, saves);
      assert.equal(h.document.activeElement.getAttribute('aria-label'), 'Volume');
    });
  }

  // 10. The window losing focus can swallow a pointer's end: it must release the handlers so
  //     the refresh is not held forever, and draw what was deferred.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    h.tile('Mixer').onclick();
    h.advance(0);
    const handle = flat(h.tile('Mixer')).find((n) => hasClass(n, 'deck-resize'));
    handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0, pointerId: 29 });
    h.win('pointermove', { pointerId: 29, clientX: 200, clientY: 200 });
    h.advance(300);
    h.dev().mix[0].level = 0.9;
    h.tick();
    await h.settle();
    const saves = h.saves.length;
    h.win('blur', {});
    await check('a window blur releases the resize handlers and draws the deferred state', () => {
      assert.equal(barWidth(h.tile('Mixer')), '90%');
      h.win('pointermove', { pointerId: 29, clientX: 300, clientY: 300 });
      h.advance(300);
      assert.equal(h.saves.length, saves);
    });
  }
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    const src = h.tile('Mixer');
    src.ondragstart({ dataTransfer: h.transfer() });
    h.dev().mix[0].level = 0.9;
    h.tick();
    await h.settle();
    h.win('blur', {});
    await check('a window blur during a tile drag releases it and draws the deferred state', () => assert.equal(barWidth(h.tile('Mixer')), '90%'));
  }

  // 11. One gesture owns the pointer: a second pointerdown while a resize is held installs no
  //     second session, so it can neither resize and save nor end the first pointer's session.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    h.tile('Mixer').onclick();
    h.advance(0);
    const handle = flat(h.tile('Mixer')).find((n) => hasClass(n, 'deck-resize'));
    handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0, pointerId: 29 });
    const moves = h.winCount('pointermove');
    handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0, pointerId: 42 });
    await check('a second pointerdown during a resize installs no second session', () => assert.equal(h.winCount('pointermove'), moves));
    h.win('pointermove', { pointerId: 42, clientX: 300, clientY: 300 });
    h.advance(300);
    await check('and the second pointer cannot resize or save', () => assert.equal(h.saves.length, 0));
    h.win('pointercancel', { pointerId: 42 });
    h.win('pointermove', { pointerId: 29, clientX: 200, clientY: 200 });
    h.advance(300);
    await check('while the first pointer still owns the session', () => assert.ok(h.saves.length > 0, 'the first pointer still moves it'));
  }

  // 12. An unchanged refresh leaves nothing deferred, so a canceled pointer must not rebuild the
  //     side: a Label field focused after the fetch landed keeps the keyboard and its node.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    h.tile('Mixer').onclick();
    h.advance(0);
    const handle = flat(h.tile('Mixer')).find((n) => hasClass(n, 'deck-resize'));
    handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0, pointerId: 29 });
    const label = flat(h.body).find((n) => n.tag === 'input' && n.getAttribute('aria-label') === 'Label');
    assert.ok(label, 'the selected tile has a Label field');
    label.focus();
    h.reset();
    h.tick();
    await h.settle();
    h.win('pointercancel', { pointerId: 29 });
    await check('an unchanged refresh then a pointercancel leaves the newly focused field alone', () => {
      assert.ok(h.document.activeElement === label, 'the field keeps the keyboard');
      assert.ok(flat(h.body).includes(label), 'the field is still in the page');
      assert.deepEqual(h.counts(), { created: 0, replaced: 0 });
    });
  }

  // 13. A blur with no dragend and unchanged data still ends the drag: the source loses
  //     .dragging, its blur handler is released, and the next changed refresh draws again.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    const src = h.tile('Volume');
    src.ondragstart({ dataTransfer: h.transfer() });
    assert.ok(hasClass(src, 'dragging'), 'the source is marked dragging');
    h.win('blur', {});
    await check('a blur during an unchanged tile drag clears the drag state and its handlers', () => {
      assert.ok(!hasClass(src, 'dragging'), 'the source is no longer marked dragging');
      assert.equal(h.winCount('blur'), 0, 'the blur handler is released');
      assert.equal(h.winCount('pointermove'), 0, 'no pointer handler is left');
    });
    h.dev().mix[0].level = 0.9;
    h.reset();
    h.tick();
    await h.settle();
    await check('and the next changed refresh draws again', () => assert.equal(barWidth(h.tile('Mixer')), '90%'));
  }

  // 14. A resize ended by the window losing focus still updates the side's Size controls: on a
  //     page with no widget nothing else redraws, so a stale radio would stay wrong forever.
  {
    const h = mount();
    h.render(state(plain()));
    await h.settle();
    h.tile('Volume').onclick();
    h.advance(0);
    const handle = flat(h.tile('Volume')).find((n) => hasClass(n, 'deck-resize'));
    assert.ok(handle, 'the selected tile has a resize handle');
    handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0, pointerId: 29 });
    h.win('pointermove', { pointerId: 29, clientX: 250, clientY: 150 });
    h.advance(300);
    assert.deepEqual([h.page().tiles.find((t) => t.id === 'other').w, h.page().tiles.find((t) => t.id === 'other').h], [3, 2], 'the move saved 3×2');
    h.win('blur', {});
    await check('a window blur after a resize shows the saved size in the Size controls', () => assert.equal(sizeOn(h), '3×2'));
  }

  // 15. A resize released while the Label field holds the keyboard updates the Size controls in
  //     place: the field is not replaced, so it keeps the keyboard.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    h.tile('Mixer').onclick();
    h.advance(0);
    const handle = flat(h.tile('Mixer')).find((n) => hasClass(n, 'deck-resize'));
    handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0, pointerId: 29 });
    h.tick();
    await h.settle();
    const label = flat(h.body).find((n) => n.tag === 'input' && n.getAttribute('aria-label') === 'Label');
    assert.ok(label, 'the selected tile has a Label field');
    label.focus();
    h.win('pointermove', { pointerId: 29, clientX: 250, clientY: 150 });
    h.advance(300);
    assert.deepEqual([h.page().tiles.find((t) => t.id === 'mix').w, h.page().tiles.find((t) => t.id === 'mix').h], [3, 2], 'the move saved 3×2');
    h.win('pointerup', { pointerId: 29 });
    await check('a pointerup after a resize updates the Size controls and keeps the focused Label', () => {
      assert.ok(h.document.activeElement === label, 'the field keeps the keyboard');
      assert.ok(flat(h.body).includes(label), 'the field is still in the page');
      assert.equal(sizeOn(h), '3×2');
    });
  }

  // 16. The same for a canceled pointer: it ends the session like a release (the saved size
  //     stands) but never rebuilds the side under the field being typed in.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    h.tile('Mixer').onclick();
    h.advance(0);
    const handle = flat(h.tile('Mixer')).find((n) => hasClass(n, 'deck-resize'));
    handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0, pointerId: 29 });
    h.tick();
    await h.settle();
    const label = flat(h.body).find((n) => n.tag === 'input' && n.getAttribute('aria-label') === 'Label');
    assert.ok(label, 'the selected tile has a Label field');
    label.focus();
    h.win('pointermove', { pointerId: 29, clientX: 250, clientY: 150 });
    h.advance(300);
    const saves = h.saves.length;
    h.win('pointercancel', { pointerId: 29 });
    await check('a pointercancel after a resize updates the Size controls, keeps the Label and the saved size', () => {
      assert.ok(h.document.activeElement === label, 'the field keeps the keyboard');
      assert.ok(flat(h.body).includes(label), 'the field is still in the page');
      assert.equal(sizeOn(h), '3×2');
      assert.equal(h.saves.length, saves, 'the cancel does not save again');
      assert.deepEqual([h.page().tiles.find((t) => t.id === 'mix').w, h.page().tiles.find((t) => t.id === 'mix').h], [3, 2]);
    });
  }

  // 17. A resize updates the Size radios in place, so their single tab stop and their live
  //     checked state move with it: the size just set is the tab stop and picking it is a
  //     no-op, while the size it left is still offered and still picks.
  {
    const h = mount();
    h.render(state(plain()));
    await h.settle();
    resizeTile(h, 'Volume', 250, 150);
    h.win('pointerup', { pointerId: 31 });
    await check('after a resize the checked size and the tab stop are the saved size', () => {
      assert.deepEqual(checkedRadios(h.body).map(radioLabel), ['3×2']);
      assert.deepEqual(tabStops(h.body).map(radioLabel), ['3×2'], 'the checked size is the only tab stop');
    });
    const saves = h.saves.length;
    radio(h.body, '3×2').onclick();
    h.advance(300);
    await check('picking the size a resize just set queues no save', () => assert.equal(h.saves.length, saves));
    const smaller = radio(h.body, '2×2');
    await check('the size the tile left is still offered', () => assert.equal(smaller.disabled, false));
    smaller.onclick();
    h.advance(300);
    await check('and picking it resizes back and saves', () => {
      assert.deepEqual(checkedRadios(h.body).map(radioLabel), ['2×2']);
      assert.equal(h.saves.length, saves + 1);
    });
  }

  // 18. A resize to a size no radio lists leaves none checked, and the first usable size is the
  //     one tab stop, as on a first draw.
  {
    const h = mount();
    h.render(state(plain()));
    await h.settle();
    resizeTile(h, 'Volume', 350, 250);
    h.win('pointerup', { pointerId: 31 });
    await check('a resize to an unlisted size leaves the first usable size as the tab stop', () => {
      assert.deepEqual([h.page().tiles[0].w, h.page().tiles[0].h], [4, 3], 'the move saved 4×3');
      assert.deepEqual(checkedRadios(h.body).map(radioLabel), [], 'no radio claims a size it does not show');
      assert.deepEqual(tabStops(h.body).map(radioLabel), ['1×1'], 'the first usable size is the tab stop');
    });
  }

  // 19. A device layout push is a redraw route too: during a held tile drag it is deferred like
  //     the 3 s refresh, so the drag source is not detached (the browser would fire no dragend
  //     on it). Ending the gesture draws the pushed layout, and a resize starts again.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    const src = h.tile('Volume');
    src.ondragstart({ dataTransfer: h.transfer() });
    const pushed = layout();
    pushed.spaces[0].pages[0].tiles[1].label = 'Vol2';
    h.reset();
    h.render(state(pushed));
    await h.settle();
    await check('a layout push during a tile drag draws nothing and keeps the source', () => {
      assert.deepEqual(h.counts(), { created: 0, replaced: 0 });
      assert.ok(h.stage().contains(src), 'the drag source is still in the page');
    });
    // No dragend comes from a held drag: the window losing focus ends it, as it would in a browser.
    h.win('blur', {});
    await check('after the drag ends the pushed layout is drawn', () => assert.ok(h.tile('Vol2'), 'the pushed label is in the page'));
    h.tile('Mixer').onclick();
    h.advance(0);
    const handle = flat(h.tile('Mixer')).find((n) => hasClass(n, 'deck-resize'));
    const before = h.winCount('pointermove');
    handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0, pointerId: 7 });
    await check('and a resize still starts after it', () => assert.equal(h.winCount('pointermove'), before + 1));
    h.win('pointercancel', { pointerId: 7 });
    h.dev().mix[0].level = 0.9;
    h.reset();
    h.tick();
    await h.settle();
    await check('and the next changed refresh paints', () => assert.equal(barWidth(h.tile('Mixer')), '90%'));
  }

  // 20. A side's async redraw (the GitHub token field asks deckGitHub once) is deferred too: it
  //     must not replace nodes under a held drag. Its answer is painted with the next draw.
  {
    const h = mount();
    h.render(state(withBuild()));
    await h.settle();
    h.tile('Build').onclick(); // selects it: its side asks deckGitHub, unanswered until settle
    h.advance(0);
    const src = h.tile('Build');
    src.ondragstart({ dataTransfer: h.transfer() });
    h.reset();
    await h.settle(); // the answer arrives mid-drag
    await check('a deckGitHub draw during a tile drag draws nothing', () => assert.deepEqual(h.counts(), { created: 0, replaced: 0 }));
    h.win('blur', {});
    await check('and the drag ends, so a resize starts', () => {
      const handle = flat(h.tile('Build')).find((n) => hasClass(n, 'deck-resize'));
      const before = h.winCount('pointermove');
      handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0, pointerId: 8 });
      assert.equal(h.winCount('pointermove'), before + 1);
      h.win('pointercancel', { pointerId: 8 });
    });
    h.dev().mix[0].level = 0.9;
    h.reset();
    h.tick();
    await h.settle();
    await check('and the next changed refresh paints', () => assert.equal(barWidth(h.tile('Mixer')), '90%'));
  }

  // 21. A drag source that left the page (no dragend will ever come) is cleared by the next
  //     refresh instead of holding it forever: the changed fetch paints and the blur handler
  //     is released.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    const src = h.tile('Volume');
    src.ondragstart({ dataTransfer: h.transfer() });
    src.remove();
    h.dev().mix[0].level = 0.9;
    h.reset();
    h.tick();
    await h.settle();
    await check('a detached drag source is cleared and the changed refresh paints', () => {
      assert.equal(barWidth(h.tile('Mixer')), '90%');
      assert.equal(h.winCount('blur'), 0, 'the drag blur handler is released');
    });
  }

  // 22. A side control that was drawn before a resize acts on the tile as it is now, not on the
  //     node it closed over: Duplicate copies the size the resize just set.
  {
    const h = mount();
    h.render(state(small()));
    await h.settle();
    resizeTile(h, 'One', 150, 150); // 2x2 with 100x100 cells
    h.win('pointerup', { pointerId: 31 });
    const dup = sideButton(h, 'Duplicate');
    assert.ok(dup, 'the side has a Duplicate button');
    dup.onclick();
    h.advance(300);
    await check('Duplicate copies the size a resize just set', () => {
      const tiles = h.page().tiles;
      assert.equal(tiles.length, 2, 'the tile was copied');
      const copy = tiles.find((x) => x.id !== 'one');
      assert.deepEqual([copy.w, copy.h], [2, 2]);
    });
  }

  // 23. A drop of a tile the phone deleted changes and saves nothing, so the phone's next push
  //     is not dropped behind a queued save.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    const src = h.tile('Volume');
    const dt = h.transfer();
    src.ondragstart({ dataTransfer: dt });
    const pushed = layout();
    pushed.spaces[0].pages[0].tiles = pushed.spaces[0].pages[0].tiles.filter((x) => x.id !== 'other');
    h.render(state(pushed)); // deferred; L now has no 'other'
    const cell = h.cellAt(6, 0);
    cell.ondragover({ preventDefault() {}, dataTransfer: dt });
    const saves = h.saves.length;
    cell.ondrop({ preventDefault() {}, dataTransfer: dt });
    // The phone's next push arrives inside the 300 ms a buggy save would hold.
    const next = layout();
    next.spaces[0].pages[0].tiles = [
      ...next.spaces[0].pages[0].tiles.filter((x) => x.id !== 'other'),
      { id: 'fresh', x: 3, y: 0, label: 'Fresh', action: { k: 'volume', what: 'up' } },
    ];
    h.render(state(next));
    h.advance(300);
    await check('a drop of a deleted tile saves nothing and cleans the cell up', () => {
      assert.equal(h.saves.length, saves, 'no save was queued');
      assert.equal(hasClass(cell, 'over'), false, 'the drop mark is gone');
      assert.equal(h.winCount('blur'), 0, 'the drag handlers are released');
    });
    await check('and the phone’s next push is applied, not lost', () => assert.ok(h.tile('Fresh'), 'the new tile is drawn'));
  }

  // 24. A resize gesture whose tile the phone deleted ends without a change or a save.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    h.tile('Volume').onclick();
    h.advance(0);
    const handle = flat(h.tile('Volume')).find((n) => hasClass(n, 'deck-resize'));
    handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0, pointerId: 5 });
    const pushed = layout();
    pushed.spaces[0].pages[0].tiles = pushed.spaces[0].pages[0].tiles.filter((x) => x.id !== 'other');
    h.render(state(pushed));
    const saves = h.saves.length;
    h.win('pointermove', { pointerId: 5, clientX: 250, clientY: 150 });
    h.advance(300);
    await check('a resize move on a deleted tile saves nothing and ends the session', () => {
      assert.equal(h.saves.length, saves, 'no save was queued');
      assert.equal(h.winCount('pointermove'), 0, 'the session released its handlers');
    });
  }

  // 25. Duplicate, Delete and Change action on a tile the phone deleted do nothing at all.
  for (const what of ['Duplicate', 'Delete', 'Change action']) {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    h.tile('Volume').onclick();
    h.advance(0);
    const handle = flat(h.tile('Volume')).find((n) => hasClass(n, 'deck-resize'));
    handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0, pointerId: 6 });
    const pushed = layout();
    pushed.spaces[0].pages[0].tiles = pushed.spaces[0].pages[0].tiles.filter((x) => x.id !== 'other');
    h.render(state(pushed)); // deferred, so the old side stays
    await h.settle();
    const saves = h.saves.length;
    let threw = null;
    try {
      if (what === 'Change action') {
        flat(h.body).find((n) => hasClass(n, 'deck-action-row')).onclick();
        const pick = flat(h.document.body).find((n) => hasClass(n, 'deck-sheet-item') && !n.disabled);
        assert.ok(pick, 'an action can be chosen');
        pick.onclick();
      } else {
        sideButton(h, what).onclick();
      }
      h.advance(300);
    } catch (e) { threw = e; }
    await check(`${what} on a deleted tile does nothing and does not throw`, () => {
      assert.equal(threw, null, threw && threw.message);
      assert.equal(h.saves.length, saves, 'no save was queued');
    });
  }

  // 26. A deferred layout is painted once the field being typed in is left, on a page with no
  //     polling widget: a Label for a deleted tile does nothing, and leaving it draws the push.
  {
    const h = mount();
    h.render(state(plain()));
    await h.settle();
    h.tile('Volume').onclick();
    h.advance(0);
    const handle = flat(h.tile('Volume')).find((n) => hasClass(n, 'deck-resize'));
    handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0, pointerId: 9 });
    const pushed = plain();
    pushed.spaces[0].pages[0].tiles = [];
    h.render(state(pushed)); // deferred while the pointer is held
    const label = flat(h.body).find((n) => n.tag === 'input' && n.getAttribute('aria-label') === 'Label');
    assert.ok(label, 'the old side still has its Label field');
    label.focus();
    h.win('pointerup', { pointerId: 9 });
    let threw = null;
    try { label.oninput(); } catch (e) { threw = e; }
    await check('typing in a Label for a deleted tile does nothing and does not throw', () => {
      assert.equal(threw, null, threw && threw.message);
      assert.ok(flat(h.body).includes(label), 'the field is still there while it has the keyboard');
    });
    h.document.activeElement = h.document.body; // leave the field
    h.docEvent('focusout', {});
    h.advance(0);
    await check('leaving the field draws the deferred layout on a page with no widget', () => {
      assert.equal(h.tile('Volume'), undefined, 'the pushed layout is drawn');
    });
  }

  // 27. The GitHub token field asked for during a drag is marked deferred: its answer is drawn
  //     once the drag ends, not lost.
  {
    const h = mount();
    h.render(state(withBuild()));
    await h.settle();
    h.tile('Build').onclick();
    h.advance(0);
    const src = h.tile('Build');
    src.ondragstart({ dataTransfer: h.transfer() });
    await h.settle(); // the deckGitHub answer lands mid-drag
    h.win('blur', {});
    await check('the deferred GitHub field is drawn after the drag', () => assert.ok(
      flat(h.body).find((n) => n.tag === 'input' && n.type === 'password'), 'the token field is in the side'));
  }

  // 28. A resize that ends releases every handler it installed.
  {
    const h = mount();
    h.render(state(plain()));
    await h.settle();
    h.tile('Volume').onclick();
    h.advance(0);
    const handle = flat(h.tile('Volume')).find((n) => hasClass(n, 'deck-resize'));
    handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0, pointerId: 12 });
    assert.equal(h.winCount('pointercancel'), 1, 'the cancel handler is installed');
    assert.equal(h.winCount('blur'), 1, 'the blur handler is installed');
    h.win('pointerup', { pointerId: 12 });
    await check('a release removes the pointermove, pointerup, pointercancel and blur handlers', () => {
      assert.equal(h.winCount('pointermove'), 0);
      assert.equal(h.winCount('pointerup'), 0);
      assert.equal(h.winCount('pointercancel'), 0);
      assert.equal(h.winCount('blur'), 0);
    });
  }

  // 29. The size radio that a redraw makes disabled takes no focus.
  {
    const h = mount();
    h.render(state(small()));
    await h.settle();
    h.tile('One').onclick();
    h.advance(0);
    const handle = flat(h.tile('One')).find((n) => hasClass(n, 'deck-resize'));
    handle.onpointerdown({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0, pointerId: 13 });
    // A push fills the cells a 2x2 would need, so that pick no longer fits.
    const pushed = small();
    pushed.spaces[0].pages[0].tiles.push(
      { id: 'b1', x: 1, y: 0, label: 'B1', action: { k: 'volume', what: 'up' } },
      { id: 'b2', x: 0, y: 1, label: 'B2', action: { k: 'volume', what: 'up' } },
      { id: 'b3', x: 1, y: 1, label: 'B3', action: { k: 'volume', what: 'up' } },
    );
    h.render(state(pushed));
    radio(h.body, '2×2').onclick();
    await check('a disabled size radio is never focused after the redraw', () => {
      assert.equal(h.document.activeElement === radio(h.body, '2×2'), false);
      assert.equal(h.document.activeElement, h.document.body);
    });
  }

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.ok ? '' : `: ${r.why}`}`);
  console.log(`ui-deck-drag-refresh: ${results.length - failed.length}/${results.length} pass${failed.length ? `, ${failed.length} fail` : ''}`);
  if (failed.length) process.exitCode = 1;
})().catch((e) => { console.error(e); process.exit(1); });

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Deck page's add-space menu (shared/ui-deck.js addMenu) in a synthetic DOM: the trigger
// says whether the menu is open, the arrow keys, Home and End walk only its enabled items,
// Escape still closes it and gives the keyboard back to the trigger, and an item still does
// what it did (adds its space) and closes the menu.
// Run: node shared/test/ui-deck-menu.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const M = require('../deck-model.js');
const C = require('../deck-catalog.js');

// DECK_SRC points it at another ui-deck.js (a receipt against an older one: the checkout one otherwise).
const filename = process.env.DECK_SRC ? path.resolve(process.env.DECK_SRC) : require.resolve('../ui-deck.js');

// ---- a synthetic DOM, only as much as the Deck page reaches ----
function descendants(n, out = []) {
  for (const c of n.children || []) {
    if (!c || typeof c !== 'object') continue;
    out.push(c);
    descendants(c, out);
  }
  return out;
}

// The selectors ui-deck.js asks a menu for: '.deck-menu-item' and its ':not(:disabled)' form.
// The updater loaded in one case asks for the focused menu's '[role="menu"]' and, handing the
// keyboard back, for '[aria-modal="true"]' and '[hidden], [inert]'.
function matchOne(n, sel) {
  let s = String(sel).trim();
  let enabledOnly = false;
  const notDisabled = ':not(:disabled)';
  if (s.endsWith(notDisabled)) { enabledOnly = true; s = s.slice(0, -notDisabled.length); }
  if (enabledOnly && n.disabled) return false;
  if (s.startsWith('.')) return String(n.className || '').split(/\s+/).includes(s.slice(1));
  const attr = s.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
  if (!attr) return false;
  const name = attr[1];
  const value = n.getAttribute(name);
  if (value !== null) return attr[2] === undefined || value === attr[2];
  // A property a page sets without writing the attribute, as a browser reflects hidden and inert.
  if (name === 'hidden') return n.hidden === true;
  if (name === 'inert') return n.inert === true;
  return false;
}
function matchSel(n, sel) { return String(sel).split(',').some((s) => matchOne(n, s)); }

function makeNode(tag, doc) {
  const attrs = new Map();
  const classes = new Set();
  const children = [];
  const style = { setProperty() {}, removeProperty() {} };
  const n = {
    ownerDocument: doc || null,
    tagName: String(tag).toUpperCase(),
    children,
    parentNode: null,
    style,
    dataset: {},
    textContent: '',
    value: '',
    checked: false,
    disabled: false,
    draggable: false,
    hidden: false,
    classList: {
      add(...cs) { for (const c of cs) if (c) classes.add(c); },
      remove(...cs) { for (const c of cs) classes.delete(c); },
      contains: (c) => classes.has(c),
      toggle(c, force) { const on = force === undefined ? !classes.has(c) : !!force; if (on) classes.add(c); else classes.delete(c); return on; },
    },
    get className() { return [...classes].join(' '); },
    set className(v) { classes.clear(); for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c); },
    setAttribute(k, v) { attrs.set(String(k), String(v)); },
    getAttribute(k) { return attrs.has(String(k)) ? attrs.get(String(k)) : null; },
    removeAttribute(k) { attrs.delete(String(k)); },
    append(...items) {
      for (const c of items) {
        if (c == null || c === false) continue;
        if (c && typeof c === 'object') { c.parentNode = n; children.push(c); } else children.push(String(c));
      }
    },
    // Removing a child detaches it, as the real DOM does: an isConnected walk must not reach
    // the document through a stale parent pointer.
    replaceChildren(...items) {
      for (const c of children) if (c && typeof c === 'object') c.parentNode = null;
      children.length = 0;
      n.append(...items);
    },
    querySelector(sel) { return n.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) { return descendants(n).filter((x) => matchSel(x, sel)); },
    contains(x) { return x === n || children.some((c) => c && typeof c.contains === 'function' && c.contains(x)); },
    matches(sel) { return matchSel(n, sel); },
    closest(sel) {
      for (let cur = n; cur; cur = cur.parentNode) if (cur.matches && cur.matches(sel)) return cur;
      return null;
    },
    // Connected means the whole parent chain ends at the document's body or head, as in a
    // browser; a node a redraw replaced is detached even if something still points at it.
    get isConnected() {
      let cur = n;
      while (cur.parentNode) cur = cur.parentNode;
      const doc = n.ownerDocument;
      return !!doc && (cur === doc.body || cur === doc.head);
    },
    // A browser gives a box to a connected, visible node and none to a detached or hidden one.
    getClientRects() { return n.hidden || !n.isConnected ? [] : [{}]; },
    getBoundingClientRect() { return { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }; },
    addEventListener() {},
    removeEventListener() {},
    focus() { if (n.ownerDocument) n.ownerDocument.activeElement = n; },
    blur() { if (n.ownerDocument && n.ownerDocument.activeElement === n) n.ownerDocument.activeElement = null; },
    remove() {
      if (!n.parentNode) return;
      const i = n.parentNode.children.indexOf(n);
      if (i >= 0) n.parentNode.children.splice(i, 1);
      n.parentNode = null;
    },
    scrollIntoView() {},
    click() { if (typeof n.onclick === 'function') n.onclick({ target: n, stopPropagation() {} }); },
  };
  return n;
}

function makeDocument() {
  const document = {
    activeElement: null,
    hidden: false,
    head: null,
    body: null,
    createElement: (tag) => makeNode(tag, document),
    addEventListener() {},
    removeEventListener() {},
    querySelector(sel) { return document.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) { return [...descendants(document.body), ...descendants(document.head)].filter((x) => matchSel(x, sel)); },
    contains(x) {
      for (let cur = x; cur; cur = cur.parentNode) if (cur === document.body || cur === document.head) return true;
      return false;
    },
    // The updater's banner asks for it; no content here means it draws no banner.
    getElementById() { return null; },
  };
  document.head = makeNode('head', document);
  document.body = makeNode('body', document);
  return document;
}

function makeUI(document, saved) {
  const el = (tag, props = {}, kids = []) => {
    const n = makeNode(tag, document);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k === 'attrs') for (const [a, av] of Object.entries(v)) n.setAttribute(a, av);
      else n[k] = v;
    }
    n.append(...[].concat(kids));
    return n;
  };
  return {
    el,
    api: {
      deckSave: (layout) => saved.push(layout),
      deckState: () => new Promise(() => {}), // never settles: no refresh draw
      deckApps: async () => [],
    },
    button(label, onClick) { const b = el('button', { text: label }); b.onclick = onClick; return b; },
    select() { return { el: el('select'), set() {}, options() {} }; },
    switch(onChange) { const s = el('input'); s.onchange = () => onChange(s.checked); return { el: s, set(v) { s.checked = !!v; } }; },
    segmented() { return { el: el('div'), set() {} }; },
    slider() { return { el: el('div'), set() {} }; },
    card(title, rows) { return el('section', {}, [el('h3', { text: title }), ...rows]); },
    row(label, hint, controls) { return el('div', {}, controls); },
  };
}

// The Deck page mounted on a layout, drawn once.
function mount(rawLayout, caps = {}) {
  const document = makeDocument();
  const saved = [];
  const UI = makeUI(document, saved);
  let def = null;
  UI.tab = (d) => { def = d; };
  const window = {
    DeckModel: M, DeckCatalog: C, DeckIcons: { svg: () => makeNode('svg', document) },
    innerWidth: 1200, addEventListener() {}, removeEventListener() {}, confirm: () => true,
  };
  const layout = M.normalize(rawLayout);
  const context = vm.createContext({
    window,
    document,
    navigator: { platform: 'MacIntel' },
    localStorage: { getItem: () => null, setItem() {} },
    UI,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    console,
  });
  vm.runInContext(fs.readFileSync(filename, 'utf8'), context);
  const body = makeNode('div', document);
  document.body.append(body);
  const update = def.build(body);
  const state = (layoutNow, capsNow = caps) => ({ deck: { layout: layoutNow, can: [], caps: capsNow, platform: 'mac', surface: ['Pixel'] } });
  update(state(layout));
  const byClass = (root, c) => descendants(root).find((n) => n.classList.contains(c)) || null;
  // The menu lives on <body>; a redraw replaces both it and the trigger inside the spaces bar.
  const trigger = () => byClass(body, 'deck-chip-add');
  const menu = () => document.body.children.find((n) => n && n.classList && n.classList.contains('deck-menu')) || null;
  const items = () => menu().querySelectorAll('.deck-menu-item');
  return { document, saved, layout, body, trigger, menu, items, context, window, update, state };
}

const deckLayout = () => ({
  orient: 'landscape',
  spaces: [{
    id: 's', name: 'Main', kind: 'tiles',
    pages: [{ id: 'p', name: 'Page 1', cols: 4, rows: 3, tiles: [{ id: 'big', x: 0, y: 0, w: 2, h: 2, label: 'Big', action: { k: 'none' } }] }],
  }],
});

const open = (d) => { d.trigger().onclick({ stopPropagation() {} }); };
const loadUpdater = (d) => {
  vm.runInContext(fs.readFileSync(require.resolve('../ui-updater-modal.js'), 'utf8'), d.context);
  return d.window.UpdaterModal;
};

test('the add-space trigger says whether its menu is open', () => {
  const d = mount(deckLayout());
  const b = d.trigger();
  assert.ok(b, 'the Add space trigger is drawn');
  assert.equal(b.getAttribute('aria-haspopup'), 'menu');
  assert.equal(b.getAttribute('aria-expanded'), 'false', 'it starts collapsed');
  open(d);
  assert.equal(d.menu().classList.contains('open'), true, 'a click opens the menu');
  assert.equal(b.getAttribute('aria-expanded'), 'true', 'an open menu says expanded');
  b.onclick({ stopPropagation() {} });
  assert.equal(d.menu().classList.contains('open'), false, 'a second click closes it');
  assert.equal(b.getAttribute('aria-expanded'), 'false', 'a closed menu says collapsed');
});

test('Escape closes the menu and gives the keyboard back to the trigger', () => {
  const d = mount(deckLayout());
  const b = d.trigger();
  open(d);
  const first = d.items().find((i) => !i.disabled);
  assert.equal(d.document.activeElement, first, 'opening focuses the first enabled item');
  d.menu().onkeydown({ key: 'Escape' });
  assert.equal(d.menu().classList.contains('open'), false, 'Escape closes it');
  assert.equal(b.getAttribute('aria-expanded'), 'false', 'and the trigger says so');
  assert.equal(d.document.activeElement, b, 'and the keyboard goes back to the trigger');
});

test('arrows, Home and End walk the enabled items', () => {
  const d = mount(deckLayout());
  open(d);
  const items = d.items();
  assert.equal(items.length, 2, 'both add-space items are drawn');
  assert.deepEqual(items.map((i) => i.disabled), [false, false], 'both are enabled');
  const key = (k) => {
    let prevented = false;
    d.menu().onkeydown({ key: k, preventDefault() { prevented = true; } });
    return prevented;
  };
  assert.equal(d.document.activeElement, items[0]);
  assert.equal(key('ArrowDown'), true, 'the arrow is handled');
  assert.equal(d.document.activeElement, items[1], 'down moves to the next item');
  key('ArrowDown');
  assert.equal(d.document.activeElement, items[0], 'down wraps to the first');
  key('ArrowUp');
  assert.equal(d.document.activeElement, items[1], 'up wraps to the last');
  key('Home');
  assert.equal(d.document.activeElement, items[0], 'Home is the first item');
  key('End');
  assert.equal(d.document.activeElement, items[1], 'End is the last item');
});

test('a disabled item is skipped by the walk', () => {
  const d = mount(deckLayout(), { windows: false });
  open(d);
  const items = d.items();
  assert.equal(items[0].disabled, false);
  assert.equal(items[1].disabled, true, 'Window space is disabled here');
  assert.equal(d.document.activeElement, items[0]);
  d.menu().onkeydown({ key: 'ArrowDown', preventDefault() {} });
  assert.equal(d.document.activeElement, items[0], 'down stays on the one enabled item');
  d.menu().onkeydown({ key: 'End', preventDefault() {} });
  assert.equal(d.document.activeElement, items[0], 'End is the last enabled item, not the disabled one');
});

test('an item still adds its space and closes the menu', async (t) => {
  // Mount after installing the clock so the VM receives the test's timers.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const d = mount(deckLayout());
  const before = d.layout.spaces.length;
  open(d);
  d.items()[0].onclick();
  assert.equal(d.menu().classList.contains('open'), false, 'the menu closes after the action');
  assert.equal(d.trigger().getAttribute('aria-expanded'), 'false', 'the redrawn trigger is collapsed');
  t.mock.timers.tick(350);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(d.saved.length, 1, 'the new space was saved');
  assert.equal(d.saved[0].spaces.length, before + 1, 'Tile space added one space');
});

test('the updater opening above a focused item collapses the menu and keeps the trigger as its opener', () => {
  const d = mount(deckLayout());
  open(d);
  const item = d.items().find((i) => !i.disabled);
  assert.equal(d.document.activeElement, item, 'the menu item has the keyboard');
  // The real updater page, in the same document: show() asks the focused menu to step aside
  // before it captures its opener, then hide() gives the keyboard back to that opener.
  vm.runInContext(fs.readFileSync(require.resolve('../ui-updater-modal.js'), 'utf8'), d.context);
  const modal = d.window.UpdaterModal;
  assert.ok(modal, 'the updater page publishes its modal');
  modal.show({ latest: '3.3.5-1', current: '3.3.4-168', releaseNotes: 'x' });
  const overlay = d.document.body.children.find((n) => n.classList.contains('updater-overlay'));
  assert.ok(overlay && !overlay.hidden, 'the real updater is open above the menu');
  assert.equal(d.menu().classList.contains('open'), false, 'the menu steps aside');
  assert.equal(d.trigger().getAttribute('aria-expanded'), 'false', 'the trigger says it is collapsed');
  assert.equal(d.document.activeElement, overlay._refs.updateBtn, 'the dialog took the keyboard');
  modal.hide();
  assert.equal(overlay.hidden, true, 'the dialog is closed');
  assert.equal(d.document.activeElement, d.trigger(), 'the keyboard returns to the trigger, not to the item the dialog detached');
});

test('a dialog opening while the menu is open collapses it even when the keyboard is elsewhere', () => {
  const d = mount(deckLayout());
  open(d);
  // Tabbed out of the menu: the menu is still open, but no item has the keyboard.
  const elsewhere = d.body.querySelectorAll('[role="tab"]')[0];
  elsewhere.focus();
  assert.equal(d.document.activeElement === elsewhere, true, 'a page control has the keyboard');
  const modal = loadUpdater(d);
  modal.show({ latest: '3.3.5-1', current: '3.3.4-168', releaseNotes: 'x' });
  assert.equal(d.menu().classList.contains('open'), false, 'the open menu steps aside anyway');
  assert.equal(d.trigger().getAttribute('aria-expanded'), 'false', 'the trigger says it is collapsed');
  modal.hide();
  assert.equal(d.document.activeElement === elsewhere, true, 'the keyboard returns where it was, not to the trigger');
});

test('a dialog returns to the live trigger after a redraw replaced the one it captured', () => {
  const d = mount(deckLayout());
  open(d);
  const old = d.trigger();
  const modal = loadUpdater(d);
  modal.show({ latest: '3.3.5-1', current: '3.3.4-168', releaseNotes: 'x' });
  const next = deckLayout();
  next.spaces[0].name = 'Renamed';
  d.update(d.state(next));
  const live = d.trigger();
  // Nodes are compared by identity as booleans: a failed assert.equal on two node graphs
  // spends its time formatting them instead of reporting the failure.
  assert.equal(live !== old, true, 'the redraw rebuilt the trigger');
  assert.equal(old.isConnected, false, 'the captured trigger is detached');
  assert.equal(live.isConnected, true, 'the live trigger is in the page');
  modal.hide();
  assert.equal(d.document.activeElement === live, true, 'the keyboard goes to the live trigger, not the detached one');
});

test('closing the menu takes its collapse hook out of the window set', () => {
  const d = mount(deckLayout());
  const set = d.window.__menuDismissers;
  assert.ok(set, 'the Deck has the hook set');
  assert.equal(set.size, 0, 'a closed menu registers nothing');
  open(d);
  assert.equal(set.size, 1, 'an open menu registers its hook');
  d.menu().onkeydown({ key: 'Escape' });
  assert.equal(set.size, 0, 'Escape closes it and removes the hook');
  open(d);
  assert.equal(set.size, 1, 'reopening registers it again');
  d.trigger().onclick({ stopPropagation() {} });
  assert.equal(set.size, 0, 'the second click closes it and removes the hook');
});

test('a collapse hook that throws does not stop the updater opening, or the hooks after it', () => {
  const d = mount(deckLayout());
  open(d);
  const real = [...d.window.__menuDismissers];
  // A sentinel after the throwing hook: the menu closing is not proof, because showing the
  // dialog already collapses the focused menu directly before the hooks are walked.
  let after = false;
  d.window.__menuDismissers = new Set([() => { throw new Error('boom'); }, ...real, () => { after = true; }]);
  const modal = loadUpdater(d);
  modal.show({ latest: '3.3.5-1', current: '3.3.4-168', releaseNotes: 'x' });
  const overlay = d.document.body.children.find((n) => n.classList.contains('updater-overlay'));
  assert.ok(overlay && !overlay.hidden, 'the updater opened');
  assert.equal(d.document.activeElement, overlay._refs.updateBtn, 'and holds the keyboard');
  assert.equal(after, true, 'the hook after the throwing one still ran');
});

test('a redraw takes the old menu and its collapse hook out', () => {
  const d = mount(deckLayout());
  open(d);
  assert.equal(d.window.__menuDismissers.size, 1, 'the open menu registered its hook');
  const next = deckLayout();
  next.spaces[0].name = 'Renamed';
  d.update(d.state(next));
  assert.equal(d.window.__menuDismissers.size, 0, 'the rebuilt menu is closed and registered nothing');
  const menus = d.document.body.children.filter((n) => n && n.classList && n.classList.contains('deck-menu'));
  assert.equal(menus.length, 1, 'the old menu node was removed');
});

test('a menu hook whose menu is already closed never takes the keyboard', () => {
  const d = mount(deckLayout());
  open(d);
  // The hook is still registered: showing a dialog collapses the focused menu directly
  // before it walks the hooks, and the hook runs afterwards.
  const hook = [...d.window.__menuDismissers][0];
  d.menu().dismissForModal();
  // A menu that is already closed keeps the keyboard where it is.
  const before = d.body.querySelectorAll('[role="tab"]')[0];
  before.focus();
  d.menu().dismissForModal();
  assert.equal(d.document.activeElement === before, true, 'a closed menu takes nothing');
  const elsewhere = d.body.querySelectorAll('[role="tab"]')[0];
  elsewhere.focus();
  hook();
  assert.equal(d.document.activeElement === elsewhere, true, 'the keyboard stays where it was');
});

test('a dialog falls back inside the Deck when the live trigger is hidden, inert or has no box', () => {
  const cases = {
    hidden: (trigger) => { trigger.hidden = true; },
    'inside an inert ancestor': (trigger) => { trigger.parentNode.inert = true; },
    'with no box': (trigger) => { trigger.getClientRects = () => []; },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const d = mount(deckLayout());
    open(d);
    const modal = loadUpdater(d);
    modal.show({ latest: '3.3.5-1', current: '3.3.4-168', releaseNotes: 'x' });
    const next = deckLayout();
    next.spaces[0].name = 'Renamed';
    d.update(d.state(next));
    mutate(d.trigger());
    modal.hide();
    const fallback = d.body.querySelector('[data-return-fallback]');
    assert.ok(fallback, `${name}: the Deck marks a fallback`);
    assert.equal(d.document.activeElement === fallback, true, `${name}: the fallback takes the keyboard`);
    assert.equal(d.document.activeElement === d.document.body, false, `${name}: never the page body`);
  }
});

test('a dialog with no usable trigger falls back inside the Deck, never the page body', () => {
  const d = mount(deckLayout());
  open(d);
  const modal = loadUpdater(d);
  modal.show({ latest: '3.3.5-1', current: '3.3.4-168', releaseNotes: 'x' });
  const next = deckLayout();
  next.spaces[0].name = 'Renamed';
  d.update(d.state(next));
  d.trigger().disabled = true; // the live trigger is there but cannot take the keyboard
  modal.hide();
  const fallback = d.body.querySelector('[data-return-fallback]');
  assert.ok(fallback, 'the Deck marks a fallback');
  assert.equal(d.document.activeElement === fallback, true, 'a visible Deck control takes the keyboard');
  assert.equal(d.document.activeElement === d.document.body, false, 'never the page body');
});

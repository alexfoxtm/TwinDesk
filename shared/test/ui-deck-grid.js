// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Deck page's grid (shared/ui-deck.js drawGrid) in a synthetic DOM: a cell under a tile is
// empty on screen, so it must leave the tab order and the accessibility tree, while the tile it
// sits under stays the control; an open cell keeps its label, click and drop target; a covered
// cell keeps its pointer drag and drop targets; the tiles and the grid layout do not change; and
// a drop on a covered cell still moves the tile.
// Run: node shared/test/ui-deck-grid.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');

const M = require('../deck-model.js');
const C = require('../deck-catalog.js');
const Icons = require('../deck-icons.js');

// ---- a synthetic DOM, only as much as the Deck page reaches ----
function makeNode(tag, doc) {
  const attrs = new Map();
  const classes = new Set();
  const children = [];
  const style = {
    setProperty(k, v) { style[k] = String(v); },
    removeProperty(k) { delete style[k]; },
  };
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
    replaceChildren(...items) { children.length = 0; n.append(...items); },
    querySelector(sel) { return String(sel) === 'input' ? makeNode('input', n.ownerDocument) : null; },
    querySelectorAll() { return []; },
    contains(x) { return x === n || children.some((c) => c && typeof c === 'object' && typeof c.contains === 'function' && c.contains(x)); },
    matches(sel) { return String(sel).split(',').map((s) => s.trim().toUpperCase()).includes(n.tagName); },
    getClientRects() { return []; },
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
    createElementNS: (ns, tag) => makeNode(tag, document),
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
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
    api: {
      deckSave: (layout) => saved.push(layout),
      deckState: () => new Promise(() => {}), // never settles: no second draw after the first
      deckApps: async () => [],
    },
    el,
    button(label, onClick) { const b = el('button', { text: label }); b.onclick = onClick; return b; },
    select() { return { el: el('select'), set() {}, options() {} }; },
    switch(onChange) { const s = el('input'); s.onchange = () => onChange(s.checked); return { el: s, set(v) { s.checked = !!v; } }; },
    segmented() { return { el: el('div'), set() {} }; },
    slider() { return { el: el('div'), set() {} }; },
    card(title, rows) { return el('section', {}, [el('h3', { text: title }), ...rows]); },
    row(label, hint, controls) { return el('div', {}, controls); },
  };
}

function find(root, pred) {
  if (!root || typeof root !== 'object') return null;
  if (pred(root)) return root;
  for (const c of root.children || []) {
    const r = find(c, pred);
    if (r) return r;
  }
  return null;
}

const hasClass = (c) => (n) => n.classList && n.classList.contains(c);

// The Deck page mounted on a layout, drawn once.
function mount(rawLayout) {
  const document = makeDocument();
  const saved = [];
  const UI = makeUI(document, saved);
  let def = null;
  UI.tab = (d) => { def = d; };
  const window = { DeckModel: M, DeckCatalog: C, DeckIcons: Icons, innerWidth: 1200, addEventListener() {}, removeEventListener() {}, confirm: () => true };
  const layout = M.normalize(rawLayout);
  // deck-icons.js reads document when it draws a symbol.
  globalThis.document = document;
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
  vm.runInContext(fs.readFileSync(require.resolve('../ui-deck.js'), 'utf8'), context);
  const body = makeNode('div', document);
  def.build(body)({ deck: { layout, can: [], caps: {}, platform: 'mac', surface: ['Pixel'] } });
  const grid = find(body, hasClass('deck-grid'));
  assert.ok(grid, 'the grid is drawn');
  const page = layout.spaces[0].pages[0];
  const cells = grid.children.filter(hasClass('deck-cell'));
  const tiles = grid.children.filter(hasClass('deck-tile'));
  const at = (node) => {
    const m = /^(\d+) \/ (\d+)/.exec(node.style.gridArea || '');
    return m ? `${Number(m[2]) - 1},${Number(m[1]) - 1}` : '';
  };
  const cellsAt = new Map(cells.map((c) => [at(c), c]));
  const covered = new Set();
  for (const tl of page.tiles) for (let dy = 0; dy < tl.h; dy++) for (let dx = 0; dx < tl.w; dx++) covered.add(`${tl.x + dx},${tl.y + dy}`);
  return { document, saved, layout, page, grid, cells, tiles, cellsAt, covered };
}

const deckLayout = () => ({
  orient: 'landscape',
  spaces: [{
    id: 's', name: 'Main', kind: 'tiles',
    pages: [{
      id: 'p', name: 'Page 1', cols: 4, rows: 3,
      tiles: [
        { id: 'big', x: 0, y: 0, w: 2, h: 2, label: 'Big', action: { k: 'none' } },
        { id: 'small', x: 3, y: 2, w: 1, h: 1, label: 'Small', action: { k: 'none' } },
      ],
    }],
  }],
});

test('a cell under a tile leaves the tab order and the accessibility tree', () => {
  const { page, cells, cellsAt, covered } = mount(deckLayout());
  assert.equal(cells.length, page.cols * page.rows);
  assert.ok(covered.size > 0, 'the layout has covered cells');
  for (const key of covered) {
    const cell = cellsAt.get(key);
    assert.ok(cell, `a cell at ${key}`);
    assert.equal(cell.getAttribute('tabindex'), '-1', `covered cell ${key} is not a tab stop`);
    assert.equal(cell.getAttribute('aria-hidden'), 'true', `covered cell ${key} is out of the accessibility tree`);
  }
});

test('an open cell keeps its label, click and drop target', () => {
  const { page, cells, cellsAt, covered } = mount(deckLayout());
  let open = 0;
  for (const [key, cell] of cellsAt) {
    if (covered.has(key)) continue;
    open++;
    assert.equal(cell.getAttribute('aria-hidden'), null, `open cell ${key} stays in the accessibility tree`);
    assert.notEqual(cell.getAttribute('tabindex'), '-1', `open cell ${key} stays a tab stop`);
    assert.equal(cell.getAttribute('aria-label'), 'Add a tile here', `open cell ${key} keeps its name`);
    assert.equal(typeof cell.onclick, 'function', `open cell ${key} still adds a tile`);
    assert.equal(typeof cell.ondrop, 'function', `open cell ${key} still takes a drop`);
  }
  assert.equal(open, page.cols * page.rows - covered.size);
  assert.equal(cells.length, open + covered.size);
});

test('a covered cell keeps its pointer drag and drop targets', () => {
  const { cellsAt, covered } = mount(deckLayout());
  for (const key of covered) {
    const cell = cellsAt.get(key);
    assert.equal(typeof cell.ondragover, 'function', `covered cell ${key} takes dragover`);
    assert.equal(typeof cell.ondragleave, 'function', `covered cell ${key} takes dragleave`);
    assert.equal(typeof cell.ondrop, 'function', `covered cell ${key} takes drop`);
    let prevented = false;
    cell.ondragover({ dataTransfer: { types: ['text/x-deck'] }, preventDefault() { prevented = true; } });
    assert.equal(prevented, true, `covered cell ${key} accepts a tile dragged over it`);
    assert.equal(cell.classList.contains('over'), true);
    cell.ondragleave();
    assert.equal(cell.classList.contains('over'), false);
  }
});

test('the tiles and the grid layout are unchanged', () => {
  const { page, grid, tiles } = mount(deckLayout());
  assert.equal(String(grid.style['--cols']), String(page.cols));
  assert.equal(String(grid.style['--rows']), String(page.rows));
  assert.equal(tiles.length, page.tiles.length);
  assert.deepEqual(tiles.map((n) => n.style.gridArea).sort(), page.tiles.map((tl) => `${tl.y + 1} / ${tl.x + 1} / span ${tl.h} / span ${tl.w}`).sort());
  for (const tile of tiles) {
    assert.equal(tile.getAttribute('role'), 'button');
    assert.equal(tile.getAttribute('tabindex'), '0');
    assert.equal(tile.draggable, true);
  }
});

test('a drop on a covered cell still moves the tile', async (t) => {
  // Mount after installing the clock so the VM receives the test's timers.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { cellsAt, saved } = mount({
    spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 3, tiles: [
      { id: 'a', x: 0, y: 0, action: { k: 'none' } },
      { id: 'b', x: 1, y: 0, action: { k: 'none' } },
    ] }] }],
  });
  const cell = cellsAt.get('1,0'); // under tile b
  cell.ondrop({ preventDefault() {}, dataTransfer: { getData: () => 'a' } });
  t.mock.timers.tick(400);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(saved.length, 1, 'the move was saved');
  assert.deepEqual([M.find(saved[0], 'a').x, M.find(saved[0], 'a').y], [1, 0]);
  assert.deepEqual([M.find(saved[0], 'b').x, M.find(saved[0], 'b').y], [0, 0], 'same size: they swap');
});

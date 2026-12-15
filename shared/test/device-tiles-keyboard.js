// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Keyboard use of the Overview tiles' Customize editor (shared/ui-device-parts.js):
// arrow keys reorder the focused tile, following the drawn direction (right is earlier in RTL),
// Delete/Backspace remove it, the focus stays on that tile (or the next one) across the redraw,
// and keys from a text field or another control are left alone.
// Run: node shared/test/device-tiles-keyboard.js  (exit 0 passes, 1 on the first failed assertion)
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// ---- a small DOM: enough of Element for the tiles editor ----
function makeDom() {
  const document = { activeElement: null, documentElement: { dir: 'ltr' } };
  const inside = (node, root) => {
    for (let cur = node; cur; cur = cur.parentNode) if (cur === root) return true;
    return false;
  };
  const detach = (node) => {
    if (document.activeElement && inside(document.activeElement, node)) document.activeElement = document.body;
    node.parentNode = null;
  };
  function node(tag) {
    const classes = new Set();
    const listeners = new Map();
    const n = {
      tag: String(tag).toLowerCase(),
      children: [],
      parentNode: null,
      attrs: {},
      dataset: {},
      style: { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } },
      hidden: false,
      disabled: false,
      value: '',
      textContent: '',
      title: '',
      get className() { return [...classes].join(' '); },
      set className(v) { classes.clear(); for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c); },
      classList: {
        add(...cs) { for (const c of cs) if (c) classes.add(c); },
        remove(...cs) { for (const c of cs) classes.delete(c); },
        toggle(c, force) { const on = force === undefined ? !classes.has(c) : !!force; if (on) classes.add(c); else classes.delete(c); return on; },
        contains(c) { return classes.has(c); },
      },
      append(...items) {
        for (const c of items) {
          if (c == null || c === false) continue;
          if (c && typeof c === 'object') c.parentNode = n;
          n.children.push(c);
        }
      },
      prepend(...items) {
        for (const c of items.slice().reverse()) {
          if (c == null || c === false) continue;
          if (c && typeof c === 'object') c.parentNode = n;
          n.children.unshift(c);
        }
      },
      replaceChildren(...items) {
        for (const c of n.children) if (c && typeof c === 'object') detach(c);
        n.children = [];
        n.append(...items);
      },
      remove() { if (n.parentNode) n.parentNode.children.splice(n.parentNode.children.indexOf(n), 1); detach(n); },
      setAttribute(k, v) { n.attrs[k] = String(v); },
      getAttribute(k) { return n.attrs[k]; },
      removeAttribute(k) { delete n.attrs[k]; },
      addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
      removeEventListener(type, fn) { const list = listeners.get(type) || []; const i = list.indexOf(fn); if (i >= 0) list.splice(i, 1); },
      focus() { document.activeElement = n; },
      blur() { if (document.activeElement === n) document.activeElement = document.body; },
      contains(other) { return inside(other, n); },
      matches(selector) {
        return String(selector).split(',').map((s) => s.trim()).some((s) => {
          if (s.startsWith('.')) return classes.has(s.slice(1));
          if (s.startsWith('[') && s.endsWith(']')) return s.slice(1, -1) in n.attrs;
          return n.tag === s.toLowerCase();
        });
      },
      querySelectorAll(selector) {
        const out = [];
        const walk = (cur) => {
          for (const c of cur.children || []) {
            if (!c || typeof c !== 'object') continue;
            if (c.matches && c.matches(selector)) out.push(c);
            walk(c);
          }
        };
        walk(n);
        return out;
      },
      querySelector(selector) { return n.querySelectorAll(selector)[0] || null; },
      // Bubble a keydown through the ancestors, calling an on<type> handler and addEventListener ones.
      dispatch(type, event = {}) {
        const ev = {
          type, target: n, currentTarget: n, defaultPrevented: false, stopped: false,
          preventDefault() { ev.defaultPrevented = true; }, stopPropagation() { ev.stopped = true; },
          ...event,
        };
        const path = [];
        for (let cur = n; cur && !ev.stopped; cur = cur.parentNode) path.push(cur);
        for (const cur of path) {
          const on = cur['on' + type];
          if (typeof on === 'function') on.call(cur, ev);
          for (const fn of listeners.get(type) || []) fn.call(cur, ev);
        }
        return ev;
      },
    };
    return n;
  }
  document.body = node('body');
  document.activeElement = document.body;
  document.createElement = (tag) => node(tag);
  document.createElementNS = (_ns, tag) => node(tag);
  const kept = new Map();
  const localStorage = {
    getItem: (k) => (kept.has(k) ? kept.get(k) : null),
    setItem: (k, v) => kept.set(k, String(v)),
    removeItem: (k) => kept.delete(k),
  };
  return { document, localStorage };
}

const { document, localStorage } = makeDom();

const UI = {
  el(tag, props = {}, children = []) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'attrs') for (const [a, av] of Object.entries(v)) e.setAttribute(a, av);
      else e[k] = v;
    }
    for (const c of [].concat(children)) if (c != null && c !== false) e.append(c);
    return e;
  },
  button(text, onclick, cls = '') {
    const b = UI.el('button', { class: `btn ${cls}`.trim(), text });
    b.onclick = onclick;
    return b;
  },
  select(options, onChange) {
    const el = UI.el('select');
    const fill = (opts) => el.replaceChildren(...opts.map((o) => UI.el('option', { value: String(o.value), text: o.label })));
    fill(options);
    el.onchange = () => onChange(el.value);
    return { el, options: fill, set(v) { el.value = String(v); } };
  },
  segmented(options, onChange) {
    const el = UI.el('div', { class: 'seg', attrs: { role: 'radiogroup' } });
    const btns = options.map((o) => {
      const b = UI.el('button', { text: o.label, attrs: { role: 'radio' } });
      b.onclick = () => onChange(o.value);
      el.append(b);
      return [o.value, b];
    });
    return {
      el,
      set(v) { for (const [val, b] of btns) { b.classList.toggle('on', val === v); b.setAttribute('aria-checked', String(val === v)); } },
      disable(d) { for (const [, b] of btns) b.disabled = !!d; },
    };
  },
};

vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui-device-parts.js'), 'utf8'),
  { UI, window: {}, document, localStorage }, { filename: 'shared/ui-device-parts.js' });

const standard = { rows: 1, items: [{ id: 'a', s: 's' }, { id: 'b', s: 's' }, { id: 'c', s: 's' }] };
const defs = standard.items.map((it) => ({ id: it.id, label: it.id.toUpperCase(), icon: '', has: true, on: false, run() {} }));
const tiles = UI.deviceParts.tiles({ key: 'home', standard });
tiles.render(defs);

const grid = tiles.grid;
const editor = tiles.editor;
const tilesNow = () => grid.querySelectorAll('.dv-tile');
const tile = (id) => tilesNow().find((n) => n.dataset.tile === id);
const order = () => tilesNow().map((n) => n.dataset.tile);
const press = (node, key, extra = {}) => node.dispatch('keydown', { key, ...extra });
const saved = () => JSON.parse(localStorage.getItem('twindesk.tiles.home') || 'null');

assert.deepEqual(order(), ['a', 'b', 'c'], 'drawn in the standard order');

// Outside Customize the tiles are shortcuts: arrows and Delete change nothing.
tile('a').focus();
press(tile('a'), 'ArrowRight');
press(tile('a'), 'Delete');
assert.deepEqual(order(), ['a', 'b', 'c'], 'keys outside customization change nothing');
assert.equal(document.activeElement.dataset.tile, 'a', 'focus stays outside customization');

assert.equal(tiles.toggle(), true, 'Customize starts the editor');

// The first tile has nowhere earlier to go.
tile('a').focus();
press(tile('a'), 'ArrowLeft');
assert.deepEqual(order(), ['a', 'b', 'c'], 'the first tile does not move earlier');
assert.equal(document.activeElement.dataset.tile, 'a', 'a refused move keeps the focus');

// A key from another control (the rows picker) is that control's, not the tiles'.
const rows = editor.querySelector('select');
rows.focus();
press(rows, 'ArrowRight');
press(rows, 'Delete');
assert.deepEqual(order(), ['a', 'b', 'c'], 'keys in a control change nothing');

// A key aimed at a tile's own control is not a tile key.
const removeBtn = tile('a').querySelectorAll('.dv-tile-x')[0];
press(removeBtn, 'Delete');
assert.deepEqual(order(), ['a', 'b', 'c'], 'a key on the remove control removes nothing');

// Arrow keys move the focused tile one step, and the focus follows it through the redraw.
// Each key gets its own editor, focused on the middle tile, and is asserted at once: pressing
// right and then left on one editor before asserting would let a broken pair cancel out.
const arrowCase = (key, extra, want, label) => {
  const t = UI.deviceParts.tiles({ key: `arrow-${label}`, standard });
  t.render(defs);
  t.toggle();
  const now = () => t.grid.querySelectorAll('.dv-tile');
  const start = now().find((n) => n.dataset.tile === 'b');
  start.focus();
  press(start, key, extra);
  assert.deepEqual(now().map((n) => n.dataset.tile), want, `${label}: the order right after the key`);
  assert.equal(document.activeElement.dataset.tile, 'b', `${label}: the focus right after the key`);
};

arrowCase('ArrowRight', {}, ['a', 'c', 'b'], 'ArrowRight from the middle');
arrowCase('ArrowLeft', {}, ['b', 'a', 'c'], 'ArrowLeft from the middle');

// A modifier keeps its own meaning: Shift+Arrow extends a selection in some controls and
// Shift+Delete is Cut on Windows, so none of these is a tile key.
for (const [mod, name] of [[{ altKey: true }, 'Alt'], [{ metaKey: true }, 'Meta'], [{ ctrlKey: true }, 'Ctrl'], [{ shiftKey: true }, 'Shift']]) {
  arrowCase('ArrowRight', mod, ['a', 'b', 'c'], `${name}+ArrowRight`);
  arrowCase('ArrowLeft', mod, ['a', 'b', 'c'], `${name}+ArrowLeft`);
}

// Back on the first tile, a shifted Delete is Cut, not a removal.
tile('a').focus();
press(document.activeElement, 'Delete', { shiftKey: true });
press(document.activeElement, 'Backspace', { shiftKey: true });
assert.deepEqual(order(), ['a', 'b', 'c'], 'a shifted delete removes nothing');
assert.equal(document.activeElement.dataset.tile, 'a', 'a shifted delete keeps the focus');

// Delete removes it, and the focus lands on the tile that took its place.
press(document.activeElement, 'Delete');
assert.deepEqual(order(), ['b', 'c'], 'Delete removes the focused tile');
assert.equal(document.activeElement.dataset.tile, 'b', 'focus moves to the next tile');
assert.deepEqual(saved().items.map((x) => x.id), ['b', 'c'], 'the removal is saved');

// Backspace is the Mac keyboard's Delete key.
press(document.activeElement, 'Backspace');
assert.deepEqual(order(), ['c'], 'Backspace removes too');
assert.equal(document.activeElement.dataset.tile, 'c', 'focus moves on again');

// A redraw from a state push keeps the focus too.
tile('c').focus();
tiles.render(defs.map((d) => (d.id === 'c' ? { ...d, on: true } : d)));
assert.equal(document.activeElement.dataset.tile, 'c', 'focus survives a render redraw');

// Removing the last tile leaves the focus in the editor, not on the page body.
press(document.activeElement, 'Delete');
assert.deepEqual(order(), [], 'the last tile is gone');
assert.equal(document.activeElement.tag, 'select', 'focus falls back to the editor control');

// Done ends customization and the keys are ordinary again.
tiles.toggle();
assert.deepEqual(order(), [], 'nothing to draw after Done');

// ---- a saved tile whose page is gone keeps its place, and the keys step over it ----
// Saved [a, b, c] with b not offered any more draws [a, c]: an arrow moves among the drawn tiles,
// b keeps its saved slot, and Delete's focus skips b to the next drawn tile (then Rows).
const two = UI.deviceParts.tiles({ key: 'thin', standard });
const offered = standard.items.filter((it) => it.id !== 'b')
  .map((it) => ({ id: it.id, label: it.id.toUpperCase(), icon: '', has: true, on: false, run() {} }));
two.render(offered);
const now2 = () => two.grid.querySelectorAll('.dv-tile');
const order2 = () => now2().map((n) => n.dataset.tile);
const tile2 = (id) => now2().find((n) => n.dataset.tile === id);
const saved2 = () => JSON.parse(localStorage.getItem('twindesk.tiles.thin') || 'null');

assert.deepEqual(order2(), ['a', 'c'], 'a saved tile with no page is not drawn');
assert.equal(two.toggle(), true, 'Customize starts on the second card');

tile2('a').focus();
press(tile2('a'), 'ArrowRight');
assert.deepEqual(order2(), ['c', 'a'], 'the arrow steps over the tile that is not drawn');
assert.deepEqual(saved2().items.map((x) => x.id), ['c', 'b', 'a'], 'the undrawn tile keeps its saved place');
assert.equal(document.activeElement.dataset.tile, 'a', 'the focus follows the moved tile');
press(document.activeElement, 'ArrowLeft');
assert.deepEqual(order2(), ['a', 'c'], 'the arrow steps back');
assert.deepEqual(saved2().items.map((x) => x.id), ['a', 'b', 'c'], 'a round trip restores the saved order');

tile2('a').focus();
press(tile2('a'), 'Delete');
assert.deepEqual(order2(), ['c'], 'Delete removes the focused tile');
assert.equal(document.activeElement.dataset.tile, 'c', 'the focus skips the undrawn tile to the next drawn one');
press(document.activeElement, 'Delete');
assert.deepEqual(order2(), [], 'the last drawn tile is gone');
assert.equal(document.activeElement.tag, 'select', 'with nothing drawn the focus falls to Rows');
assert.deepEqual(saved2().items.map((x) => x.id), ['b'], 'the undrawn tile is still saved');

// ---- holding Delete or Backspace removes one tile, not the one the redraw focused ----
// A key held down repeats its keydown; each repeat lands on whatever now has the focus, which
// after a removal is the next tile. Only a fresh press (repeat false) may remove again.
for (const key of ['Delete', 'Backspace']) {
  const held = UI.deviceParts.tiles({ key: 'hold-' + key, standard });
  held.render(defs);
  held.toggle();
  const order3 = () => held.grid.querySelectorAll('.dv-tile').map((n) => n.dataset.tile);
  const tile3 = (id) => held.grid.querySelectorAll('.dv-tile').find((n) => n.dataset.tile === id);
  tile3('a').focus();
  press(tile3('a'), key);
  assert.deepEqual(order3(), ['b', 'c'], `${key}: the press removes the focused tile`);
  assert.equal(document.activeElement.dataset.tile, 'b', `${key}: the focus moves to the next tile`);
  press(document.activeElement, key, { repeat: true });
  assert.deepEqual(order3(), ['b', 'c'], `${key}: an auto-repeat removes no further tile`);
  assert.equal(document.activeElement.dataset.tile, 'b', `${key}: an auto-repeat keeps the focus`);
  press(document.activeElement, key);
  assert.deepEqual(order3(), ['c'], `${key}: a separate press removes again`);
  assert.equal(document.activeElement.dataset.tile, 'c', `${key}: a separate press moves the focus on`);
}

// ---- removing the last drawn tile falls back to the previous one still drawn ----
// Saved [a, b, c] with b not offered draws [a, c]. Removing c has no next drawn tile, so the focus
// goes to the previous drawn one, a, and the repeat that follows must not remove a too.
const fall = UI.deviceParts.tiles({ key: 'fallback', standard });
fall.render(standard.items.filter((it) => it.id !== 'b')
  .map((it) => ({ id: it.id, label: it.id.toUpperCase(), icon: '', has: true, on: false, run() {} })));
fall.toggle();
const order4 = () => fall.grid.querySelectorAll('.dv-tile').map((n) => n.dataset.tile);
const tile4 = (id) => fall.grid.querySelectorAll('.dv-tile').find((n) => n.dataset.tile === id);
assert.deepEqual(order4(), ['a', 'c'], 'the last drawn tile is set up with an undrawn one saved between');
tile4('c').focus();
press(tile4('c'), 'Delete');
assert.deepEqual(order4(), ['a'], 'removing the last drawn tile keeps the previous drawn one');
assert.equal(document.activeElement.dataset.tile, 'a', 'the focus falls back to the previous drawn tile, not the undrawn one');
press(document.activeElement, 'Delete', { repeat: true });
assert.deepEqual(order4(), ['a'], 'an auto-repeat after that fallback removes nothing');
assert.equal(document.activeElement.dataset.tile, 'a', 'the fallback focus stays put on a repeat');
press(document.activeElement, 'Delete');
assert.deepEqual(order4(), [], 'a separate press removes the last drawn tile');
assert.equal(document.activeElement.tag, 'select', 'with nothing drawn the focus falls to Rows');

// ---- Hebrew reads right to left: the first drawn tile is the rightmost ----
// mac/i18n.js and web/app.js set documentElement.dir, and the shipping grid and arrow row are plain
// grid/flex with no direction override (shared/ui-device.css), so both run right to left. A key or
// control then has to move the tile the way its arrow points, not the way an LTR page would.
const mountTiles = (key) => {
  const t = UI.deviceParts.tiles({ key, standard });
  t.render(defs);
  t.toggle();
  const now = () => t.grid.querySelectorAll('.dv-tile');
  return {
    t,
    order: () => now().map((n) => n.dataset.tile),
    tile: (id) => now().find((n) => n.dataset.tile === id),
    button: (title) => t.editor.querySelectorAll('button').find((b) => b.title === title),
  };
};

document.documentElement.dir = 'rtl';

const rtlArrow = (key, extra, want, label) => {
  const m = mountTiles(`rtl-${label}`);
  m.tile('b').focus();
  press(m.tile('b'), key, extra);
  assert.deepEqual(m.order(), want, `RTL ${label}: the order right after the key`);
  assert.equal(document.activeElement.dataset.tile, 'b', `RTL ${label}: the focus right after the key`);
};
// Right is the start of the line, so ArrowRight goes earlier and ArrowLeft later.
rtlArrow('ArrowRight', {}, ['b', 'a', 'c'], 'ArrowRight from the middle');
rtlArrow('ArrowLeft', {}, ['a', 'c', 'b'], 'ArrowLeft from the middle');
for (const [mod, name] of [[{ altKey: true }, 'Alt'], [{ metaKey: true }, 'Meta'], [{ ctrlKey: true }, 'Ctrl'], [{ shiftKey: true }, 'Shift']]) {
  rtlArrow('ArrowRight', mod, ['a', 'b', 'c'], `${name}+ArrowRight`);
  rtlArrow('ArrowLeft', mod, ['a', 'b', 'c'], `${name}+ArrowLeft`);
}

// The visible controls show where they take the tile: in RTL the earlier one points right.
const arrows = mountTiles('rtl-arrows');
arrows.tile('b').dispatch('click'); // choose b without moving it
assert.equal(arrows.button('Earlier').textContent, '→', 'RTL: the earlier control points right');
assert.equal(arrows.button('Later').textContent, '←', 'RTL: the later control points left');
arrows.button('Earlier').onclick();
assert.deepEqual(arrows.order(), ['b', 'a', 'c'], 'RTL: the right-pointing control moves the tile to the earlier place');
arrows.button('Later').onclick();
assert.deepEqual(arrows.order(), ['a', 'b', 'c'], 'RTL: the left-pointing control moves it back later');

// A saved tile the page no longer offers is still stepped over, keeping its slot.
const thinRtl = UI.deviceParts.tiles({ key: 'rtl-thin', standard });
thinRtl.render(offered);
thinRtl.toggle();
const orderRtl = () => thinRtl.grid.querySelectorAll('.dv-tile').map((n) => n.dataset.tile);
const savedRtl = () => JSON.parse(localStorage.getItem('twindesk.tiles.rtl-thin') || 'null');
thinRtl.grid.querySelectorAll('.dv-tile').find((n) => n.dataset.tile === 'a').focus();
press(document.activeElement, 'ArrowLeft'); // later in RTL
assert.deepEqual(orderRtl(), ['c', 'a'], 'RTL: the arrow steps over the tile that is not drawn');
assert.deepEqual(savedRtl().items.map((x) => x.id), ['c', 'b', 'a'], 'RTL: the undrawn tile keeps its saved place');
press(document.activeElement, 'ArrowRight');
assert.deepEqual(orderRtl(), ['a', 'c'], 'RTL: the arrow steps back');
assert.deepEqual(savedRtl().items.map((x) => x.id), ['a', 'b', 'c'], 'RTL: a round trip restores the saved order');

// Back in English the same keys keep their LTR meaning.
document.documentElement.dir = 'ltr';
const ltrAgain = mountTiles('ltr-again');
ltrAgain.tile('b').focus();
press(ltrAgain.tile('b'), 'ArrowRight');
assert.deepEqual(ltrAgain.order(), ['a', 'c', 'b'], 'LTR after RTL: ArrowRight still moves later');
assert.equal(ltrAgain.button('Earlier').textContent, '←', 'LTR after RTL: the earlier control points left again');

console.log('device-tiles-keyboard: keyboard reorder, removal, focus retention and RTL direction passed');

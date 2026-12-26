// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with node mac/test/clipboard-page-table.js
// The Mac Clipboard page follows the HIG rows for it (spec 5.1-5.3, 5.5):
// no introduction card over the controls, the master switch in a labelled row,
// and Recent as a table with headers, sorting and the keyboard.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '../..');

function makeDom() {
  const created = [];
  const document = { activeElement: null, addEventListener() {}, removeEventListener() {} };
  const node = (tag, opts = {}, children = []) => {
    const n = {
      tag, children: [], dataset: {}, attrs: {}, hidden: false, disabled: false, parentNode: null,
      class: opts.class || '', textContent: opts.text || '',
      style: { setProperty() {}, removeProperty() {}, left: '', top: '' },
      classList: { contains: () => false, add() {}, toggle() {}, remove() {} },
      append(...items) { for (const i of items) if (i != null && i !== false) { i.parentNode = n; n.children.push(i); } },
      prepend(...items) { for (const i of items.reverse()) if (i != null && i !== false) { i.parentNode = n; n.children.unshift(i); } },
      replaceChildren(...items) { n.children = items.filter((i) => i != null); for (const i of n.children) i.parentNode = n; },
      insertBefore(i, ref) {
        i.remove();
        i.parentNode = n;
        n.children.splice(ref ? n.children.indexOf(ref) : n.children.length, 0, i);
      },
      removeChild(i) {
        if (i.contains(document.activeElement)) document.activeElement = null;
        n.children = n.children.filter((c) => c !== i);
        i.parentNode = null;
      },
      remove() { if (n.parentNode) n.parentNode.removeChild(n); },
      setAttribute(k, v) { n.attrs[k] = String(v); },
      getAttribute(k) { return n.attrs[k] ?? null; },
      removeAttribute(k) { delete n.attrs[k]; },
      focus() { document.activeElement = n; },
      contains(x) { return x === n || n.children.some((c) => c.contains && c.contains(x)); },
      closest(selector) {
        for (let p = n; p; p = p.parentNode) if (p.class.split(' ').includes(selector.slice(1))) return p;
        return null;
      },
      querySelector(selector) {
        const action = /^\[data-clip-action="(\w+)"\]$/.exec(selector);
        if (action) return byClass(n, 'clip-acts').children.find((b) => b.dataset.clipAction === action[1]);
        return find(n, selector);
      },
    };
    n.children = [...children].filter(Boolean);
    for (const c of n.children) c.parentNode = n;
    created.push(n);
    return n;
  };
  const byClass = (n, cls) => {
    if (n.class && String(n.class).split(/\s+/).includes(cls)) return n;
    for (const c of n.children || []) { const hit = byClass(c, cls); if (hit) return hit; }
    return null;
  };
  const allByClass = (n, cls, out = []) => {
    if (n.class && String(n.class).split(/\s+/).includes(cls)) out.push(n);
    for (const c of n.children || []) allByClass(c, cls, out);
    return out;
  };
  const find = (n, selector) => (selector.startsWith('.') ? byClass(n, selector.slice(1)) : null);
  document.body = node('body');
  return { created, node, document, byClass, allByClass };
}

const dom = makeDom();
const { node, document } = dom;

const calls = [];
let tab;
let lastBubbles = null;
const UI = {
  state: null,
  tab(v) { tab = v; },
  el(tag, props = {}, children = []) {
    const n = node(tag, { class: props.class, text: props.text }, [].concat(children).filter(Boolean));
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') n.class = v;
      else if (k === 'text') n.textContent = v;
      else if (k === 'attrs') for (const [a, av] of Object.entries(v)) n.setAttribute(a, av);
      else n[k] = v;
    }
    return n;
  },
  api: {
    setClipboard: (p) => calls.push(['setClipboard', p]),
    openClip: (r) => calls.push(['openClip', r]),
    copyHistory: (r) => calls.push(['copyHistory', r]),
    pinHistory: (r) => calls.push(['pinHistory', r]),
    removeHistory: (r) => calls.push(['removeHistory', r]),
  },
  row(label, hint, controls = []) {
    const n = node('row', {}, controls);
    n.label = node('span', { class: 'label', text: label });
    n.hint = node('span', { class: 'hint', text: hint });
    n.setHint = (v) => { n.hint.textContent = v; };
    return n;
  },
  switch() { const el = node('switch'); return { el, set() {} }; },
  select() { const el = node('select'); return { el, set() {} }; },
  segmented() { const n = node('segment'); return { el: n, set() {} }; },
  note() { const n = node('note'); n.set = (v) => { n.textContent = v; }; return n; },
  button(text, click, cls) { const b = node('button', { text, class: cls }); b.onclick = click; return b; },
  card(title, rows, opts = {}) { return node('card', { class: opts.cls || '' }, rows); },
  historyCard() { return { el: node('div'), update() {} }; },
  feedPage(target, o) {
    lastBubbles = node('div', { class: 'hub-bubbles' });
    const scroll = node('div', { class: 'hub-conv-scroll' }, [lastBubbles]);
    target.append(node('div', { class: 'feed-main' }, [scroll]));
    target.append(...(o.settings || []));
    return { render() {} };
  },
  peer(s) { return { name: (s.client && s.client.name) || 'Peer' }; },
  ago(at) { return `t${at}`; },
  bytes(n) { return `${n} B`; },
  fill: (x) => x,
  clipRecipientLabel(h, peerName) { return h.dir === 'out' ? `To ${(h.to || []).join(', ') || 'here'}` : (h.from || peerName); },
};

const I18n = { t: (k) => k, locale: 'en' };
const window = { ClipAct: { of: (text) => (text.startsWith('http') ? { kind: 'link', url: text } : null) } };
vm.runInNewContext(fs.readFileSync(path.join(root, 'mac/ui-clipboard.js'), 'utf8'),
  { UI, I18n, window, document }, { filename: 'mac/ui-clipboard.js' });

// The page as both shells build it: a section with a header (the master switch) and the body.
// build(body, page) gets that section, never a { master, art } object.
const header = node('header', { class: 'page-head' });
const masterEl = node('input', { class: 'switch', attrs: { role: 'switch', 'aria-label': 'Clipboard' } });
header.append(masterEl);
const body = node('div', { class: 'page-body' });
const pageEl = node('section', { class: 'page' }, [header, body]);
const render = tab.build(body, pageEl);

// 5.1: the tab opts out of the shell's introduction card, which Direct and Multi-device honour.
assert.strictEqual(tab.featureArt, false, 'the Clipboard tab asks for no introduction card');
assert.strictEqual(header.children.includes(masterEl), false, 'the master switch leaves the header');
assert.strictEqual(masterEl.attrs['aria-label'], undefined, 'the row label names the switch');

// 5.2: the master switch is the first labelled row.
const shareRow = dom.created.find((n) => n.tag === 'row' && n.label && n.label.textContent === 'Share clipboard');
assert.ok(shareRow, 'a Share clipboard row holds the master switch');
assert.ok(shareRow.children.includes(masterEl), 'the master switch is in that row');
assert.strictEqual(body.children[0], shareRow.parentNode, 'the row is the first thing on the page');

// 5.3: Recent is a table with column headers.
const table = dom.byClass(body, 'clip-table');
assert.ok(table, 'the Clipboard page draws a table');
assert.strictEqual(table.attrs.role, 'grid');
const rowsEl = dom.byClass(table, 'clip-rows');
const sortButtons = () => dom.allByClass(table, 'clip-sort');
assert.deepStrictEqual(sortButtons().map((b) => b.textContent), ['From', 'Text', 'Size'], 'the table has its column headers');
assert.strictEqual(lastBubbles.hidden, true, 'the feed’s bubble list is hidden, not shown beside the table');

const state = {
  client: { name: 'Phone' },
  clipboard: {
    enabled: true, send: true, receive: true, mode: 'switch', maxKB: 64, skipApps: [], historySize: 100,
    history: [
      { historyId: 1, at: 100, dir: 'in', from: 'Phone', text: 'one', size: 3 },
      { historyId: 2, at: 200, dir: 'in', from: 'Phone', text: 'http://two', size: 10 },
      { historyId: 3, at: 300, dir: 'out', to: ['Mac'], text: 'three', size: 5 },
    ],
  },
};
UI.state = state;
render(state);

assert.strictEqual(rowsEl.children.length, 3, 'one table row per Recent item');
assert.deepStrictEqual(rowsEl.children.map((r) => r.dataset.clipRow), ['3', '2', '1'], 'newest first');
assert.strictEqual(rowsEl.children[0].attrs['aria-selected'], 'true', 'the first row is selected');
assert.strictEqual(rowsEl.children[0].attrs.tabindex, '0', 'the table has one tab stop');
assert.strictEqual(rowsEl.children[1].attrs.tabindex, '-1');

// The shell draws the page again every 15 s so relative times age: only their text changes, not the rows.
{
  const { ago } = UI;
  const rows = [...rowsEl.children];
  const whens = () => rowsEl.children.map((r) => dom.byClass(r, 'clip-when').textContent);
  assert.deepStrictEqual(whens(), ['t300', 't200', 't100']);
  UI.ago = (at) => `t${at}, 5 min later`;
  render(state);
  assert.deepStrictEqual(whens(), ['t300, 5 min later', 't200, 5 min later', 't100, 5 min later'], 'the times age');
  assert.ok(rowsEl.children.length === 3 && rowsEl.children.every((r, i) => r === rows[i]), 'the same rows, so the focused one keeps the keyboard');
  UI.ago = ago;
  render(state);
}

// Arrow keys move the selection.
table.onkeydown({ key: 'ArrowDown', preventDefault() {} });
assert.strictEqual(rowsEl.children[1].attrs['aria-selected'], 'true', '↓ moves the selection');
assert.strictEqual(rowsEl.children[0].attrs['aria-selected'], 'false');
table.onkeydown({ key: 'End', preventDefault() {} });
assert.strictEqual(rowsEl.children[2].attrs['aria-selected'], 'true', 'End selects the last row');

// Return opens an openable row, ⌘C copies, ⌫ removes.
table.onkeydown({ key: 'Home', preventDefault() {} }); // row 3: plain text
table.onkeydown({ key: 'Enter', preventDefault() {} });
assert.strictEqual(JSON.stringify(calls.at(-1)), JSON.stringify(['copyHistory', { id: 3 }]), 'Return copies a row that cannot open');
table.onkeydown({ key: 'ArrowDown', preventDefault() {} }); // row 2: a link
table.onkeydown({ key: 'Enter', preventDefault() {} });
assert.strictEqual(JSON.stringify(calls.at(-1)), JSON.stringify(['openClip', { id: 2 }]), 'Return opens a link');
table.onkeydown({ key: 'c', metaKey: true, preventDefault() {} });
assert.strictEqual(JSON.stringify(calls.at(-1)), JSON.stringify(['copyHistory', { id: 2 }]), '⌘C copies the selected row');
table.onkeydown({ key: 'Backspace', preventDefault() {} });
assert.strictEqual(JSON.stringify(calls.at(-1)), JSON.stringify(['removeHistory', { id: 2 }]), '⌫ removes the selected row');

// On a button inside the table (a sort header, a row's own Copy or Pin) Return and ⌫ are the button's.
{
  const before = calls.length;
  let prevented = 0;
  const onButton = { closest: (sel) => (sel === 'button' ? {} : null) };
  for (const key of ['Enter', 'Backspace', 'Delete']) table.onkeydown({ key, target: onButton, preventDefault() { prevented++; } });
  assert.strictEqual(calls.length, before, 'the selected clip is not opened, copied or removed');
  assert.strictEqual(prevented, 0, 'and the button still gets its own click');
  table.onkeydown({ key: 'ArrowDown', target: onButton, preventDefault() { prevented++; } });
  assert.strictEqual(prevented, 1, 'arrow keys still move the selection from a button');
  table.onkeydown({ key: 'ArrowUp', target: onButton, preventDefault() {} });
  table.onkeydown({ key: 'Enter', target: { closest: () => null }, preventDefault() {} });
  assert.strictEqual(JSON.stringify(calls.at(-1)), JSON.stringify(['openClip', { id: 2 }]), 'on a row Return still opens it');
}

// A header sorts, and says so.
const textHead = sortButtons().find((b) => b.textContent === 'Text');
textHead.onclick();
const textTh = textHead.parentNode;
assert.strictEqual(textTh.attrs['aria-sort'], 'ascending', 'the Text header reports its sort');
assert.deepStrictEqual(rowsEl.children.map((r) => r.dataset.clipRow), ['2', '1', '3'], 'Text sorts A→Z');

// The row menu lives on the document body, and its styles are scoped there too.
const lastRow = rowsEl.children.find((r) => r.dataset.clipRow === '2');
lastRow.oncontextmenu({ preventDefault() {}, clientX: 12, clientY: 34 });
const menu = dom.byClass(document.body, 'clip-menu');
assert.ok(menu, 'right-click opens the row menu on the document body');
assert.deepStrictEqual(menu.children.map((b) => b.textContent), ['Open', 'Copy', 'Pin', 'Remove'], 'the menu holds the row actions');
for (const css of ['mac/control-pages.css', 'mac/mesh/control-pages.css']) {
  const text = fs.readFileSync(path.join(root, css), 'utf8');
  assert.ok(text.includes('body > .clip-menu {'), `${css} styles the body-level menu`);
  assert.ok(!text.includes('#page-clipboard .clip-menu'), `${css} does not scope the menu under the page`);
}

// An empty size is still a named cell for a screen reader (#260).
state.clipboard.history = [{ historyId: 9, at: 400, dir: 'in', from: 'Phone', text: 'no size' }];
render(state);
const sizeCell = dom.byClass(rowsEl.children[0], 'clip-size');
assert.strictEqual(sizeCell.textContent, '—', 'an empty size shows a dash');
assert.strictEqual(sizeCell.attrs['aria-label'], 'No size', 'an empty size cell has a name');

// Push fresh snapshots while the keyboard is inside a surviving row. The current sort is Text.
state.clipboard.history = Array.from({ length: 5000 }, (_, i) => ({
  historyId: 100 + i, at: 5000 - i, dir: 'in', text: String(i).padStart(4, '0'),
}));
render(state);
const retained = rowsEl.children[123];
const copy = dom.byClass(retained, 'clip-acts').children[0];
copy.focus();
for (let i = 0; i < 5; i++) {
  state.clipboard.history.pop();
  state.clipboard.history.unshift({ historyId: 6000 + i, at: 6000 + i, dir: 'in', text: '!' + i });
  render(structuredClone(state));
  assert.strictEqual(rowsEl.children.length, 5000);
  assert.strictEqual(rowsEl.children[124 + i], retained, 'the sorted row stays attached');
  assert.strictEqual(document.activeElement, copy, 'the same Copy button keeps the keyboard');
}
copy.onclick();
assert.strictEqual(calls.at(-1)[1].id, 223, 'Copy still names the displayed clip');
const edited = state.clipboard.history.find((h) => h.historyId === 223);
edited.pinned = true;
render(state);
assert.strictEqual(document.activeElement, dom.byClass(rowsEl.children[128], 'clip-acts').children[0], 'a pin edit restores Copy on that clip');
assert.strictEqual(dom.byClass(rowsEl.children[128], 'clip-acts').children[1].textContent, 'Unpin');
assert.strictEqual(rowsEl.children.filter((r) => r.attrs.tabindex === '0').length, 1);

console.log('clipboard-page-table: no intro card, a labelled master row, a sortable Recent table with the keyboard, and a body-level row menu');

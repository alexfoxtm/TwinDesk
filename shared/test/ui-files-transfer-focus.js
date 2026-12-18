// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files transfers on the Mac: a progress redraw keeps the keyboard focus on the Pause button of
// the same batch, and the outbox redraw keeps it on the same action (Resume or Remove) of the same
// entry, without scrolling it back into view. When that batch or entry is gone the focus is not
// moved to another transfer. Direct and
// Multi-device load the same mac/ui-files.js (mac/mesh/control.html has <base href="../">), so
// the page is rendered once for each mode.
// Run: node shared/test/ui-files-transfer-focus.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// ---- a small DOM: enough Element for these pages, with real focus loss on detach ----
function makeDom() {
  const document = { activeElement: null };
  const inside = (node, root) => {
    for (let cur = node; cur; cur = cur.parentNode) if (cur === root) return true;
    return false;
  };
  const detach = (node) => {
    // A browser blurs a focused node that leaves the document.
    if (document.activeElement && inside(document.activeElement, node)) document.activeElement = document.body;
    node.parentNode = null;
  };
  function node(tag) {
    const classes = new Set();
    const n = {
      tag: String(tag).toLowerCase(),
      children: [],
      parentNode: null,
      attrs: {},
      dataset: {},
      listeners: {},
      hidden: false,
      disabled: false,
      checked: false,
      value: '',
      textContent: '',
      title: '',
      style: {},
      scrollTop: 0,
      get firstChild() { return n.children[0] || null; },
      get parentElement() { return n.parentNode; },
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
      remove() {
        if (n.parentNode) n.parentNode.children.splice(n.parentNode.children.indexOf(n), 1);
        detach(n);
      },
      setAttribute(k, v) { n.attrs[k] = String(v); },
      getAttribute(k) { return n.attrs[k]; },
      removeAttribute(k) { delete n.attrs[k]; },
      // A real <button>'s activation: the click handler, once.
      click() { if (typeof n.onclick === 'function') n.onclick({ target: n, preventDefault() {}, stopPropagation() {} }); },
      addEventListener(type, fn) { (n.listeners[type] || (n.listeners[type] = [])).push(fn); },
      removeEventListener() {},
      // A browser brings a focused element into view unless told not to. A node whose
      // clientHeight the test set is the scroll container; rows are 20 tall.
      focus(opts) {
        document.activeElement = n;
        if (opts && opts.preventScroll) return;
        let list = n;
        while (list && !(list.clientHeight > 0)) list = list.parentNode;
        if (!list) return;
        let row = n;
        while (row.parentNode !== list) row = row.parentNode;
        const top = list.children.indexOf(row) * 20;
        if (top < list.scrollTop) list.scrollTop = top;
        else if (top + 20 > list.scrollTop + list.clientHeight) list.scrollTop = top + 20 - list.clientHeight;
      },
      blur() { if (document.activeElement === n) document.activeElement = document.body; },
      scrollIntoView() {},
      contains(other) { return inside(other, n); },
      closest(selector) { for (let c = n; c; c = c.parentNode) if (c.matches && c.matches(selector)) return c; return null; },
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
      querySelector(selector) {
        // Search reads a row by its direct children (shared/ui-search.js).
        const m = /^:scope > \.([\w-]+) > \.([\w-]+)$/.exec(selector);
        if (m) {
          const mid = n.children.find((c) => c && c.classList && c.classList.contains(m[1]));
          return mid ? mid.children.find((c) => c && c.classList && c.classList.contains(m[2])) || null : null;
        }
        return n.querySelectorAll(selector)[0] || null;
      },
    };
    return n;
  }
  document.body = node('body');
  document.activeElement = document.body;
  document.createElement = (tag) => node(tag);
  document.createElementNS = (_ns, tag) => node(tag);
  return document;
}

const ROOT = path.join(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const I18n = {
  t: (key, vars) => String(key).replace(/\{(\w+)\}/g, (m, name) => (vars && Object.hasOwn(vars, name) ? String(vars[name]) : m)),
};

// The Mac Files page, as mac/control.js builds it, with only what this page reaches.
function mountFiles({ mesh, rememberedTab = null }) {
  const document = makeDom();
  const calls = [];
  const api = new Proxy({}, { get: (_target, name) => (...args) => { calls.push([name, ...args]); } });
  const UI = {
    api,
    el: (tag, props = {}, children = []) => {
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
    tab(def) { UI.spec = def; },
    button(text, onclick, cls = '') {
      const b = UI.el('button', { class: `btn ${cls}`.trim(), text });
      b.onclick = onclick;
      return b;
    },
    // mac/control.js's switch: a checkbox with role switch, its change the only thing that calls
    // back (a programmatic set moves the shown value and saves nothing).
    switch(change, { label = '' } = {}) {
      const e = UI.el('input', { type: 'checkbox', attrs: { role: 'switch', 'aria-label': label } });
      e.onchange = () => change(e.checked);
      return { el: e, set: (v) => { e.checked = !!v; }, disable: (d) => { e.disabled = !!d; } };
    },
    row(label, hint, controls = [], { literal = false, literalHint = literal } = {}) {
      const hintEl = UI.el('span', { class: 'hint', text: literalHint ? hint || '' : hint || '' });
      if (!hint) hintEl.hidden = true;
      const row = UI.el('div', { class: 'row' }, [
        UI.el('div', { class: 'text' }, [UI.el('span', { class: 'label', text: label }), hintEl]),
        UI.el('div', { class: 'controls' }, [].concat(controls).map((c) => (c && c.el) || c).filter(Boolean)),
      ]);
      row.hint = hintEl;
      row.setHint = (t) => { hintEl.textContent = t || ''; hintEl.hidden = !t; };
      return row;
    },
    card(title, rows) { return UI.el('div', { class: 'card' }, [UI.el('div', { class: 'card-title', text: title || '' }), ...[].concat(rows).filter(Boolean)]); },
    note(kind, text) { return UI.el('div', { class: `note ${kind}`, text }); },
    titled(title, child) { return UI.el('div', {}, [UI.el('div', { text: title }), child]); },
    pair(a, b) { return UI.el('div', { class: 'pair' }, [a, b]); },
    dir(name, rows) { return UI.el('div', { class: `dir-sec ${name}` }, rows); },
    // shared/ui-look.js's UI.tabbed: one pane shown, the remembered tab first.
    tabbed(_id, tabs) {
      const panes = UI.el('div', { class: 'tab-panes' });
      const boxes = tabs.map((tab) => {
        const box = UI.el('div', { class: 'tab-pane' }, [].concat(tab.cards).filter(Boolean));
        panes.append(box);
        return { id: tab.id, box };
      });
      const pick = boxes.find((b) => b.id === rememberedTab) || boxes[0];
      for (const b of boxes) b.box.hidden = b !== pick;
      return Object.assign(UI.el('div', { class: 'tabbed' }, [panes]), { spy() {}, chosen: pick && pick.id });
    },
    peer: () => ({ name: 'Desk' }),
    inMesh: () => mesh,
    meshDevices: () => [],
    keyRecorder: () => ({ el: UI.el('button', { class: 'keyrec' }), set() {} }),
    keysLabel: (v) => String(v || ''),
    ago: () => 'now',
    icon: (name) => UI.el('span', { class: `ico ${name}` }),
    fill: (text) => text,
  };
  const localStorage = { getItem: (key) => (key === 'td.tab.files' ? rememberedTab : null), setItem() {} };
  const window = { addEventListener() {} };
  vm.runInNewContext(read('mac/ui-files.js'), { UI, I18n, document, localStorage, window, console }, { filename: 'mac/ui-files.js' });
  const page = UI.el('section', { id: 'page-files' });
  const body = UI.el('div', { class: 'page-body' });
  page.append(body);
  const render = UI.spec.build(body);

  // What mac/ui-start.js and mac/control.js give Search. The page above is built, not rendered.
  const navBtn = UI.el('button', { class: 'nav-item' }, [UI.el('span', { class: 'label', text: 'File Sharing' })]);
  navBtn.dataset.base = 'files';
  const pages = UI.el('main');
  document.getElementById = (id) => (id === 'pages' ? pages : null);
  document.querySelectorAll = (sel) => (String(sel).startsWith('#nav') ? [navBtn] : []);
  UI.tabs = [{ id: 'files', title: 'File Sharing' }];
  UI.baseOf = (d) => d.base || d.id;
  UI.pageEl = () => page;
  UI.ensureAllBuilt = () => {};

  // The real Search index and collector (shared/search-index.js, shared/ui-search.js), over the
  // page just built. No state has been rendered into it.
  vm.runInNewContext(read('shared/search-index.js'), { window }, { filename: 'shared/search-index.js' });
  vm.runInNewContext(read('shared/ui-search.js'), { UI, I18n, document, navigator: { platform: 'MacIntel' }, window, setTimeout, clearTimeout }, { filename: 'shared/ui-search.js' });
  const searchTitles = (query) => {
    UI.search();
    const input = document.body.querySelectorAll('input').find((n) => n.attrs.type === 'search');
    input.value = query;
    for (const fn of input.listeners.input || []) fn({});
    return document.body.querySelectorAll('.search-title').map((n) => n.textContent);
  };
  return { document, body, page, render, UI, calls, searchTitles };
}

function state(over = {}) {
  const base = { sharedFolderShares: [], sharedFolderDevices: [], smb: {}, peers: [] };
  return {
    ...base, ...over,
    files: { outBatches: [], sending: [], sendingMore: 0, inBatches: [], receiving: [], receivingMore: 0, recent: [], sent: [], clip: {}, ...(over.files || {}) },
  };
}

const buttons = (root, text) => root.querySelectorAll('button').filter((b) => b.textContent === text);
const findButton = (root, text) => buttons(root, text)[0];
// The rows keep the batches' order, so the nth Pause is the nth batch's.
const pauseAt = (root, i) => buttons(root, 'Pause')[i];
// What has the focus, by the batch the page tags it with: the row's position may move.
const focusedPause = (document) => (document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.pauseBatch || null : null);

// One Pause scenario per mode: the same page code, with UI.inMesh on or off.
for (const mesh of [false, true]) {
  const mode = mesh ? 'Multi-device' : 'Direct';

  // Search (⌘K) reads a page's rows through the real collector. With the Settings tab remembered
  // from an earlier session, Files is built but never rendered in this one, so a row hidden only
  // in its render is still offered. Encrypt file transfers is Direct-only.
  {
    const { searchTitles } = mountFiles({ mesh, rememberedTab: 'settings' });
    const titles = searchTitles('encrypt');
    assert.equal(titles.includes('Encrypt file transfers'), !mesh,
      `${mode}: Search ${mesh ? 'does not offer' : 'offers'} Encrypt file transfers before the Files page renders`);
  }

  const { document, body, render, calls } = mountFiles({ mesh });
  const batch = (id, sent, extra = {}) => ({ id, name: `${id}.txt`, items: 1, bytes: 100, sent, canPause: true, ...extra });

  // Before the page ever renders: Search indexes a page by its rows, and can read one that never
  // rendered (its Settings tab was remembered), so a row Multi-device hides must already be hidden
  // when it is built, not only after the first state render.
  const encryptRow = () => body.querySelectorAll('.row').find((r) => r.querySelector('.label')?.textContent === 'Encrypt file transfers');
  const encryptSw = () => encryptRow()?.querySelector('input');
  assert.ok(encryptRow(), `${mode}: the Encrypt file transfers row is built`);
  assert.equal(encryptRow().hidden, mesh, `${mode}: before the first render the Encrypt file transfers row is ${mesh ? 'hidden' : 'shown'}`);

  render(state({ files: { outBatches: [batch('b1', 10)] } }));
  const first = pauseAt(body, 0);
  assert.ok(first, `${mode}: the batch has a Pause button`);
  first.focus();

  // A progress update rebuilds the rows; the focus follows the same batch.
  render(state({ files: { outBatches: [batch('b1', 20)] } }));
  const again = pauseAt(body, 0);
  assert.ok(again !== first, `${mode}: the progress update really rebuilt the button`);
  assert.ok(document.activeElement === again, `${mode}: focus stays on the same batch's Pause`);

  // Two batches: a change to the first keeps the focus on the second.
  render(state({ files: { outBatches: [batch('b1', 20), batch('b2', 5)] } }));
  pauseAt(body, 1).focus();
  render(state({ files: { outBatches: [batch('b1', 30), batch('b2', 5)] } }));
  assert.equal(focusedPause(document), 'b2', `${mode}: focus stays on its own batch`);

  // Reordered: the focused batch moves to the first row; exact identity, not the index, decides.
  pauseAt(body, 1).focus();
  render(state({ files: { outBatches: [batch('b2', 6), batch('b1', 30)] } }));
  assert.equal(focusedPause(document), 'b2', `${mode}: after a reorder the focus is on the same batch`);
  assert.ok(document.activeElement === pauseAt(body, 0), `${mode}: the same batch, now the first row`);

  // The focused batch disappears: no other transfer takes the focus.
  pauseAt(body, 0).focus();
  render(state({ files: { outBatches: [batch('b1', 40)] } }));
  assert.ok(document.activeElement === document.body, `${mode}: a gone batch leaves the focus on the body`);
  assert.equal(focusedPause(document), null, `${mode}: a gone batch leaves no Pause focused`);
  assert.ok(document.activeElement !== pauseAt(body, 0), `${mode}: never another transfer's Pause`);

  // Cancel is one element for the page's life, so a progress update cannot discard its focus.
  const cancel = findButton(body, 'Cancel');
  assert.ok(cancel, `${mode}: the Cancel button is there while sending`);
  render(state({ files: { outBatches: [batch('b1', 50), batch('b3', 1)] } }));
  assert.ok(findButton(body, 'Cancel') === cancel, `${mode}: Cancel is not rebuilt`);

  // A redraw that keeps the focus must not pull the page back to it: the Pause can be focused
  // and then scrolled out of view, and a plain .focus() would scroll it back in.
  const many = Array.from({ length: 10 }, (_, i) => batch(`s${i}`, 10));
  render(state({ files: { outBatches: many } }));
  const progress = pauseAt(body, 0).parentNode.parentNode.parentNode;
  progress.clientHeight = 60; // three 20-tall rows in view
  pauseAt(body, 7).focus(); // the browser brings the focused row into view
  assert.equal(progress.scrollTop, 100, `${mode}: focusing a row below the fold scrolls to it`);
  progress.scrollTop = 0; // the person scrolls back up; the Pause is now out of view
  render(state({ files: { outBatches: many.map((b, i) => (i === 7 ? batch('s7', 20) : b)) } }));
  assert.equal(progress.scrollTop, 0, `${mode}: a progress redraw does not pull the scroll back to the focused Pause`);
  assert.equal(focusedPause(document), 's7', `${mode}: and the focus is still on that batch`);
  document.activeElement.onclick();
  assert.deepEqual(calls.filter((c) => c[0] === 'pauseSend').pop(), ['pauseSend', 's7'], `${mode}: the focused Pause still pauses its own batch`);

  // Two transfers at once: the visible text stays Pause, and each accessible name says
  // which transfer that button pauses, by file, never by a full folder path.
  render(state({ files: { outBatches: [batch('n1', 10), batch('n2', 40)] } }));
  const named = buttons(body, 'Pause');
  assert.equal(named.length, 2, `${mode}: two batches have two Pause buttons`);
  assert.equal(named[0].textContent, 'Pause', `${mode}: the visible Pause text is kept`);
  const nameOf = (b) => b.getAttribute('aria-label') || b.textContent;
  assert.notEqual(nameOf(named[0]), nameOf(named[1]), `${mode}: two transfers never share one accessible name`);
  assert.match(nameOf(named[0]), /n1\.txt/, `${mode}: the first Pause names its own file`);
  assert.match(nameOf(named[1]), /n2\.txt/, `${mode}: the second Pause names its own file`);
  assert.ok(!nameOf(named[0]).includes('n2.txt'), `${mode}: the first Pause does not name the other transfer`);
  assert.ok(!nameOf(named[0]).includes('/'), `${mode}: the accessible name keeps no folder path`);
  named[0].onclick();
  named[1].onclick();
  assert.deepEqual(calls.filter((c) => c[0] === 'pauseSend').slice(-2), [['pauseSend', 'n1'], ['pauseSend', 'n2']], `${mode}: each named Pause still pauses its own batch`);

  // Same file name twice: the two rows read the same, so each Pause gets its own place.
  // The ordinal is a number only: no folder path, no batch id.
  render(state({ files: { outBatches: [batch('d1', 10, { name: 'report.txt' }), batch('d2', 40, { name: 'report.txt' })] } }));
  const twins = buttons(body, 'Pause');
  assert.equal(twins.length, 2, `${mode}: two same-named transfers have two Pause buttons`);
  assert.notEqual(nameOf(twins[0]), nameOf(twins[1]), `${mode}: the same file name still gives two different names`);
  assert.match(nameOf(twins[0]), /1 of 2/, `${mode}: the first same-named Pause is 1 of 2`);
  assert.match(nameOf(twins[1]), /2 of 2/, `${mode}: the second same-named Pause is 2 of 2`);
  assert.ok(!nameOf(twins[0]).includes('d1') && !nameOf(twins[0]).includes('d2'), `${mode}: the ordinal is not a batch id`);
  twins[0].onclick();
  twins[1].onclick();
  assert.deepEqual(calls.filter((c) => c[0] === 'pauseSend').slice(-2), [['pauseSend', 'd1'], ['pauseSend', 'd2']], `${mode}: each same-named Pause still pauses its own batch`);

  // Two sends of two items: mac/filesend.js names both "2 items", so the count alone collides.
  render(state({ files: { outBatches: [batch('m1', 10, { name: '2 items', items: 2 }), batch('m2', 40, { name: '2 items', items: 2 })] } }));
  const counted = buttons(body, 'Pause');
  assert.equal(counted.length, 2, `${mode}: two equal-count transfers have two Pause buttons`);
  assert.notEqual(nameOf(counted[0]), nameOf(counted[1]), `${mode}: an equal count still gives two different names`);
  assert.match(nameOf(counted[0]), /2 items/, `${mode}: each keeps the count it shows`);
  assert.match(nameOf(counted[0]), /1 of 2/, `${mode}: the first of two equal counts is 1 of 2`);
  assert.match(nameOf(counted[1]), /2 of 2/, `${mode}: the second of two equal counts is 2 of 2`);
  assert.ok(!nameOf(counted[0]).includes('m1') && !nameOf(counted[0]).includes('m2'), `${mode}: the ordinal is not a batch id`);
  counted[0].onclick();
  counted[1].onclick();
  assert.deepEqual(calls.filter((c) => c[0] === 'pauseSend').slice(-2), [['pauseSend', 'm1'], ['pauseSend', 'm2']], `${mode}: each equal-count Pause still pauses its own batch`);

  // A file can really be named like an ordinal: "report.txt" twice and "report.txt (1 of 2)".
  // Numbering equal rows alone would make the first and the third both read "1 of 2", so once
  // that happens every pausable row is numbered by its place among all of them.
  render(state({ files: { outBatches: [
    batch('g1', 10, { name: 'report.txt' }),
    batch('g2', 40, { name: 'report.txt' }),
    batch('g3', 70, { name: 'report.txt (1 of 2)' }),
  ] } }));
  const mixed = buttons(body, 'Pause');
  assert.equal(mixed.length, 3, `${mode}: three transfers have three Pause buttons`);
  assert.equal(new Set(mixed.map(nameOf)).size, 3, `${mode}: a name that looks like an ordinal still leaves three different names`);
  assert.match(nameOf(mixed[0]), /1 of 3/, `${mode}: the first colliding row is 1 of 3`);
  assert.match(nameOf(mixed[1]), /2 of 3/, `${mode}: the second colliding row is 2 of 3`);
  assert.match(nameOf(mixed[2]), /3 of 3/, `${mode}: the third colliding row is 3 of 3`);
  assert.ok(mixed.every((b) => !nameOf(b).includes('g1') && !nameOf(b).includes('g2') && !nameOf(b).includes('g3')), `${mode}: the ordinal is not a batch id`);
  mixed.forEach((b) => b.onclick());
  assert.deepEqual(calls.filter((c) => c[0] === 'pauseSend').slice(-3), [['pauseSend', 'g1'], ['pauseSend', 'g2'], ['pauseSend', 'g3']], `${mode}: each numbered Pause still pauses its own batch`);

  // A screen reader collapses runs of whitespace, so two labels that differ only there sound the
  // same. They are compared on a trimmed, run-collapsed key: both get an ordinal, and each still
  // emits its raw label.
  render(state({ files: { outBatches: [batch('q1', 10, { name: 'Q1 notes.txt' }), batch('q2', 40, { name: 'Q1  notes.txt' })] } }));
  const spaced = buttons(body, 'Pause');
  assert.equal(spaced.length, 2, `${mode}: two names that differ only in whitespace have two Pause buttons`);
  assert.equal(new Set(spaced.map(nameOf)).size, 2, `${mode}: whitespace-only twins still get two different names`);
  assert.match(nameOf(spaced[0]), /Q1 notes\.txt/, `${mode}: the first keeps its single space`);
  assert.match(nameOf(spaced[1]), /Q1  notes\.txt/, `${mode}: the second keeps its double space`);
  assert.match(nameOf(spaced[0]), /1 of 2/, `${mode}: the first whitespace twin is 1 of 2`);
  assert.match(nameOf(spaced[1]), /2 of 2/, `${mode}: the second whitespace twin is 2 of 2`);
  spaced[0].onclick();
  spaced[1].onclick();
  assert.deepEqual(calls.filter((c) => c[0] === 'pauseSend').slice(-2), [['pauseSend', 'q1'], ['pauseSend', 'q2']], `${mode}: each whitespace twin Pause pauses its own batch`);

  // The final collision check compares the same normalized key: "x  (1 of 2)" with two spaces is
  // the ordinal pass's own "(1 of 2)" once whitespace is flattened, so after numbering the first
  // and the third still match and every row is numbered by its place among all of them.
  render(state({ files: { outBatches: [batch('z1', 10, { name: 'x' }), batch('z2', 40, { name: 'x' }), batch('z3', 70, { name: 'x  (1 of 2)' })] } }));
  const flatten = (s) => s.replace(/\s+/g, ' ').trim();
  const triple = buttons(body, 'Pause');
  assert.equal(triple.length, 3, `${mode}: three transfers have three Pause buttons`);
  assert.equal(new Set(triple.map((b) => flatten(nameOf(b)))).size, 3, `${mode}: flattened names stay three different names`);
  assert.match(nameOf(triple[0]), /1 of 3/, `${mode}: the first is 1 of 3 when a spaced ordinal-looking name collides`);
  assert.match(nameOf(triple[1]), /2 of 3/, `${mode}: the second is 2 of 3`);
  assert.match(nameOf(triple[2]), /3 of 3/, `${mode}: the third is 3 of 3`);
  triple.forEach((b) => b.onclick());
  assert.deepEqual(calls.filter((c) => c[0] === 'pauseSend').slice(-3), [['pauseSend', 'z1'], ['pauseSend', 'z2'], ['pauseSend', 'z3']], `${mode}: each numbered Pause still pauses its own batch`);

  // A progress redraw keeps each duplicate's ordinal and the focus on its own batch.
  render(state({ files: { outBatches: [batch('d1', 50, { name: 'report.txt' }), batch('d2', 40, { name: 'report.txt' })] } }));
  const before = buttons(body, 'Pause').map(nameOf);
  pauseAt(body, 1).focus();
  render(state({ files: { outBatches: [batch('d1', 60, { name: 'report.txt' }), batch('d2', 40, { name: 'report.txt' })] } }));
  assert.deepEqual(buttons(body, 'Pause').map(nameOf), before, `${mode}: a redraw keeps the ordinals`);
  assert.equal(focusedPause(document), 'd2', `${mode}: a redraw keeps the focus on the same duplicate`);
  document.activeElement.onclick();
  assert.deepEqual(calls.filter((c) => c[0] === 'pauseSend').pop(), ['pauseSend', 'd2'], `${mode}: the focused duplicate still pauses its own batch`);

  // Encrypt file transfers is a one-to-one switch: unencrypted transfers (fxPlain) stay Direct
  // only, and Multi-device's file engine has no plain key (docs/mesh.md). Multi-device therefore
  // hides its row, while Direct keeps it and its switch follows files.plain.
  assert.ok(encryptRow(), `${mode}: the Encrypt file transfers row is on the page`);
  assert.equal(encryptRow().hidden, mesh, `${mode}: the Encrypt file transfers row is ${mesh ? 'hidden' : 'shown'}`);
  assert.equal(encryptSw().checked, true, `${mode}: transfers are encrypted by default`);
  render(state({ files: { plain: true } }));
  assert.equal(encryptSw().checked, false, `${mode}: the switch shows plain transfers off`);
  assert.equal(encryptRow().hidden, mesh, `${mode}: the row stays ${mesh ? 'hidden' : 'shown'} with plain on`);

  // The Settings tab remembered from an earlier session shows the Settings view before any state
  // render. A value that changes in that gap (the host pushed it, or the phone followed its
  // computer) must be what the first render shows, never the one the page was built with; reading
  // it again must not save it back. The switch's checked state is what a screen reader reads for
  // its role switch, so it is asserted directly. An explicit activation still saves once.
  {
    const { document: sdoc, body: sbody, render: srender, calls: scalls } = mountFiles({ mesh, rememberedTab: 'settings' });
    const srow = () => sbody.querySelectorAll('.row').find((r) => r.querySelector('.label')?.textContent === 'Encrypt file transfers');
    const ssw = () => srow()?.querySelector('input');
    assert.ok(srow(), `${mode}: the remembered Settings view built the Encrypt row`);
    assert.equal(ssw().getAttribute('role'), 'switch', `${mode}: the Encrypt control is a switch`);
    assert.equal(srow().hidden, mesh, `${mode}: before the first render the remembered Settings view ${mesh ? 'hides' : 'shows'} the Encrypt row`);
    ssw().focus();
    // The remembered value changes before the first render: unencrypted transfers were turned on.
    srender(state({ files: { plain: true } }));
    assert.equal(ssw().checked, false, `${mode}: the first render shows the changed value, not the one at construction`);
    assert.equal(srow().hidden, mesh, `${mode}: the row stays ${mesh ? 'hidden' : 'shown'} with the changed value`);
    assert.ok(sdoc.activeElement === ssw(), `${mode}: the render keeps the keyboard on the switch`);
    assert.deepEqual(scalls.filter((c) => c[0] === 'setFiles'), [], `${mode}: showing the changed value queues no save`);
    ssw().checked = true;
    ssw().onchange();
    const saved = scalls.filter((c) => c[0] === 'setFiles');
    assert.equal(saved.length, 1, `${mode}: the switch saves once`);
    assert.equal(saved[0][1].plain, false, `${mode}: the switch saves only what the person changed`);
  }
}

// ---- Recent files as a table (mac/ui-files.js, issue #241) ----
{
  const { document, body, render, calls } = mountFiles({ mesh: false });
  const at = Date.now() - 60000;
  const received = 'Synthetic_X.bin';
  const path = '/Users/example/Received/picture.png';
  const files = {
    recent: [{ name: received, path, ok: true, at }],
    sent: [{ name: 'Sent.txt', where: '/Users/example/Downloads/Sent.txt', ok: true, at: at - 1000 }],
  };
  render(state({ files }));
  const list = body.querySelectorAll('.history').find((n) => n.getAttribute('role') === 'table');
  assert.ok(list, 'the Recent files list is a table');
  assert.equal(list.getAttribute('aria-label'), 'Recent files', 'the table is named');
  const head = list.parentNode.querySelector('.hist-head');
  assert.ok(head, 'the table has a header row above it');
  assert.deepEqual(head.children.map((c) => c.getAttribute('role')), ['presentation', 'columnheader', 'columnheader']);
  const rows = list.querySelectorAll('.hist-item');
  assert.equal(rows.length, 2, 'one row per recent transfer');
  assert.deepEqual(rows.map((r) => r.getAttribute('role')), ['row', 'row']);
  assert.deepEqual(rows.map((r) => r.tabIndex), [0, -1], 'the table is one tab stop, on its first row');
  assert.equal(rows[0].querySelector('.hist-preview').textContent, received, 'the newest transfer is first');
  const key = (row, k, mods = {}) => {
    const e = { key: k, preventDefault() {}, altKey: !!mods.altKey, metaKey: !!mods.metaKey, ctrlKey: !!mods.ctrlKey };
    for (const fn of row.listeners.keydown || []) fn(e);
  };
  // ↓/↑ move the keyboard and the table's one tab stop.
  rows[0].focus();
  key(rows[0], 'ArrowDown');
  assert.equal(document.activeElement, rows[1]);
  assert.deepEqual([rows[0].tabIndex, rows[1].tabIndex], [-1, 0]);
  key(rows[1], 'ArrowUp');
  assert.equal(document.activeElement, rows[0]);
  // ⌘C copies the row's name and where it is.
  key(rows[0], 'c', { metaKey: true });
  assert.deepEqual(calls.filter((c) => c[0] === 'copyText').pop(), ['copyText', `${received}\n${path}`]);
  // Return presses the row's own action: Show, for a received file.
  key(rows[0], 'Enter');
  assert.deepEqual(calls.filter((c) => c[0] === 'revealDrop').pop(), ['revealDrop', 0]);
  // A rebuild (another row changed) keeps the keyboard on the same row.
  rows[0].focus();
  render(state({ files: { ...files, sent: [{ ...files.sent[0], at: at - 2000 }] } }));
  const again = body.querySelectorAll('.hist-item');
  assert.equal(document.activeElement, again[0], 'the focused row gets the keyboard back after a rebuild');
}

// ---- the outbox's Resume button (shared/ui-outbox.js) ----
function mountOutbox(translate = I18n.t, ago = () => 'now') {
  const document = makeDom();
  const resumed = [];
  const forgotten = [];
  const api = { setFiles() {}, resumeSend(id) { resumed.push(id); }, forgetSend(id) { forgotten.push(id); } };
  const UI = {
    el: (tag, props = {}, children = []) => {
      const e = document.createElement(tag);
      for (const [k, v] of Object.entries(props)) {
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else e[k] = v;
      }
      for (const c of [].concat(children)) if (c != null && c !== false) e.append(c);
      return e;
    },
    icon: (name) => UI.el('span', { class: `ico ${name}` }),
    select: (_options, _change) => ({ el: UI.el('select'), set() {} }),
    row: (label, hint, controls = []) => UI.el('div', { class: 'row' }, [UI.el('span', { text: label }), UI.el('span', { text: hint }), ...controls.map((c) => (c && c.el) || c).filter(Boolean)]),
    card: (title, rows) => UI.el('div', { class: 'card' }, [UI.el('div', { text: title }), ...rows]),
    button: (text, onclick, cls = '') => Object.assign(UI.el('button', { class: cls, text }), { onclick }),
    ago,
  };
  vm.runInNewContext(read('shared/ui-outbox.js'), { UI, I18n: { t: translate }, document }, { filename: 'shared/ui-outbox.js' });
  const box = UI.outboxCard(api);
  return { document, box, UI, resumed, forgotten };
}

// The Keep files to send select: its row's label is a plain span, not a <label> for the
// select, so the control had no accessible name. It is named with the same translated label
// the row shows, never a fixed English string.
{
  const asked = [];
  const { box } = mountOutbox((key, vars) => {
    asked.push(key);
    return key === 'Keep files to send' ? 'Zu sendende Dateien behalten' : I18n.t(key, vars);
  });
  const keep = box.card.querySelector('select');
  assert.ok(keep, 'the Keep files to send select is rendered');
  assert.equal(keep.getAttribute('aria-label'), 'Zu sendende Dateien behalten', 'the select is named by its row’s translated label');
  assert.ok(asked.includes('Keep files to send'), 'the name goes through I18n.t, not a fixed English string');
}

{
  const { document, box, resumed, forgotten } = mountOutbox();
  const entry = (id, extra = {}) => ({ id, state: 'paused', name: `${id}.txt`, files: 1, peerName: 'Desk', at: 1, ...extra });
  // The entries keep their order, so the nth Resume is the nth paused entry's.
  const resumeAt = (i) => buttons(box.card, 'Resume')[i];
  // What has the focus, by the entry the outbox tags it with: the row's position may move.
  const focusedResume = (document) => (document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.resumeSend || null : null);

  // The outbox is a table too: a header row above the list, row roles and one tab stop.
  const listRows = () => box.card.querySelectorAll('.hist-item');
  box.update({ outboxHours: 24, outbox: [entry('o1'), entry('o2')] });
  assert.equal(box.card.querySelector('.history').getAttribute('role'), 'table', 'the outbox list is a table');
  assert.deepEqual(listRows().map((r) => r.getAttribute('role')), ['row', 'row']);
  assert.deepEqual(listRows().map((r) => r.tabIndex), [0, -1], 'the outbox table is one tab stop');
  listRows()[0].focus();
  listRows()[0].listeners.keydown.forEach((fn) => fn({ key: 'ArrowDown', preventDefault() {} }));
  assert.equal(document.activeElement, listRows()[1], '↓ moves the keyboard and the tab stop');
  assert.deepEqual(listRows().map((r) => r.tabIndex), [-1, 0]);
  // Enter on a row's own control is that control's: on Remove it never clicks the first button (Resume).
  box.update({ outboxHours: 24, outbox: [entry('x1')] });
  const removeX = buttons(box.card, 'Remove')[0];
  const resumeBefore = resumed.length;
  const forgetBefore = forgotten.length;
  listRows()[0].listeners.keydown.forEach((fn) => fn({ key: 'Enter', target: removeX, preventDefault() {} }));
  assert.equal(resumed.length, resumeBefore, 'Enter on Remove does not Resume');
  assert.equal(forgotten.length, forgetBefore, 'the row handler does not click Remove either');

  box.update({ outboxHours: 24, outbox: [entry('o1')] });
  const first = resumeAt(0);
  assert.ok(first, 'the paused entry has Resume');
  first.focus();

  box.update({ outboxHours: 24, outbox: [entry('o1', { name: 'renamed.txt' })] });
  const again = resumeAt(0);
  assert.ok(again !== first, 'the outbox update really rebuilt Resume');
  assert.ok(document.activeElement === again, 'focus stays on the same entry’s Resume');

  box.update({ outboxHours: 24, outbox: [entry('o1'), entry('o2')] });
  resumeAt(1).focus();
  box.update({ outboxHours: 24, outbox: [entry('o1', { name: 'renamed again.txt' }), entry('o2')] });
  assert.equal(focusedResume(document), 'o2', 'focus stays on its own entry');

  // Reordered: the focused entry moves to the first row; exact identity, not the index, decides.
  resumeAt(1).focus();
  box.update({ outboxHours: 24, outbox: [entry('o2'), entry('o1', { name: 'renamed once more.txt' })] });
  assert.equal(focusedResume(document), 'o2', 'after a reorder the focus is on the same entry');
  assert.ok(document.activeElement === resumeAt(0), 'the same entry, now first');

  // Back to a known order: o1 first.
  box.update({ outboxHours: 24, outbox: [entry('o1'), entry('o2')] });
  resumeAt(0).focus();
  box.update({ outboxHours: 24, outbox: [entry('o1', { state: 'waiting' }), entry('o2')] });
  assert.ok(document.activeElement === document.body, 'a resumed entry leaves the focus on the body');
  assert.ok(document.activeElement !== resumeAt(0), 'never another entry’s Resume');

  // The focused entry is removed: no other entry takes the focus.
  resumeAt(0).focus();
  box.update({ outboxHours: 24, outbox: [entry('o1')] });
  assert.ok(document.activeElement === document.body, 'a removed entry leaves the focus on the body');
  assert.equal(focusedResume(document), null, 'a removed entry leaves no Resume focused');

  // Same for Resume: a redraw must not pull the scroll back to a focused button out of view.
  const many = Array.from({ length: 10 }, (_, i) => entry(`s${i}`));
  box.update({ outboxHours: 24, outbox: many });
  const list = resumeAt(0).closest('.history');
  list.clientHeight = 60; // three 20-tall rows in view
  resumeAt(7).focus();
  assert.equal(list.scrollTop, 120, 'focusing a Resume below the fold scrolls to it (the header row is the list’s first child)');
  list.scrollTop = 0;
  box.update({ outboxHours: 24, outbox: many.map((e, i) => (i === 7 ? entry('s7', { name: 'renamed.txt' }) : e)) });
  assert.equal(list.scrollTop, 0, 'an outbox redraw does not pull the scroll back to the focused Resume');
  assert.equal(focusedResume(document), 's7', 'and the focus is still on that entry');
  document.activeElement.onclick();
  assert.deepEqual(resumed, ['s7'], 'the focused Resume still resumes its own entry');

  // Two paused entries: the visible text stays Resume, and each accessible name says which
  // entry that button resumes, by file, never by a full folder path.
  box.update({ outboxHours: 24, outbox: [entry('u1', { name: 'first.txt' }), entry('u2', { name: 'second.txt' })] });
  const named = buttons(box.card, 'Resume');
  assert.equal(named.length, 2, 'two paused entries have two Resume buttons');
  assert.equal(named[0].textContent, 'Resume', 'the visible Resume text is kept');
  const nameOf = (b) => b.getAttribute('aria-label') || b.textContent;
  assert.notEqual(nameOf(named[0]), nameOf(named[1]), 'two entries never share one accessible name');
  assert.match(nameOf(named[0]), /first\.txt/, 'the first Resume names its own file');
  assert.match(nameOf(named[1]), /second\.txt/, 'the second Resume names its own file');
  assert.ok(!nameOf(named[0]).includes('/'), 'the accessible name keeps no folder path');
  named[0].onclick();
  named[1].onclick();
  assert.deepEqual(resumed.slice(-2), ['u1', 'u2'], 'each named Resume still resumes its own entry');

  // Same file name twice: each Resume gets its own place, a number only: no path, no entry id.
  box.update({ outboxHours: 24, outbox: [entry('v1', { name: 'same.txt' }), entry('v2', { name: 'same.txt' })] });
  {
    const twins = buttons(box.card, 'Resume');
    assert.notEqual(nameOf(twins[0]), nameOf(twins[1]), 'the same file name still gives two different names');
    assert.match(nameOf(twins[0]), /1 of 2/, 'the first same-named Resume is 1 of 2');
    assert.match(nameOf(twins[1]), /2 of 2/, 'the second same-named Resume is 2 of 2');
    assert.ok(!nameOf(twins[0]).includes('v1') && !nameOf(twins[0]).includes('v2'), 'the ordinal is not an entry id');
    twins[0].onclick();
    twins[1].onclick();
    assert.deepEqual(resumed.slice(-2), ['v1', 'v2'], 'each same-named Resume still resumes its own entry');
  }

  // Two paused multi-file entries: mac/filesend.js names both "2 items", so the count collides.
  box.update({ outboxHours: 24, outbox: [entry('w1', { name: '2 items', files: 2 }), entry('w2', { name: '2 items', files: 2 })] });
  {
    const counted = buttons(box.card, 'Resume');
    assert.notEqual(nameOf(counted[0]), nameOf(counted[1]), 'an equal count still gives two different names');
    assert.match(nameOf(counted[0]), /2 items/, 'each keeps the count it shows');
    assert.match(nameOf(counted[0]), /1 of 2/, 'the first of two equal counts is 1 of 2');
    assert.match(nameOf(counted[1]), /2 of 2/, 'the second of two equal counts is 2 of 2');
    assert.ok(!nameOf(counted[0]).includes('w1') && !nameOf(counted[0]).includes('w2'), 'the ordinal is not an entry id');
    counted[0].onclick();
    counted[1].onclick();
    assert.deepEqual(resumed.slice(-2), ['w1', 'w2'], 'each equal-count Resume still resumes its own entry');
  }

  // A name can really end like an ordinal: "same.txt" twice and "same.txt (1 of 2)". Numbering
  // equal entries alone would make the first and the third both read "1 of 2", so once that
  // happens every paused entry is numbered by its place among all of them.
  box.update({ outboxHours: 24, outbox: [entry('x1', { name: 'same.txt' }), entry('x2', { name: 'same.txt' }), entry('x3', { name: 'same.txt (1 of 2)' })] });
  {
    const mixed = buttons(box.card, 'Resume');
    assert.equal(mixed.length, 3, 'three paused entries have three Resume buttons');
    assert.equal(new Set(mixed.map(nameOf)).size, 3, 'a name that looks like an ordinal still leaves three different names');
    assert.match(nameOf(mixed[0]), /1 of 3/, 'the first colliding Resume is 1 of 3');
    assert.match(nameOf(mixed[1]), /2 of 3/, 'the second colliding Resume is 2 of 3');
    assert.match(nameOf(mixed[2]), /3 of 3/, 'the third colliding Resume is 3 of 3');
    assert.ok(mixed.every((b) => !nameOf(b).includes('x1') && !nameOf(b).includes('x2') && !nameOf(b).includes('x3')), 'the ordinal is not an entry id');
    mixed.forEach((b) => b.onclick());
    assert.deepEqual(resumed.slice(-3), ['x1', 'x2', 'x3'], 'each numbered Resume still resumes its own entry');
  }

  // An entry with no name (several paths added at once) still says how many files.
  box.update({ outboxHours: 24, outbox: [entry('u3', { name: '', files: 3 })] });
  assert.match(nameOf(buttons(box.card, 'Resume')[0]), /3 files/, 'a multi-file Resume says how many files');

  // A screen reader collapses runs of whitespace, so two labels that differ only there sound the
  // same. They are compared on a trimmed, run-collapsed key: both get an ordinal, and each still
  // emits its raw label.
  box.update({ outboxHours: 24, outbox: [entry('q1', { name: 'Q1 notes.txt' }), entry('q2', { name: 'Q1  notes.txt' })] });
  {
    const spaced = buttons(box.card, 'Resume');
    assert.equal(new Set(spaced.map(nameOf)).size, 2, 'whitespace-only twins still get two different Resume names');
    assert.match(nameOf(spaced[0]), /Q1 notes\.txt/, 'the first Resume keeps its single space');
    assert.match(nameOf(spaced[1]), /Q1  notes\.txt/, 'the second Resume keeps its double space');
    assert.match(nameOf(spaced[0]), /1 of 2/, 'the first whitespace twin Resume is 1 of 2');
    assert.match(nameOf(spaced[1]), /2 of 2/, 'the second whitespace twin Resume is 2 of 2');
    spaced[0].onclick();
    spaced[1].onclick();
    assert.deepEqual(resumed.slice(-2), ['q1', 'q2'], 'each whitespace twin Resume still resumes its own entry');
  }

  // The final collision check compares the same normalized key: "x  (1 of 2)" with two spaces is
  // the ordinal pass's own "(1 of 2)" once whitespace is flattened, so after numbering the first
  // and the third still match and every entry is numbered by its place among all of them.
  box.update({ outboxHours: 24, outbox: [entry('z1', { name: 'x' }), entry('z2', { name: 'x' }), entry('z3', { name: 'x  (1 of 2)' })] });
  {
    const flatten = (s) => s.replace(/\s+/g, ' ').trim();
    const triple = buttons(box.card, 'Resume');
    assert.equal(triple.length, 3, 'three paused entries have three Resume buttons');
    assert.equal(new Set(triple.map((b) => flatten(nameOf(b)))).size, 3, 'flattened Resume names stay three different names');
    assert.match(nameOf(triple[0]), /1 of 3/, 'the first Resume is 1 of 3 when a spaced ordinal-looking name collides');
    assert.match(nameOf(triple[1]), /2 of 3/, 'the second Resume is 2 of 3');
    assert.match(nameOf(triple[2]), /3 of 3/, 'the third Resume is 3 of 3');
    triple.forEach((b) => b.onclick());
    assert.deepEqual(resumed.slice(-3), ['z1', 'z2', 'z3'], 'each numbered Resume still resumes its own entry');
  }

  // ---- Remove, on every row (waiting and paused), in shared/ui-outbox.js ----
  const removeAt = (i) => buttons(box.card, 'Remove')[i];
  const focusedRemove = (document) => (document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.forgetSend || null : null);

  // Mixed waiting and paused rows that read the same: Remove is on all of them, so its
  // ordinals count every row, in display order, not only the paused ones.
  box.update({ outboxHours: 24, outbox: [
    entry('r1', { name: 'dup.txt' }),
    entry('r2', { name: 'dup.txt', state: 'waiting' }),
    entry('r3', { name: 'dup.txt' }),
  ] });
  {
    const removes = buttons(box.card, 'Remove');
    assert.equal(removes.length, 3, 'every row has Remove');
    assert.equal(removes[0].textContent, 'Remove', 'the visible Remove text is kept');
    assert.equal(new Set(removes.map(nameOf)).size, 3, 'mixed waiting and paused duplicate names still get three different Remove names');
    assert.match(nameOf(removes[0]), /1 of 3/, 'the first row’s Remove is 1 of 3');
    assert.match(nameOf(removes[1]), /2 of 3/, 'the waiting row’s Remove is 2 of 3');
    assert.match(nameOf(removes[2]), /3 of 3/, 'the third row’s Remove is 3 of 3');
    assert.ok(removes.every((b) => !nameOf(b).includes('r1') && !nameOf(b).includes('r2') && !nameOf(b).includes('r3')), 'the Remove ordinal is not an entry id');
    removes.forEach((b) => b.onclick());
    assert.deepEqual(forgotten.slice(-3), ['r1', 'r2', 'r3'], 'each Remove still forgets its own entry');
  }

  // A screen reader collapses runs of whitespace, so Remove names are matched on the same
  // trimmed, run-collapsed key, and each still emits its raw label.
  box.update({ outboxHours: 24, outbox: [entry('n1', { name: 'Q1 notes.txt' }), entry('n2', { name: 'Q1  notes.txt', state: 'waiting' })] });
  {
    const removes = buttons(box.card, 'Remove');
    assert.equal(new Set(removes.map((b) => nameOf(b).replace(/\s+/g, ' ').trim())).size, 2, 'whitespace-only twins still get two different Remove names');
    assert.match(nameOf(removes[0]), /Q1 notes\.txt/, 'the first Remove keeps its single space');
    assert.match(nameOf(removes[1]), /Q1  notes\.txt/, 'the second Remove keeps its double space');
    assert.match(nameOf(removes[0]), /1 of 2/, 'the first whitespace twin Remove is 1 of 2');
    assert.match(nameOf(removes[1]), /2 of 2/, 'the second whitespace twin Remove is 2 of 2');
  }

  // A redraw keeps the focus on the same entry's Remove, not on that entry's Resume.
  box.update({ outboxHours: 24, outbox: [entry('f1'), entry('f2')] });
  removeAt(1).focus();
  box.update({ outboxHours: 24, outbox: [entry('f1', { at: 2 }), entry('f2', { at: 2 })] });
  assert.equal(focusedRemove(document), 'f2', 'a redraw keeps the focus on the same entry’s Remove');
  assert.ok(document.activeElement === removeAt(1), 'and on the same action: the new Remove, not the Resume');

  // Reordered: the focused entry moves to the first row; exact identity, not the index, decides.
  removeAt(1).focus();
  box.update({ outboxHours: 24, outbox: [entry('f2', { at: 3 }), entry('f1', { at: 2 })] });
  assert.equal(focusedRemove(document), 'f2', 'after a reorder the focus is on the same entry’s Remove');
  assert.ok(document.activeElement === removeAt(0), 'the same entry’s Remove, now first');

  // The focused entry disappears: no other entry takes the focus.
  removeAt(0).focus();
  box.update({ outboxHours: 24, outbox: [entry('f1')] });
  assert.ok(document.activeElement === document.body, 'a removed entry leaves the focus on the body');
  assert.equal(focusedRemove(document), null, 'a removed entry leaves no Remove focused');

  // A redraw must not pull the scroll back to a focused Remove out of view.
  const manyRemoves = Array.from({ length: 10 }, (_, i) => entry(`k${i}`));
  box.update({ outboxHours: 24, outbox: manyRemoves });
  const removeList = removeAt(0).closest('.history');
  removeList.clientHeight = 60; // three 20-tall rows in view
  removeAt(7).focus();
  assert.equal(removeList.scrollTop, 120, 'focusing a Remove below the fold scrolls to it (the header row is the list’s first child)');
  removeList.scrollTop = 0;
  box.update({ outboxHours: 24, outbox: manyRemoves.map((e, i) => (i === 7 ? entry('k7', { at: 9 }) : e)) });
  assert.equal(removeList.scrollTop, 0, 'an outbox redraw does not pull the scroll back to the focused Remove');
  assert.equal(focusedRemove(document), 'k7', 'and the focus is still on that entry’s Remove');
  document.activeElement.onclick();
  assert.deepEqual(forgotten.slice(-1), ['k7'], 'the focused Remove still forgets its own entry');

  // The ordinal suffix of every catalog, beside a whitespace-only collision: the raw label is
  // kept and the ordinal is that catalog's own, so the flattened names still differ.
  for (const locale of ['de', 'en', 'es', 'he', 'pt-BR', 'ru', 'tr', 'zh-CN', 'zh-TW']) {
    const catalog = require(path.join(ROOT, `shared/lang/${locale}.js`));
    const t = (key, vars) => String(Object.hasOwn(catalog, key) ? catalog[key] : key).replace(/\{(\w+)\}/g, (m, name) => (vars && Object.hasOwn(vars, name) ? String(vars[name]) : m));
    const flatten = (s) => s.replace(/\s+/g, ' ').trim();
    const { box: b } = mountOutbox(t);
    b.update({ outboxHours: 24, outbox: [entry('L1', { name: 'Q1 notes.txt' }), entry('L2', { name: 'Q1  notes.txt' })] });
    // The visible text is translated in a catalog, so find Resume by the id it acts on.
    const [one, two] = b.card.querySelectorAll('button').filter((btn) => btn.dataset && btn.dataset.resumeSend);
    const suffix = (index) => t(' ({index} of {count})', { index, count: 2 });
    assert.equal(one.getAttribute('aria-label'), `${t('Resume')}: Q1 notes.txt${suffix(1)}`, `${locale}: the first keeps its raw label and gets the catalog's 1 of 2`);
    assert.equal(two.getAttribute('aria-label'), `${t('Resume')}: Q1  notes.txt${suffix(2)}`, `${locale}: the second keeps its raw label and gets the catalog's 2 of 2`);
    assert.notEqual(flatten(one.getAttribute('aria-label')), flatten(two.getAttribute('aria-label')), `${locale}: the two flattened names differ`);
    // Remove uses the existing translated "Remove {name}" entry, over every row.
    const [rmOne, rmTwo] = b.card.querySelectorAll('button').filter((btn) => btn.dataset && btn.dataset.forgetSend);
    assert.equal(rmOne.getAttribute('aria-label'), t('Remove {name}', { name: `Q1 notes.txt${suffix(1)}` }), `${locale}: the first Remove keeps its raw label and gets the catalog's 1 of 2`);
    assert.equal(rmTwo.getAttribute('aria-label'), t('Remove {name}', { name: `Q1  notes.txt${suffix(2)}` }), `${locale}: the second Remove keeps its raw label and gets the catalog's 2 of 2`);
  }
}

// ---- time-only updates (shared/ui-outbox.js): a changed age is refreshed in place ----
{
  // mac/control.js ago() on a clock the test moves, so a rounding boundary can fall inside one minute.
  let now = Date.UTC(2026, 11, 15, 12, 0, 0);
  const ago = (ts) => {
    if (!ts) return 'never';
    const s = Math.round((now - ts) / 1000);
    if (s < 10) return 'just now';
    if (s < 60) return `${s} s ago`;
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return new Date(ts).toLocaleDateString('en');
  };
  const { document, box } = mountOutbox(I18n.t, ago);
  const entry = (id, extra = {}) => ({ id, state: 'paused', name: `${id}.txt`, files: 1, peerName: 'Desk', at: 1, ...extra });
  const hint = () => box.card.querySelectorAll('.hint')[0];

  // 59.4 s: "59 s ago". Half a second later is still the same clock minute, but it rounds to 1 min.
  const at = now - 59400;
  box.update({ outboxHours: 24, outbox: [entry('t1', { at })] });
  assert.equal(hint().textContent, 'Paused, 59 s ago', 'the age is shown to the second');
  const resume = buttons(box.card, 'Resume')[0];
  resume.focus();
  now += 500;
  box.update({ outboxHours: 24, outbox: [entry('t1', { at })] });
  assert.equal(hint().textContent, 'Paused, 1 min ago', 'an age crossing a boundary inside one clock minute is refreshed');
  assert.ok(buttons(box.card, 'Resume')[0] === resume, 'a time-only refresh keeps the row and its Resume');
  assert.ok(document.activeElement === resume, 'and keeps the focus on it');

  // Older than an hour: the rounded label stays the same for a whole minute.
  const old = now - 5400 * 1000; // 1 h 30 min: rounds to 2 h
  box.update({ outboxHours: 24, outbox: [entry('t2', { at: old })] });
  const h = hint();
  const before = h.textContent;
  let writes = 0;
  let text = h.textContent;
  Object.defineProperty(h, 'textContent', { get: () => text, set: (v) => { writes++; text = v; } });
  const remove = buttons(box.card, 'Remove')[0];
  now += 60000;
  box.update({ outboxHours: 24, outbox: [entry('t2', { at: old })] });
  assert.equal(hint().textContent, before, 'an unchanged age label stays the same across a minute');
  assert.equal(writes, 0, 'an unchanged age label writes nothing');
  assert.ok(buttons(box.card, 'Remove')[0] === remove, 'and the row is not rebuilt');
}

console.log('ui-files-transfer-focus: Pause, Resume and Remove keep their own transfer across a redraw');

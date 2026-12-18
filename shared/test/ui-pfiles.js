// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone Files (shared/ui-pfiles.js): Shift-click range selection, preserved flows,
// anchor invalidation, Delete confirmation and a folder row's native keyboard control
// via the production click handlers.
// Run: node shared/test/ui-pfiles.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(require.resolve('../ui-pfiles.js'), 'utf8');
const shareLists = fs.readFileSync(require.resolve('../ui-share-lists.js'), 'utf8');

function mountPfiles({ offline = false } = {}) {
  const received = new Map();
  const asked = [];
  const calls = [];
  const copied = [];
  const deviceListeners = [];
  const documentEvents = {};
  const document = {
    addEventListener(type, fn) { (documentEvents[type] = documentEvents[type] || []).push(fn); },
    createElementNS: (_, tag) => el(tag),
  };

  function makeClassList(node) {
    const set = new Set();
    const sync = (cls) => {
      set.clear();
      for (const c of String(cls || '').split(/\s+/).filter(Boolean)) set.add(c);
    };
    return {
      sync,
      add(...cls) { for (const c of cls) if (c) set.add(c); node._className = [...set].join(' '); },
      remove(...cls) { for (const c of cls) set.delete(c); node._className = [...set].join(' '); },
      toggle(c, force) {
        const on = force === undefined ? !set.has(c) : !!force;
        if (on) set.add(c); else set.delete(c);
        node._className = [...set].join(' ');
        return on;
      },
      contains(c) { return set.has(c); },
    };
  }

  const el = (tag, props = {}, children = []) => {
    const node = {
      tag: String(tag).toLowerCase(),
      children: [],
      parentNode: null,
      attrs: { ...(props.attrs || {}) },
      dataset: {},
      style: {},
      hidden: false,
      disabled: false,
      checked: false,
      selectionStart: 0,
      selectionEnd: 0,
      selectionDirection: 'none',
      textContent: '',
      _className: '',
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k]; },
      addEventListener(type, fn) {
        this._listeners = this._listeners || {};
        (this._listeners[type] = this._listeners[type] || []).push(fn);
      },
      // A node keeps focus only while it is in the document; removing the focused node
      // leaves the keyboard on <body>, as a browser does.
      focus() {
        for (let n = this; n; n = n.parentNode) if (n === document.body) { document.activeElement = this; return; }
      },
      select() {},
      setSelectionRange(start, end = start, direction = 'none') {
        const len = String(this.value).length;
        const s = Math.min(Math.max(0, start), len);
        const e = Math.min(Math.max(s, end), len);
        this.selectionStart = s;
        this.selectionEnd = e;
        this.selectionDirection = direction;
      },
      contains(target) {
        for (let cur = target; cur; cur = cur.parentNode) if (cur === this) return true;
        return false;
      },
      matches(selector) {
        return selector.split(',').map((s) => s.trim()).some((s) => {
          if (s.startsWith('.')) return this.classList.contains(s.slice(1));
          const attr = /^\[([^\]=]+)\]$/.exec(s);
          if (attr) return Object.prototype.hasOwnProperty.call(this.attrs, attr[1]);
          return this.tag === s.toLowerCase();
        });
      },
      closest(selector) {
        for (let cur = this; cur; cur = cur.parentNode) if (cur.matches(selector)) return cur;
        return null;
      },
      querySelector(selector) {
        const stack = [...this.children];
        while (stack.length) {
          const cur = stack.shift();
          if (!cur || typeof cur !== 'object') continue;
          if (cur.matches(selector)) return cur;
          if (cur.children) stack.unshift(...cur.children);
        }
        return null;
      },
      append(...nodes) {
        for (const n of nodes) {
          if (n == null || n === false) continue;
          if (typeof n === 'object') n.parentNode = this;
          this.children.push(n);
        }
      },
      prepend(...nodes) {
        const valid = nodes.filter((n) => n != null && n !== false);
        for (const n of valid) if (typeof n === 'object') n.parentNode = this;
        this.children.unshift(...valid);
      },
      replaceChildren(...nodes) {
        for (const c of this.children) {
          if (!c || typeof c !== 'object') continue;
          if (c.contains(document.activeElement)) document.activeElement = document.body;
          c.parentNode = null;
        }
        this.children = [];
        this.append(...nodes);
      },
    };
    node.classList = makeClassList(node);
    Object.defineProperty(node, 'className', {
      get() { return node._className; },
      set(v) { node._className = String(v || ''); node.classList.sync(node._className); },
    });
    // Like a text field: a value assignment leaves the caret at its end, and the
    // selection is only what setSelectionRange (or the person) put there.
    let value = '';
    Object.defineProperty(node, 'value', {
      configurable: true,
      get: () => value,
      set(v) {
        value = String(v);
        node.selectionStart = node.selectionEnd = value.length;
        node.selectionDirection = 'none';
      },
    });
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'attrs') continue;
      else node[k] = v;
    }
    node.append(...[].concat(children));
    return node;
  };

  // A browser's `.children` is an HTMLCollection: indexable and iterable, but without
  // Array#find. Re-wrap one element's children so every rebuild hands back that shape.
  function asBrowserCollection(node) {
    const wrap = (v) => {
      Object.defineProperty(v, 'find', { value: undefined, configurable: true });
      return v;
    };
    let kids = wrap(node.children);
    Object.defineProperty(node, 'children', {
      configurable: true,
      get: () => kids,
      set: (v) => { kids = wrap(v); },
    });
  }

  let tab;
  const state = {
    hub: { files: !offline, connected: !offline, perm: { files: { perm: 'ok' } }, name: 'Pixel' },
    files: {},
    net: {},
  };
  const UI = {
    el,
    state,
    api: {
      hub: (msg) => calls.push(JSON.parse(JSON.stringify(msg))),
      pathsOf: (files) => files.map((file) => file.path),
      copyText: (text) => copied.push(text),
    },
    tab(def) { tab = def; },
    hubTop: () => ({ el: el('div'), render() {} }),
    wifiGate() {
      const note = el('div', { class: 'wifi-note' });
      return { el: note, render: (_, on) => { note.hidden = !on; } };
    },
    icon: (name, cls) => el('svg', { class: cls || '' }),
    button(label, onClick, cls = '') {
      const b = el('button', { class: `btn ${cls}`.trim(), text: label });
      b.onclick = onClick;
      return b;
    },
    switch: (onChange, { label = '' } = {}) => {
      const s = el('input', { type: 'checkbox', attrs: label ? { 'aria-label': label } : {} });
      s.onchange = () => onChange && onChange(s.checked);
      return { el: s, set(v) { s.checked = !!v; } };
    },
    saveFolderButton() {
      const b = el('button', { class: 'btn small' });
      b.update = () => {};
      return b;
    },
    saveFolderRow() {
      const r = el('div', { class: 'row' });
      r.update = () => {};
      r.setHint = () => {};
      return r;
    },
    row(label, hint, controls = [], { onClick, literal = false } = {}) {
      const lab = el('span', { class: 'label', text: label || '' });
      const hintEl = el('span', { class: 'hint', text: hint || '' });
      const r = el('div', { class: 'row' }, [
        el('div', { class: 'text' }, [lab, hintEl]),
        el('div', { class: 'controls' }, [].concat(controls).map((c) => (c && c.el) || c)),
      ]);
      if (literal) r.dataset.literal = '';
      r.label = lab;
      r.hint = hintEl;
      r.setHint = (t) => { hintEl.textContent = t || ''; hintEl.hidden = !t; };
      if (onClick) {
        r.classList.add('clickable');
        r.onclick = (e) => { if (!e.target.closest('input,button,select')) onClick(); };
      }
      return r;
    },
    card(title, rows, { cls = '' } = {}) {
      const card = el('div', { class: `card ${cls}`.trim() }, rows);
      const wrap = el('div', { class: 'card-wrap' }, title ? [el('h2', { text: title }), card] : [card]);
      wrap.card = card;
      return wrap;
    },
    fill: (s) => String(s || '').replace('{me}', 'Mac'),
    receivedName: () => 'Downloads',
    phoneName: (s) => (s && s.hub && s.hub.name) || 'your phone',
    deviceKind: () => 'android',
    clock: () => '10:00',
    bytes: (n) => `${n} B`,
    hubOn: (type, fn) => received.set(type, fn),
    hubAsk: (msg) => asked.push(JSON.parse(JSON.stringify(msg))),
    hubReady: (s) => !!(s && s.hub && s.hub.files && s.hub.connected),
    onBle: (s) => s.net.transport === 'ble',
    onShown() {},
    onDeviceChange: (fn) => deviceListeners.push(fn),
  };

  const FeatureArt = {
    create() {
      const art = el('div', { class: 'feature-art', hidden: true });
      let seen = false;
      return { el: art, seen() { seen = true; }, set(on) { art.hidden = seen || !on; } };
    },
  };
  const context = vm.createContext({
    UI, FeatureArt, window: {}, I18n: { t: (key) => key }, document, navigator: { platform: 'MacIntel' },
    setTimeout, clearTimeout, console,
  });
  vm.runInContext(shareLists, context);
  vm.runInContext(source, context);
  const root = el('body');
  document.body = root;
  document.activeElement = root;
  const body = el('section');
  const page = el('div', {}, [body]);
  root.append(page);
  const render = tab.build(body, page);
  render(state);

  const browser = body.querySelector('.hub-fs-browser');
  const [selBar, , listCard, status, live] = browser.children;
  const list = listCard.card.children.find((n) => n.classList.contains('hub-fs-list'));
  const listHead = list.children.find((n) => n.classList.contains('hub-fs-head'));
  const main = body.querySelector('.gear-main');
  const wrap = browser.parentNode;
  const crumbs = wrap.children[0].children[1];
  const crumb = (label) => crumbs.children.find((n) => n.tag === 'button' && n.textContent === label);
  const [selText, , , saveBtn, renameBtn, moveBtn, deleteBtn, allBtn, clearBtn] = selBar.children;

  // Simulate browser click dispatch (including native checkbox toggle + bubbling to row.onclick).
  function clickNode(target, mods = {}) {
    let defaultPrevented = false;
    const isCheckbox = target.tag === 'input' && target.type === 'checkbox';
    const prevChecked = isCheckbox ? target.checked : false;
    if (isCheckbox) target.checked = !prevChecked;

    const e = {
      target,
      shiftKey: !!mods.shiftKey,
      ctrlKey: !!mods.ctrlKey,
      metaKey: !!mods.metaKey,
      preventDefault() { defaultPrevented = true; },
      stopPropagation() { this._stopped = true; },
    };
    const path = [];
    for (let cur = target; cur; cur = cur.parentNode) path.push(cur);
    for (const cur of path) {
      if (typeof cur.onclick === 'function') cur.onclick(e);
      if (e._stopped) break;
    }
    if (isCheckbox) {
      if (defaultPrevented) {
        target.checked = prevChecked;
      } else if (typeof target.onchange === 'function') {
        target.onchange({ target });
      }
    }
    return { defaultPrevented };
  }

  const rows = () => list.children.filter((n) => n.classList.contains('hub-fs-row'));
  const rowByName = (name) => rows().find((r) => r.label && r.label.textContent === name);
  const checkOf = (r) => r.querySelector('input');
  const chosenNames = () => rows().filter((r) => r.classList.contains('chosen')).map((r) => r.label.textContent);
  const checkedNames = () => rows().filter((r) => checkOf(r).checked).map((r) => r.label.textContent);
  const deliverList = (path, items, extra = {}) => received.get('fs.list')({ path, items, ...extra });
  const done = (m) => received.get('fs.done')(m);
  const drop = (files) => {
    const event = { preventDefault() {}, dataTransfer: { types: ['Files'], files } };
    for (const fn of wrap._listeners.drop) fn(event);
  };
  const inputByLabel = (label) => rows()
    .flatMap((row) => row.querySelector('.text')?.children || [])
    .find((node) => node.tag === 'input' && node.getAttribute('aria-label') === label);
  const buttonInList = (text) => rows()
    .flatMap((row) => row.querySelector('.controls')?.children || [])
    .find((node) => node.tag === 'button' && node.textContent === text);
  const key = (input, k) => input._listeners.keydown.forEach((fn) => fn({ key: k }));
  // What typing leaves behind: the text and an exact (possibly non-collapsed) selection.
  const type = (input, text, start = text.length, end = start, direction = 'none') => {
    input.value = text;
    input.setSelectionRange(start, end, direction);
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const changeDevice = () => {
    // Check the reset itself before showing the page can request another listing.
    page.hidden = true;
    for (const fn of deviceListeners) fn();
  };
  // Run a keydown from a row's control, bubbling through its ancestors' own listeners.
  const pressRowKey = (target, key, mods = {}) => {
    let defaultPrevented = false;
    const e = {
      target, key,
      altKey: !!mods.altKey, ctrlKey: !!mods.ctrlKey, metaKey: !!mods.metaKey, shiftKey: !!mods.shiftKey,
      preventDefault() { defaultPrevented = true; },
    };
    for (let cur = target; cur; cur = cur.parentNode) {
      for (const fn of (cur._listeners && cur._listeners.keydown) || []) fn(e);
    }
    return { defaultPrevented };
  };
  // Run a keydown through the page's actual document listener.
  const pressKey = (target, key, mods = {}) => {
    let defaultPrevented = false;
    const e = {
      target, key,
      ctrlKey: !!mods.ctrlKey, metaKey: !!mods.metaKey, shiftKey: !!mods.shiftKey,
      preventDefault() { defaultPrevented = true; },
    };
    for (const fn of documentEvents.keydown || []) fn(e);
    return { defaultPrevented };
  };

  return {
    asked, calls, list, selBar, selText, saveBtn, renameBtn, moveBtn, deleteBtn, allBtn, clearBtn, status, live,
    state, render: () => render(state), body, page, document, browser, el, tab, main, listHead, copied,
    rows, rowByName, checkOf, chosenNames, checkedNames, clickNode, deliverList, done, drop, changeDevice, pressKey, pressRowKey,
    inputByLabel, buttonInList, key, type, tick, asBrowserCollection, crumb,
  };
}

test('Move to acts on one chosen item and accepts the storage top as a destination', () => {
  const f = mountPfiles();
  f.deliverList('', [{ name: 'Inbox', dir: true }]);
  f.clickNode(f.rowByName('Inbox').label);
  f.deliverList('Inbox', [{ name: 'a.txt', dir: false }, { name: 'b.txt', dir: false }]);
  assert.equal(f.moveBtn.hidden, true);

  f.clickNode(f.rowByName('a.txt').label);
  assert.equal(f.moveBtn.textContent, 'Move to…');
  assert.equal(f.moveBtn.hidden, false);
  f.clickNode(f.checkOf(f.rowByName('b.txt')));
  assert.equal(f.moveBtn.hidden, true);
  f.clickNode(f.checkOf(f.rowByName('b.txt')));

  const startMove = () => {
    f.clickNode(f.moveBtn);
    const input = f.list.children.flatMap((row) => row.querySelector('.text')?.children || [])
      .find((node) => node.getAttribute('aria-label') === 'Move to');
    assert.ok(input);
    return input;
  };
  const key = (input, key) => input._listeners.keydown.forEach((fn) => fn({ key }));
  const beforeMove = f.asked.length;
  const input = startMove();
  for (const invalid of ['..', 'Docs\\Sub', '\tDocs', '   ']) {
    input.value = invalid;
    key(input, 'Enter');
    assert.equal(f.asked.length, beforeMove);
  }
  key(input, 'Escape');
  assert.equal(f.asked.length, beforeMove);
  assert.deepEqual(f.chosenNames(), ['a.txt']);

  const destination = startMove();
  destination.value = 'Docs';
  key(destination, 'Enter');
  assert.deepEqual(f.asked.at(-1), { t: 'fs.do', ref: 'fs1', a: 'move', path: 'Inbox/a.txt', to: 'Docs' });
  assert.deepEqual(f.chosenNames(), []);

  f.clickNode(f.rowByName('b.txt').label);
  key(startMove(), 'Enter');
  assert.deepEqual(f.asked.at(-1), { t: 'fs.do', ref: 'fs2', a: 'move', path: 'Inbox/b.txt', to: '' });
});

test('Shift-click selects inclusive sorted ranges across files/directories and preserves navigation, toggles, Save and two-step Delete', () => {
  const f = mountPfiles();
  // Deliver unsorted entries so visible sorted order differs from input order:
  // Sorted: Alpha (dir), Zebra (dir), file1.txt, file2.txt, file10.txt
  f.deliverList('', [
    { name: 'file10.txt', dir: false, size: 10 },
    { name: 'file2.txt', dir: false, size: 2 },
    { name: 'Zebra', dir: true, n: 1 },
    { name: 'file1.txt', dir: false, size: 1 },
    { name: 'Alpha', dir: true, n: 2 },
  ]);
  assert.deepEqual(f.rows().map((r) => r.label.textContent), ['Alpha', 'Zebra', 'file1.txt', 'file2.txt', 'file10.txt']);

  // 1. Plain file row click sets anchor; forward Shift-click spans visible sorted rows inclusively.
  f.clickNode(f.rowByName('file1.txt').label);
  assert.deepEqual(f.chosenNames(), ['file1.txt']);
  f.clickNode(f.rowByName('file10.txt').label, { shiftKey: true });
  assert.deepEqual(f.chosenNames(), ['file1.txt', 'file2.txt', 'file10.txt']);
  assert.deepEqual(f.checkedNames(), ['file1.txt', 'file2.txt', 'file10.txt']);
  assert.equal(f.selBar.hidden, false);
  assert.equal(f.selText.textContent, '3 chosen');
  assert.equal(f.renameBtn.hidden, true);

  // 2. Reverse Shift-click onto a directory row selects upward across directories without navigating.
  const askCountBeforeDirShift = f.asked.length;
  f.clickNode(f.rowByName('Alpha').label, { shiftKey: true });
  assert.equal(f.asked.length, askCountBeforeDirShift, 'Shift-clicking a directory row must not open it');
  assert.deepEqual(f.chosenNames(), ['Alpha', 'Zebra', 'file1.txt', 'file2.txt', 'file10.txt']);

  // 3. Independent Ctrl/Cmd toggling removes and adds single items without clearing others.
  f.clickNode(f.rowByName('file2.txt').label, { ctrlKey: true });
  assert.deepEqual(f.chosenNames(), ['Alpha', 'Zebra', 'file1.txt', 'file10.txt']);
  f.clickNode(f.rowByName('file2.txt').label, { metaKey: true });
  assert.deepEqual(f.chosenNames(), ['Alpha', 'Zebra', 'file1.txt', 'file2.txt', 'file10.txt']);

  // An armed Delete for this selection cannot apply to an expanded range.
  f.clickNode(f.checkOf(f.rowByName('Alpha')));
  const asksBeforeDelete = f.asked.length;
  f.clickNode(f.deleteBtn);
  assert.equal(f.asked.length, asksBeforeDelete);
  assert.equal(f.deleteBtn.textContent, 'Delete 4 items?');

  f.clickNode(f.rowByName('Alpha').label, { shiftKey: true });
  assert.equal(f.deleteBtn.textContent, 'Delete', 'Shift-click disarms pending Delete');
  assert.equal(f.deleteBtn.classList.contains('danger'), false);
  f.clickNode(f.deleteBtn);
  assert.equal(f.asked.length, asksBeforeDelete, 'expanded selection requires a fresh confirmation');
  assert.equal(f.deleteBtn.textContent, 'Delete 5 items?');
  f.clickNode(f.deleteBtn);
  assert.equal(f.asked.at(-1).t, 'fs.do');
  assert.equal(f.asked.at(-1).a, 'delete');
  assert.deepEqual(f.asked.at(-1).paths.sort(), ['Alpha', 'Zebra', 'file1.txt', 'file10.txt', 'file2.txt']);
  assert.deepEqual(f.chosenNames(), []);

  // Native checkbox activation also supports Shift clicks.
  f.clickNode(f.checkOf(f.rowByName('Zebra')));
  assert.deepEqual(f.chosenNames(), ['Zebra']);
  const endpoint = f.checkOf(f.rowByName('file2.txt'));
  endpoint.focus();
  f.clickNode(endpoint, { shiftKey: true });
  assert.deepEqual(f.chosenNames(), ['Zebra', 'file1.txt', 'file2.txt']);
  // The Shift-click's own toggle is not prevented: a prevented checkbox click is reverted
  // by the browser after the handler, which would leave the range's endpoint unchecked.
  assert.deepEqual(f.checkedNames(), ['Zebra', 'file1.txt', 'file2.txt']);
  assert.equal(f.document.activeElement, endpoint, 'the Shift-clicked checkbox keeps focus');
  assert.equal(f.checkOf(f.rowByName('file2.txt')), endpoint, 'the row was not rebuilt');
  // Shift-clicking an already-checked checkbox keeps it selected.
  f.clickNode(f.checkOf(f.rowByName('file2.txt')), { shiftKey: true });
  assert.deepEqual(f.chosenNames(), ['Zebra', 'file1.txt', 'file2.txt']);
  assert.deepEqual(f.checkedNames(), ['Zebra', 'file1.txt', 'file2.txt']);

  // Save emits fs.save for the range and retires its selection and Delete confirmation.
  f.clickNode(f.deleteBtn);
  f.clickNode(f.saveBtn);
  assert.equal(f.asked.at(-1).t, 'fs.save');
  assert.deepEqual(f.asked.at(-1).paths, ['Zebra', 'file1.txt', 'file2.txt']);
  assert.deepEqual(f.chosenNames(), []);

  f.clickNode(f.checkOf(f.rowByName('file10.txt')), { shiftKey: true });
  assert.deepEqual(f.chosenNames(), ['file10.txt'], 'Save clears the range anchor');
  assert.equal(f.deleteBtn.textContent, 'Delete');

  // Plain click on a directory row preserves normal folder navigation.
  f.clickNode(f.rowByName('Alpha').label);
  assert.deepEqual(f.asked.at(-1), { t: 'fs.list', path: 'Alpha', hidden: false });
});

test('a folder row opens from a native keyboard control while its checkbox and pointer click keep working', () => {
  const f = mountPfiles();
  f.deliverList('', [
    { name: 'Docs', dir: true, n: 2 },
    { name: 'a.txt', dir: false, size: 1 },
  ]);
  const before = f.asked.length;
  const dirRow = f.rowByName('Docs');
  const openBtn = dirRow.querySelector('button');
  assert.ok(openBtn, 'a folder row has a native control');
  assert.equal(openBtn.tag, 'button');
  assert.equal(openBtn.getAttribute('aria-label'), 'Open Docs');
  assert.equal(dirRow.getAttribute('tabindex'), undefined, 'the row itself stays a row');
  assert.equal(f.rowByName('a.txt').querySelector('button').textContent, 'Save');

  // The checkbox still selects, and selecting does not navigate.
  f.clickNode(f.checkOf(f.rowByName('Docs')));
  assert.equal(f.asked.length, before);
  assert.deepEqual(f.chosenNames(), ['Docs']);

  // Activating the native control opens the folder exactly once. A real browser
  // gives Enter and Space on a <button>; the fixture runs that same click.
  f.clickNode(f.rowByName('Docs').querySelector('button'));
  assert.equal(f.asked.length, before + 1);
  assert.deepEqual(f.asked.at(-1), { t: 'fs.list', path: 'Docs', hidden: false });

  // A plain pointer click elsewhere on the row still opens it, exactly once.
  f.deliverList('Docs', [{ name: 'Sub', dir: true, n: 1 }, { name: 'b.txt', dir: false, size: 2 }]);
  const asks = f.asked.length;
  f.clickNode(f.rowByName('Sub').label);
  assert.equal(f.asked.length, asks + 1);
  assert.deepEqual(f.asked.at(-1), { t: 'fs.list', path: 'Docs/Sub', hidden: false });
});

test('the visible status keeps its exact text while a separate polite region announces no names, folders or raw errors', () => {
  const f = mountPfiles();
  // Only the separate region is live: the visible line may show a name without it being read.
  assert.equal(f.status.getAttribute('aria-live'), undefined);
  assert.equal(f.status.getAttribute('role'), undefined);
  assert.equal(f.live.getAttribute('role'), 'status');
  assert.equal(f.live.getAttribute('aria-live'), 'polite');

  // A listing error stays verbatim on screen; the region says only that it failed.
  f.deliverList('', [], { error: 'Permission denied: /Users/me/secret.txt' });
  assert.equal(f.status.textContent, 'Permission denied: /Users/me/secret.txt');
  assert.equal(f.live.textContent, 'That didn’t work');
  assert.equal(f.live.textContent.includes('secret.txt'), false);

  // A successful listing's free space has no names, so the region may repeat it; the listing's
  // file names never reach it.
  f.deliverList('', [{ name: 'secret.txt', dir: false, size: 3 }], { total: 64e9, free: 12e9 });
  assert.equal(f.status.textContent, '12.0 GB free of 64.0 GB');
  assert.equal(f.live.textContent, '12.0 GB free of 64.0 GB');
  assert.equal(f.live.textContent.includes('secret.txt'), false);

  // One Save shows the file's name on screen; the region says only that saving started.
  f.clickNode(f.rowByName('secret.txt').label);
  f.clickNode(f.saveBtn);
  assert.equal(f.status.textContent, 'Saving secret.txt to Mac’s Downloads…');
  assert.equal(f.live.textContent, 'Saving');
  assert.equal(f.live.textContent.includes('secret.txt'), false);

  // Send shows the open folder on screen; the region repeats neither it nor the path sent.
  f.deliverList('', [{ name: 'Docs', dir: true, n: 1 }]);
  f.clickNode(f.rowByName('Docs').label);
  f.drop([{ path: '/Users/me/secret.txt' }]);
  assert.equal(f.status.textContent, 'Sending a file to Docs…');
  assert.equal(f.live.textContent, 'Sending…');
  assert.equal(f.live.textContent.includes('Docs'), false);
  assert.equal(f.live.textContent.includes('/Users/me'), false);

  // A failed action's raw error stays on screen only too.
  f.done({ ok: false, error: 'ENOENT: /Users/me/secret.txt' });
  assert.equal(f.status.textContent, 'ENOENT: /Users/me/secret.txt');
  assert.equal(f.live.textContent, 'That didn’t work');
  assert.equal(f.live.textContent.includes('/Users/me'), false);
});

test('navigation, refresh and device changes retire stale selection and pending deletes', () => {
  const f = mountPfiles();
  f.deliverList('', [
    { name: 'Sub', dir: true, n: 2 },
    { name: 'a.txt', dir: false, size: 1 },
    { name: 'b.txt', dir: false, size: 2 },
    { name: 'c.txt', dir: false, size: 3 },
  ]);

  // Selection reset via Done invalidates anchor.
  f.clickNode(f.rowByName('a.txt').label);
  f.clickNode(f.clearBtn);
  f.clickNode(f.rowByName('c.txt').label, { shiftKey: true });
  assert.deepEqual(f.chosenNames(), ['c.txt'], 'Done clears anchor so Shift-click does not select a..c');

  // Refresh removes the anchor. A returned file with the same name is not the old anchor.
  f.clickNode(f.rowByName('a.txt').label);
  f.clickNode(f.deleteBtn);
  f.deliverList('', [
    { name: 'Sub', dir: true, n: 2 },
    { name: 'b.txt', dir: false, size: 2 },
    { name: 'c.txt', dir: false, size: 3 },
  ]);
  assert.deepEqual(f.chosenNames(), ['c.txt']);
  assert.equal(f.deleteBtn.textContent, 'Delete', 'refresh disarms Delete when it prunes selection');
  f.deliverList('', [
    { name: 'Sub', dir: true, n: 2 },
    { name: 'a.txt', dir: false, size: 1 },
    { name: 'b.txt', dir: false, size: 2 },
    { name: 'c.txt', dir: false, size: 3 },
  ]);
  f.clickNode(f.rowByName('b.txt').label, { shiftKey: true });
  assert.deepEqual(f.chosenNames(), ['b.txt', 'c.txt']);

  f.clickNode(f.rowByName('Sub').label);
  assert.deepEqual(f.asked.at(-1), { t: 'fs.list', path: 'Sub', hidden: false });
  assert.equal(f.rows().length, 0, 'the pending folder cannot show selectable rows from the previous folder');
  assert.equal(f.list.children.find((n) => n.classList.contains('hub-empty')).textContent, 'Loading…');
  assert.equal(f.selBar.hidden, true);

  // Destination folder happens to contain same-named file 'b.txt': old anchor must NOT apply.
  f.deliverList('Sub', [
    { name: 'b.txt', dir: false, size: 2 },
    { name: 'd.txt', dir: false, size: 4 },
    { name: 'e.txt', dir: false, size: 5 },
  ]);
  f.clickNode(f.rowByName('e.txt').label, { shiftKey: true });
  assert.deepEqual(f.chosenNames(), ['e.txt'], 'navigation invalidated anchor even with same-named entry');

  // Device change invalidates anchor even when the new device has identical filenames.
  f.clickNode(f.rowByName('b.txt').label); // anchor: b.txt
  f.clickNode(f.deleteBtn);
  f.changeDevice();
  assert.equal(f.rows().length, 0);
  assert.equal(f.selBar.hidden, true);
  assert.equal(f.deleteBtn.textContent, 'Delete');
  // Shown again, the new owner asks for its own root; only that answer is its listing.
  f.page.hidden = false;
  f.render();
  f.deliverList('', [
    { name: 'b.txt', dir: false, size: 2 },
    { name: 'd.txt', dir: false, size: 4 },
    { name: 'e.txt', dir: false, size: 5 },
  ]);
  f.clickNode(f.rowByName('e.txt').label, { shiftKey: true });
  assert.deepEqual(f.chosenNames(), ['e.txt'], 'device change invalidated anchor before Shift-click');
});

test('a selection change keeps each row and its checkbox, so focus stays where the person is', () => {
  const f = mountPfiles();
  f.deliverList('', [{ name: 'a.txt', dir: false }, { name: 'b.txt', dir: false }]);
  const a = f.checkOf(f.rowByName('a.txt'));
  const b = f.checkOf(f.rowByName('b.txt'));
  a.focus();
  f.clickNode(a);
  assert.deepEqual(f.chosenNames(), ['a.txt']);
  assert.ok(f.rowByName('a.txt').contains(a), 'the chosen row stays in the list, with its checkbox in it');
  assert.equal(f.checkOf(f.rowByName('a.txt')), a, 'the same checkbox node is still there');
  assert.equal(f.document.activeElement, a, 'focus never leaves the checkbox');

  b.focus();
  f.clickNode(b);
  assert.deepEqual(f.chosenNames(), ['a.txt', 'b.txt']);
  assert.equal(f.document.activeElement, b, 'a second selection keeps its own focus');
  assert.equal(f.checkOf(f.rowByName('a.txt')), a, 'the first selection was not rebuilt either');
  assert.equal(f.checkOf(f.rowByName('b.txt')), b);

  a.focus();
  f.clickNode(a); // deselect
  assert.deepEqual(f.chosenNames(), ['b.txt']);
  assert.equal(a.checked, false);
  assert.equal(f.checkOf(f.rowByName('a.txt')), a, 'deselecting updates the same node');
  assert.equal(f.document.activeElement, a);
});

test('Cmd/Ctrl+A from a focused row checkbox chooses all, while typing and unrelated inputs keep their own select-all', () => {
  const f = mountPfiles();
  f.deliverList('', [
    { name: 'Sub', dir: true, n: 1 },
    { name: 'a.txt', dir: false },
    { name: 'b.txt', dir: false },
  ]);
  const a = f.checkOf(f.rowByName('a.txt'));
  a.focus();
  f.clickNode(a);
  assert.deepEqual(f.chosenNames(), ['a.txt']);
  assert.equal(f.document.activeElement, a);

  // The checkbox that a selection leaves focused must not block the page's select-all.
  const all = f.pressKey(a, 'a', { metaKey: true });
  assert.equal(all.defaultPrevented, true, 'the page handles Cmd+A from its own row checkbox');
  assert.deepEqual(f.chosenNames(), ['Sub', 'a.txt', 'b.txt']);
  assert.equal(f.document.activeElement, a, 'choosing all updates in place and keeps focus');
  assert.equal(f.checkOf(f.rowByName('a.txt')), a, 'the focused checkbox is the same node');
  assert.equal(f.pressKey(a, 'a', { ctrlKey: true }).defaultPrevented, true, 'Ctrl+A works too');

  // Ctrl+A in a text field stays the field's own select-all.
  const newName = f.browser.children[1].querySelector('input');
  const typing = f.pressKey(newName, 'a', { ctrlKey: true });
  assert.equal(typing.defaultPrevented, false);
  assert.deepEqual(f.chosenNames(), ['Sub', 'a.txt', 'b.txt']);

  // Editable content is left alone as well.
  const editable = f.el('div', { attrs: { contenteditable: '' } });
  assert.equal(f.pressKey(editable, 'a', { ctrlKey: true }).defaultPrevented, false);

  // An unrelated checkbox (not this page's row checkbox) is guarded too.
  const other = f.el('input', { type: 'checkbox' });
  const unrelated = f.pressKey(other, 'a', { ctrlKey: true });
  assert.equal(unrelated.defaultPrevented, false);
  assert.deepEqual(f.chosenNames(), ['Sub', 'a.txt', 'b.txt']);
});

test('Phone Files settings stay reachable offline and over Bluetooth, and an import returns to files', () => {
  const f = mountPfiles({ offline: true });
  const main = f.body.querySelector('.gear-main');
  const settings = f.body.querySelector('.gear-settings');
  const gear = main.querySelector('.gear-btn');
  const back = settings.querySelector('.feed-back').querySelector('button');

  assert.equal(gear.getAttribute('aria-label'), 'Settings');
  assert.equal(main.hidden, false);
  assert.equal(settings.hidden, true);
  assert.equal(main.querySelector('.feature-art'), null, 'the page opens on its controls, not an introduction card');
  assert.equal(f.browser.hidden, true);
  assert.ok(gear.parentNode.children.filter((control) => control !== gear).every((control) => control.hidden));

  f.clickNode(gear);
  assert.equal(main.hidden, true);
  assert.equal(settings.hidden, false);
  assert.equal(f.document.activeElement, back);
  assert.equal(settings.children[1].querySelector('h2').textContent, 'Saving');
  f.clickNode(back);
  assert.equal(f.document.activeElement, gear);

  f.state.hub.connected = true;
  f.state.hub.share = { phone: { name: 'Camera', offered: true, wifi: true }, mine: {} };
  f.state.net.transport = 'ble';
  f.render();
  assert.equal(main.querySelector('.wifi-note').hidden, false);
  f.clickNode(gear);
  assert.equal(settings.children[2].querySelector('h2').textContent, 'Shared folders');
  assert.equal(settings.children[2].hidden, false);
  f.clickNode(settings.children[2].querySelector('button'));
  assert.deepEqual(f.calls, [{ do: 'share', a: 'open' }]);
  assert.deepEqual(f.asked, []);

  f.state.hub.files = true;
  f.state.net.transport = 'wifi';
  f.state.files.importTo = { name: 'Imports', why: 'import' };
  f.render();
  assert.equal(settings.hidden, true);
  assert.equal(main.hidden, false);
  assert.equal(f.document.activeElement, gear);
  assert.equal(main.querySelector('.import-card').querySelector('.label').textContent, 'Importing into Imports');
  assert.equal(f.browser.hidden, false);
  assert.deepEqual(f.asked, [{ t: 'fs.list', path: '', hidden: false }]);
});

test('the page switch is a labelled row in the page, not a bare control in the header', () => {
  const f = mountPfiles();
  assert.equal(f.tab.master, undefined, 'the header has no master switch to read with no label');
  const master = f.main.children[0];
  assert.ok(master.classList.contains('row'), 'the switch is the page’s first row');
  assert.equal(master.label.textContent, 'Phone files');
  // The hint names the phone; it is never the raw template, and never UI.peer's boolean phone.
  assert.equal(master.hint.textContent, 'Browse and copy files on Pixel');
  assert.ok(!master.hint.textContent.includes('{phone}'), 'the hint has no raw placeholder');
  assert.ok(!/\btrue\b/.test(master.hint.textContent), 'the hint does not read the boolean UI.peer.phone');
  const sw = master.querySelector('input');
  assert.ok(sw, 'the row holds the switch');
  assert.equal(sw.getAttribute('aria-label'), 'Phone files', 'the switch is named by its visible label');
  sw.checked = true;
  sw.onchange();
  assert.deepEqual(f.calls.at(-1), { do: 'set', what: 'files', on: true });
  // Another phone connected: the row and the table name the new one.
  f.state.hub.name = 'Galaxy';
  f.render();
  assert.equal(master.hint.textContent, 'Browse and copy files on Galaxy');
  assert.equal(f.list.getAttribute('aria-label'), 'Files on Galaxy');
});

test('the file list is a table: a header row, row roles, and arrows, Return, Backspace and Cmd+C from the keyboard', () => {
  const f = mountPfiles();
  f.deliverList('', [
    { name: 'Docs', dir: true, n: 2 },
    { name: 'a.txt', dir: false, size: 1 },
    { name: 'b.txt', dir: false, size: 2 },
  ]);
  // The table, its header and its rows.
  assert.equal(f.list.getAttribute('role'), 'table');
  assert.equal(f.list.getAttribute('aria-label'), 'Files on Pixel');
  assert.deepEqual(f.listHead.children.map((c) => c.getAttribute('role')), ['columnheader', 'columnheader']);
  assert.deepEqual(f.listHead.children.map((c) => c.textContent), ['Name', 'Actions']);
  const rows = f.rows();
  assert.deepEqual(rows.map((r) => r.getAttribute('role')), ['row', 'row', 'row']);
  assert.deepEqual(rows.map((r) => r.querySelector('.text').getAttribute('role')), ['cell', 'cell', 'cell']);
  assert.deepEqual(rows.map((r) => r.querySelector('.controls').getAttribute('role')), ['cell', 'cell', 'cell']);
  // One tab stop for the table, on the first row; the row's controls are not stops of their own.
  assert.deepEqual(rows.map((r) => r.tabIndex), [0, -1, -1]);
  assert.deepEqual(rows.map((r) => f.checkOf(r).tabIndex), [-1, -1, -1]);

  // ↓/↑ move the keyboard and the tab stop from row to row.
  f.rowByName('a.txt').focus();
  const down = f.pressRowKey(f.rowByName('a.txt'), 'ArrowDown');
  assert.equal(down.defaultPrevented, true);
  assert.equal(f.document.activeElement, f.rowByName('b.txt'));
  assert.deepEqual(f.rows().map((r) => r.tabIndex), [-1, -1, 0]);
  f.pressRowKey(f.rowByName('b.txt'), 'ArrowUp');
  assert.equal(f.document.activeElement, f.rowByName('a.txt'));
  assert.deepEqual(f.rows().map((r) => r.tabIndex), [-1, 0, -1]);
  f.pressRowKey(f.rowByName('a.txt'), 'Home');
  assert.equal(f.document.activeElement, f.rowByName('Docs'));
  f.pressRowKey(f.rowByName('Docs'), 'End');
  assert.equal(f.document.activeElement, f.rowByName('b.txt'));

  // Space is the row's selection toggle.
  f.pressRowKey(f.rowByName('a.txt'), ' ');
  assert.deepEqual(f.chosenNames(), ['a.txt']);
  f.pressRowKey(f.rowByName('a.txt'), ' ');
  assert.deepEqual(f.chosenNames(), []);

  // Return on a folder opens it.
  f.rowByName('Docs').focus();
  f.pressRowKey(f.rowByName('Docs'), 'Enter');
  assert.deepEqual(f.asked.at(-1), { t: 'fs.list', path: 'Docs', hidden: false });

  // ⌘C copies the chosen names, one per line.
  f.deliverList('Docs', [{ name: 'x.txt', dir: false }, { name: 'y.txt', dir: false }]);
  f.clickNode(f.rowByName('x.txt').label);
  f.clickNode(f.rowByName('y.txt').label);
  f.pressRowKey(f.rowByName('y.txt'), 'c', { metaKey: true });
  assert.deepEqual(f.copied, ['x.txt\ny.txt']);
  f.pressRowKey(f.rowByName('x.txt'), 'c', { ctrlKey: true });
  assert.deepEqual(f.copied.at(-1), 'x.txt\ny.txt');

  // Backspace with nothing chosen sends nothing; with a choice it arms Delete, then applies it.
  const before = f.asked.length;
  f.clickNode(f.clearBtn);
  f.pressRowKey(f.rowByName('x.txt'), 'Backspace');
  assert.equal(f.asked.length, before, 'an empty selection is not deleted');
  f.clickNode(f.rowByName('x.txt').label);
  f.pressRowKey(f.rowByName('x.txt'), 'Backspace');
  assert.equal(f.deleteBtn.textContent, 'Delete x.txt?', 'the first Backspace asks');
  f.pressRowKey(f.rowByName('x.txt'), 'Backspace');
  assert.deepEqual(f.asked.at(-1), { t: 'fs.do', ref: 'fs1', a: 'delete', path: 'Docs', paths: ['Docs/x.txt'] });
});

test('arming Delete repaints and leaves the keyboard on the row, so a second Backspace finishes it', () => {
  const f = mountPfiles();
  f.deliverList('', [{ name: 'a.txt', dir: false }, { name: 'b.txt', dir: false }]);
  f.clickNode(f.rowByName('a.txt').label);
  f.rowByName('a.txt').focus();
  f.pressRowKey(f.rowByName('a.txt'), 'Backspace');
  assert.equal(f.deleteBtn.textContent, 'Delete a.txt?', 'the first Backspace arms Delete');
  assert.equal(f.document.activeElement, f.rowByName('a.txt'), 'the repaint puts the keyboard back on the same row');
  const before = f.asked.length;
  f.pressRowKey(f.rowByName('a.txt'), 'Backspace');
  assert.equal(f.asked.length, before + 1, 'the second Backspace reaches the row and deletes');
  assert.deepEqual(f.asked.at(-1), { t: 'fs.do', ref: 'fs1', a: 'delete', path: '', paths: ['a.txt'] });

  // A refresh rebuilds the rows the same way: the keyboard stays on the row it was on.
  f.rowByName('b.txt').focus();
  f.deliverList('', [{ name: 'b.txt', dir: false }]);
  assert.equal(f.document.activeElement, f.rowByName('b.txt'), 'a new listing keeps the keyboard on the row');
});

test('a key in the Rename field or on its buttons stays the editor’s and never the row’s', async () => {
  const f = mountPfiles();
  f.deliverList('', [{ name: 'a.txt', dir: false }, { name: 'b.txt', dir: false }]);
  f.clickNode(f.rowByName('a.txt').label); // one chosen
  f.clickNode(f.renameBtn);
  await f.tick();
  const field = f.inputByLabel('New name');
  assert.ok(field, 'the Rename field is open');
  const asked = f.asked.length;
  const copied = f.copied.length;
  const focused = f.document.activeElement;
  // Backspace edits the name; it does not arm Delete on the file being renamed.
  f.pressRowKey(field, 'Backspace');
  assert.equal(f.deleteBtn.textContent, 'Delete', 'Backspace in the field does not arm Delete');
  // Arrows, Home and End move the caret; they do not move between rows.
  for (const k of ['ArrowDown', 'ArrowUp', 'Home', 'End']) f.pressRowKey(field, k);
  assert.equal(f.document.activeElement, focused, 'the keyboard stays in the field');
  // Command-C copies the selected text; the row does not copy the file name.
  f.pressRowKey(field, 'c', { metaKey: true });
  assert.equal(f.copied.length, copied, 'Command-C in the field copies no file name');
  // Enter on the editor's own buttons is theirs; the row's open or save never runs.
  for (const text of ['Cancel', 'Rename']) {
    f.pressRowKey(f.buttonInList(text), 'Enter');
    assert.equal(f.asked.length, asked, `Enter on ${text} sends nothing through the row handler`);
  }
});

test('Escape or Cancel closes an inline Rename or Move, sends nothing, keeps the choice and returns focus to its button', async () => {
  for (const [open, label] of [['rename', 'New name'], ['move', 'Move to']]) {
    for (const how of ['Escape', 'Cancel']) {
      const f = mountPfiles();
      f.deliverList('', [{ name: 'a.txt', dir: false }]);
      f.clickNode(f.rowByName('a.txt').label);
      const opener = open === 'rename' ? f.renameBtn : f.moveBtn;
      f.clickNode(opener);
      await f.tick();
      const before = f.asked.length;
      if (how === 'Escape') f.key(f.inputByLabel(label), 'Escape');
      else f.clickNode(f.buttonInList('Cancel'));
      assert.equal(f.asked.length, before, `${how} sends no fs.do`);
      assert.equal(f.inputByLabel(label), undefined, `${how} closes the field`);
      assert.deepEqual(f.chosenNames(), ['a.txt'], `${how} keeps the item chosen`);
      assert.equal(f.document.activeElement, opener, `${how} on ${open} returns the keyboard to its button`);
    }
  }
});

test('a same-folder refresh returns a row checkbox to the same device, folder, row and kind', async () => {
  const f = mountPfiles();
  // The browser's list.children is an HTMLCollection, which has no Array#find: a rebuild
  // must iterate it.
  f.asBrowserCollection(f.list);
  assert.equal(typeof f.list.children.find, 'undefined', 'the list models a browser collection');
  f.deliverList('', [{ name: 'a.txt', dir: false }, { name: 'b.txt', dir: false }]);
  const a = f.checkOf(f.rowByName('a.txt'));
  a.focus();
  f.deliverList('', [{ name: 'a.txt', dir: false }, { name: 'b.txt', dir: false }]);
  const again = f.checkOf(f.rowByName('a.txt'));
  assert.notEqual(again, a, 'the rebuild replaced the node');
  assert.equal(f.document.activeElement, again, 'focus follows the same row into its new node');
  assert.notEqual(f.document.activeElement, f.checkOf(f.rowByName('b.txt')), 'not a different row');

  // A focused checkbox is restored even while another row's inline editor is open.
  f.clickNode(f.rowByName('b.txt').label);
  f.clickNode(f.renameBtn);
  await f.tick();
  assert.ok(f.inputByLabel('New name'), 'b.txt has an open editor');
  f.checkOf(f.rowByName('a.txt')).focus();
  f.deliverList('', [{ name: 'a.txt', dir: false }, { name: 'b.txt', dir: false }]);
  assert.equal(f.document.activeElement, f.checkOf(f.rowByName('a.txt')), 'the checkbox keeps focus while another row is edited');
  f.key(f.inputByLabel('New name'), 'Escape');

  // A control outside the list keeps its keyboard.
  f.saveBtn.focus();
  f.deliverList('', [{ name: 'a.txt', dir: false }, { name: 'b.txt', dir: false }]);
  assert.equal(f.document.activeElement, f.saveBtn, 'a control outside the list is never moved');

  // The same name as another kind is not the same row.
  f.checkOf(f.rowByName('a.txt')).focus();
  f.deliverList('', [{ name: 'a.txt', dir: true }, { name: 'b.txt', dir: false }]);
  assert.equal(f.document.activeElement, f.document.body, 'a name that changes kind is not followed');

  // The same name in another folder is not the same row.
  f.deliverList('', [{ name: 'a.txt', dir: false }, { name: 'Sub', dir: true }]);
  f.checkOf(f.rowByName('a.txt')).focus();
  f.clickNode(f.rowByName('Sub').label);
  f.deliverList('Sub', [{ name: 'a.txt', dir: false }]);
  assert.equal(f.document.activeElement, f.document.body, 'a name in another folder is not followed');

  // The same name after a device change is not the same row either.
  f.deliverList('Sub', [{ name: 'a.txt', dir: false }]);
  f.deliverList('', [{ name: 'a.txt', dir: false }]);
  f.checkOf(f.rowByName('a.txt')).focus();
  f.state.hub.deviceId = 'another-phone';
  f.changeDevice();
  f.deliverList('', [{ name: 'a.txt', dir: false }]);
  assert.equal(f.document.activeElement, f.document.body, 'a name on another device is not followed');
});

test('a same-folder refresh never pulls the keyboard into an inline field from outside', async () => {
  const f = mountPfiles();
  f.deliverList('', [{ name: 'a.txt', dir: false }]);
  f.clickNode(f.rowByName('a.txt').label);
  f.clickNode(f.renameBtn);
  // A listing can arrive before the field's first focus callback would have run.
  f.deliverList('', [{ name: 'a.txt', dir: false }]);
  await f.tick();
  const input = f.inputByLabel('New name');
  assert.equal(f.document.activeElement, input, 'a listing before the first timer still focuses the field');

  // The field had the keyboard, so a rebuild keeps it there.
  f.deliverList('', [{ name: 'a.txt', dir: false }]);
  await f.tick();
  const again = f.inputByLabel('New name');
  assert.notEqual(again, input, 'the rebuild replaced the field');
  assert.equal(f.document.activeElement, again, 'the keyboard follows the field that had it');

  // Two successive listings keep it too, not only the first.
  f.deliverList('', [{ name: 'a.txt', dir: false }]);
  f.deliverList('', [{ name: 'a.txt', dir: false }]);
  await f.tick();
  assert.equal(f.document.activeElement, f.inputByLabel('New name'), 'two successive listings keep the field focused');

  // The person moves away before the rebuild: the rebuilt field stays out of the way.
  f.saveBtn.focus();
  f.deliverList('', [{ name: 'a.txt', dir: false }]);
  await f.tick();
  assert.equal(f.document.activeElement, f.saveBtn, 'a rebuilt field does not take the keyboard back');

  // Even when the person moves right after the rebuild.
  const current = f.inputByLabel('New name');
  current.focus();
  f.deliverList('', [{ name: 'a.txt', dir: false }]);
  f.saveBtn.focus();
  await f.tick();
  assert.equal(f.document.activeElement, f.saveBtn, 'a rebuild does not take the keyboard back');

  // A valid submit still sends exactly one action and its refresh does not reopen the field.
  const before = f.asked.filter((m) => m.t === 'fs.do').length;
  const field = f.inputByLabel('New name');
  field.focus();
  field.value = 'b.txt';
  f.key(field, 'Enter');
  assert.equal(f.asked.filter((m) => m.t === 'fs.do').length, before + 1, 'a valid submit still sends one action');
  assert.equal(f.inputByLabel('New name'), undefined, 'the field closes');
  f.deliverList('', [{ name: 'b.txt', dir: false }]);
  await f.tick();
  assert.equal(f.inputByLabel('New name'), undefined, 'the refresh does not reopen it');
  assert.equal(f.document.activeElement, f.document.body);

  // A file that comes back as a same-name folder is not edited as a folder: its field closes.
  f.clickNode(f.rowByName('b.txt').label);
  f.clickNode(f.renameBtn);
  await f.tick();
  assert.ok(f.inputByLabel('New name'), 'the field is open on the file');
  f.deliverList('', [{ name: 'b.txt', dir: true, n: 1 }]);
  await f.tick();
  assert.equal(f.inputByLabel('New name'), undefined, 'a same-name folder closes the stale editor');
});

test('two quick refreshes keep a Rename draft or a Move destination and its caret, and Enter acts on exactly that', async () => {
  // Rename: the field keeps the typed name and the exact selection through two rebuilds.
  const rename = mountPfiles();
  rename.deliverList('', [{ name: 'a.txt', dir: false }]);
  rename.clickNode(rename.rowByName('a.txt').label);
  rename.clickNode(rename.renameBtn);
  await rename.tick();
  let field = rename.inputByLabel('New name');
  field.focus();
  rename.type(field, 'b.txt', 1, 4, 'backward');
  rename.deliverList('', [{ name: 'a.txt', dir: false }]);
  rename.deliverList('', [{ name: 'a.txt', dir: false }]);
  field = rename.inputByLabel('New name');
  assert.equal(field.value, 'b.txt', 'two refreshes keep the Rename draft');
  assert.deepEqual([field.selectionStart, field.selectionEnd, field.selectionDirection], [1, 4, 'backward'], 'and its caret');
  assert.equal(rename.document.activeElement, field, 'the focused field keeps the keyboard');
  rename.key(field, 'Enter');
  assert.deepEqual(rename.asked.at(-1), { t: 'fs.do', ref: 'fs1', a: 'rename', path: 'a.txt', name: 'b.txt' });

  // Move: a refresh while the field is temporarily unfocused must not empty the
  // destination, which would move the file to the storage root on Enter.
  const move = mountPfiles();
  move.deliverList('', [{ name: 'a.txt', dir: false }]);
  move.clickNode(move.rowByName('a.txt').label);
  move.clickNode(move.moveBtn);
  await move.tick();
  field = move.inputByLabel('Move to');
  field.focus();
  move.type(field, 'Downloads/Reports', 4, 9, 'forward');
  move.saveBtn.focus(); // the person looks at the bar, not the field
  move.deliverList('', [{ name: 'a.txt', dir: false }]);
  move.deliverList('', [{ name: 'a.txt', dir: false }]);
  field = move.inputByLabel('Move to');
  assert.equal(field.value, 'Downloads/Reports', 'two refreshes keep the Move destination');
  assert.deepEqual([field.selectionStart, field.selectionEnd, field.selectionDirection], [4, 9, 'forward'], 'and its caret');
  assert.equal(move.document.activeElement, move.saveBtn, 'a rebuild does not take the keyboard back');
  field.focus();
  move.key(field, 'Enter');
  assert.deepEqual(move.asked.at(-1), { t: 'fs.do', ref: 'fs1', a: 'move', path: 'a.txt', to: 'Downloads/Reports' });
});

test('a kept draft applies only to the same editor, device, session, folder, name and kind', async () => {
  const f = mountPfiles();
  f.deliverList('', [{ name: 'a.txt', dir: false }]);
  f.clickNode(f.rowByName('a.txt').label);
  f.clickNode(f.renameBtn);
  await f.tick();
  let field = f.inputByLabel('New name');
  field.focus();
  f.type(field, 'draft.txt', 2, 5, 'forward');

  // The same name as another kind closes the editor and retires its draft.
  f.deliverList('', [{ name: 'a.txt', dir: true, n: 1 }]);
  assert.equal(f.inputByLabel('New name'), undefined, 'a same-name folder closes the editor');
  f.deliverList('', [{ name: 'a.txt', dir: false }]);
  f.clickNode(f.rowByName('a.txt').label);
  f.clickNode(f.renameBtn);
  await f.tick();
  field = f.inputByLabel('New name');
  assert.equal(field.value, 'a.txt', 'reopening starts from the name, not the old draft');

  // Another session without a device-change event is another owner: the editor closes and
  // its draft is not carried over. The state push (render) is what a reconnect sends.
  field.focus();
  f.type(field, 'other.txt', 1, 3, 'backward');
  f.state.hub.session = 2;
  f.render();
  assert.equal(f.inputByLabel('New name'), undefined, 'a session change closes the editor');
  f.deliverList('', [{ name: 'a.txt', dir: false }]);
  assert.equal(f.inputByLabel('New name'), undefined, 'its listing does not reopen it');

  // A new editor on the same row starts fresh.
  f.clickNode(f.rowByName('a.txt').label);
  f.clickNode(f.moveBtn);
  await f.tick();
  assert.equal(f.inputByLabel('Move to').value, '', 'Move starts empty');
});

test('a session change retires the list, editor, selection, anchor and an armed Delete before the next listing, and rejects their old actions', async () => {
  const f = mountPfiles();
  const fsDo = () => f.asked.filter((m) => m.t === 'fs.do');
  f.state.hub.deviceId = 'phone-1';
  f.state.hub.session = 7;
  f.render();
  f.deliverList('', [{ name: 'a.txt', dir: false }, { name: 'b.txt', dir: false }]);
  f.clickNode(f.rowByName('a.txt').label);
  f.clickNode(f.deleteBtn);
  assert.equal(f.deleteBtn.textContent, 'Delete a.txt?');
  f.clickNode(f.moveBtn);
  await f.tick();
  const old = f.inputByLabel('Move to');
  f.type(old, 'Docs', 4);

  // The same device reconnects: a new session, and no twindesk-device event. An armed Delete
  // clicked before the redraw belongs to the old owner and is refused.
  f.state.hub.session = 8;
  f.clickNode(f.deleteBtn);
  assert.deepEqual(fsDo(), [], 'the armed Delete is refused across a session change');
  assert.equal(f.deleteBtn.textContent, 'Delete', 'and it is disarmed');

  // The state push (render) retires everything else before the listing arrives.
  f.clickNode(f.deleteBtn); // arm it again for the new owner
  f.render();
  assert.equal(f.inputByLabel('Move to'), undefined, 'the editor is retired before the listing');
  assert.equal(f.selBar.hidden, true, 'the selection is retired');
  assert.equal(f.deleteBtn.textContent, 'Delete', 'Delete is disarmed');
  assert.equal(f.deleteBtn.classList.contains('danger'), false);
  f.key(old, 'Enter'); // the detached field's handler still runs
  assert.deepEqual(fsDo(), [], 'the old Enter sends nothing');

  // Its listing does not bring any of it back.
  f.deliverList('', [{ name: 'a.txt', dir: false }, { name: 'b.txt', dir: false }]);
  await f.tick();
  assert.equal(f.inputByLabel('Move to'), undefined, 'the listing does not reopen the editor');
  // The anchor went too: a Shift-click starts a new range instead of ranging from the old one.
  f.clickNode(f.rowByName('b.txt').label, { shiftKey: true });
  assert.deepEqual(f.chosenNames(), ['b.txt'], 'the old anchor is not ranged from');
  // A new Move starts empty; the storage top is still a valid destination.
  f.clickNode(f.moveBtn);
  await f.tick();
  const fresh = f.inputByLabel('Move to');
  assert.equal(fresh.value, '', 'Move starts empty');
  f.key(fresh, 'Enter');
  const last = fsDo().at(-1);
  assert.deepEqual([last.a, last.path, last.to], ['move', 'b.txt', ''], 'the fresh empty field still moves to the storage top');
});

test('a session change is rejected at submit even before its redraw', async () => {
  const f = mountPfiles();
  f.state.hub.deviceId = 'phone-1';
  f.state.hub.session = 7;
  f.render();
  f.deliverList('', [{ name: 'a.txt', dir: false }]);
  f.clickNode(f.rowByName('a.txt').label);
  f.clickNode(f.moveBtn);
  await f.tick();
  const field = f.inputByLabel('Move to');
  f.type(field, 'Docs', 4);
  f.state.hub.session = 8; // the state is already new; no render has run yet
  f.key(field, 'Enter');
  assert.deepEqual(f.asked.filter((m) => m.t === 'fs.do'), [], 'the old owner’s Enter is rejected');
  assert.equal(f.inputByLabel('Move to'), undefined, 'and the stale editor is retired');
});

test('a session change before its redraw retires an armed Delete and an open Move field instead of rebuilding it empty', async () => {
  const f = mountPfiles();
  const fsDo = () => f.asked.filter((m) => m.t === 'fs.do');
  f.state.hub.deviceId = 'phone-1';
  f.state.hub.session = 7;
  f.render();
  f.deliverList('', [{ name: 'alpha', dir: false }, { name: 'beta', dir: false }]);

  f.clickNode(f.rowByName('alpha').label);
  f.clickNode(f.deleteBtn);
  assert.equal(f.deleteBtn.textContent, 'Delete alpha?');
  f.clickNode(f.moveBtn);
  await f.tick();
  f.type(f.inputByLabel('Move to'), 'Reports', 7);

  // The same phone reconnects: a new session, and no device event or redraw yet.
  f.state.hub.session = 8;
  f.clickNode(f.deleteBtn);
  assert.deepEqual(fsDo(), [], 'the armed Delete is refused across the session change');

  // A rebuilt stale field would be empty, and Enter on it would move the file to the
  // storage root. The field must be gone instead.
  const rebuilt = f.inputByLabel('Move to');
  if (rebuilt) f.key(rebuilt, 'Enter');
  assert.deepEqual(fsDo(), [], 'a stale Move field never sends the file to the storage root');
  assert.equal(f.inputByLabel('Move to'), undefined, 'the stale editor is retired, not rebuilt empty');
});

test('two Delete clicks cannot arm and apply a selection that belongs to a previous session', () => {
  const f = mountPfiles();
  const fsDo = () => f.asked.filter((m) => m.t === 'fs.do');
  f.state.hub.deviceId = 'phone-1';
  f.state.hub.session = 7;
  f.render();
  f.deliverList('', [{ name: 'gamma', dir: false }]);
  f.clickNode(f.rowByName('gamma').label);

  f.state.hub.session = 8; // no device event, no redraw
  f.clickNode(f.deleteBtn); // would arm it for the new owner
  f.clickNode(f.deleteBtn); // and then apply it
  assert.deepEqual(fsDo(), [], 'the stale selection was never armed or deleted');
});

test('a device change with no device event resets the folder to Storage, while a same-owner push keeps it', () => {
  const f = mountPfiles();
  f.state.hub.deviceId = 'phone-A';
  f.state.hub.session = 1;
  f.render();
  f.deliverList('', [{ name: 'Sub', dir: true }]);
  f.clickNode(f.rowByName('Sub').label);
  f.deliverList('Sub', [{ name: 'Inner', dir: true }, { name: 'a.txt', dir: false }]);
  assert.equal(f.asked.at(-1).path, 'Sub');

  // Direct mode can replace the phone with only a state push: no twindesk-device event.
  f.state.hub.deviceId = 'phone-B';
  const asks = f.asked.length;
  f.clickNode(f.rowByName('Inner').label); // A's row, clicked before the push
  assert.equal(f.asked.length, asks, 'a row of the old phone sends no request');
  assert.equal(f.rows().length, 0, 'and its click retires the old phone’s rows');
  f.render();
  assert.deepEqual(f.asked.at(-1), { t: 'fs.list', path: '', hidden: false }, 'the new phone is asked for its own root');
  assert.equal(f.rows().length, 0);

  // A late answer for the old phone's folder is not shown on the new one either.
  const late = f.asked.length;
  f.deliverList('Sub', [{ name: 'a.txt', dir: false }]);
  assert.equal(f.asked.length, late);
  assert.equal(f.rows().length, 0);

  // The same owner's next push keeps the folder the person opened.
  f.deliverList('', [{ name: 'Docs', dir: true }]);
  f.clickNode(f.rowByName('Docs').label);
  assert.equal(f.asked.at(-1).path, 'Docs');
  f.render();
  assert.equal(f.asked.at(-1).path, 'Docs', 'a same-owner render does not reset the folder');

  // A completion from the old phone is not replayed as a request on the new one.
  const g = mountPfiles();
  g.state.hub.deviceId = 'phone-A';
  g.state.hub.session = 1;
  g.render();
  g.deliverList('', [{ name: 'Sub', dir: true }]);
  g.clickNode(g.rowByName('Sub').label);
  g.deliverList('Sub', [{ name: 'a.txt', dir: false }]);
  g.state.hub.deviceId = 'phone-B';
  const before = g.asked.length;
  g.done({ ok: true, path: 'Sub' });
  assert.equal(g.asked.length, before, 'no request for phone A’s folder on phone B');
  assert.equal(g.rows().length, 0);
});

test('a row from before a reconnect cannot send its folder or file to the new owner', () => {
  const f = mountPfiles();
  f.state.hub.deviceId = 'phone-1';
  f.state.hub.session = 7;
  f.render();
  f.deliverList('', [{ name: 'Sub', dir: true }]);
  f.clickNode(f.rowByName('Sub').label);
  f.deliverList('Sub', [{ name: 'Inner', dir: true }, { name: 'alpha', dir: false }]);

  const saveBtnRow = f.buttonInList('Save');
  const alphaRow = f.rowByName('alpha');
  const innerRow = f.rowByName('Inner');

  // The phone reconnects: the state is already the new one, but no redraw has run, so the
  // rows the old owner drew are still attached (and their callbacks still run if clicked).
  f.state.hub.session = 8;
  const asks = f.asked.length;
  f.clickNode(saveBtnRow); // the row Save would send A's Sub/alpha
  f.clickNode(alphaRow.label); // and its row choose A's alpha
  f.clickNode(f.deleteBtn);
  f.clickNode(f.deleteBtn); // a second click would delete it from B's folder
  f.clickNode(innerRow.label); // and the folder row would open B/Inner

  assert.equal(f.asked.length, asks, 'an old row sends no request and no action to the new owner');
  assert.deepEqual(f.asked.filter((m) => m.t === 'fs.do' || m.t === 'fs.save'), []);
});

test('a late listing from a retired owner is not shown, and its rows cannot act for the new one', () => {
  const f = mountPfiles();
  f.state.hub.deviceId = 'phone-1';
  f.state.hub.session = 7;
  f.render();
  f.deliverList('', [{ name: 'Sub', dir: true }]);
  f.clickNode(f.rowByName('Sub').label);
  f.deliverList('Sub', [{ name: 'Inner', dir: true }, { name: 'alpha', dir: false }]);
  const innerRow = f.rowByName('Inner');
  const alphaCheck = f.checkOf(f.rowByName('alpha'));

  // The same phone reconnects while the page is hidden: the state push retires the owner
  // and asks for nothing, so the old owner's rows must not stay attached.
  f.state.hub.session = 8;
  f.page.hidden = true;
  f.render();
  assert.equal(f.rows().length, 0, 'the retired owner’s rows are gone before the next paint');

  const asks = f.asked.length;
  f.clickNode(innerRow.label); // would ask the new owner for B/Inner
  f.clickNode(alphaCheck); // would choose A's alpha
  f.clickNode(f.deleteBtn);
  f.clickNode(f.deleteBtn); // would delete A's alpha from B's root
  assert.equal(f.asked.length, asks, 'detached rows send nothing');
  assert.deepEqual(f.asked.filter((m) => m.t === 'fs.do'), []);

  // A late answer for the folder left with the old owner is not drawn on the new one...
  f.deliverList('Sub', [{ name: 'ghost.txt', dir: false }]);
  assert.equal(f.rows().length, 0);
  // ...and neither is a late root answer, which no request of this owner could have asked for.
  f.deliverList('', [{ name: 'alpha', dir: false }]);
  assert.equal(f.rows().length, 0, 'a late root listing is not the new owner’s');
  assert.equal(f.rowByName('alpha'), undefined);

  // Shown again, the new owner asks for its own root and that answer is drawn.
  f.page.hidden = false;
  f.render();
  assert.deepEqual(f.asked.at(-1), { t: 'fs.list', path: '', hidden: false });
  f.deliverList('', [{ name: 'Docs', dir: true }]);
  assert.equal(f.rowByName('Docs')?.label.textContent, 'Docs');
  f.deliverList('', []);
  assert.equal(f.list.children.find((n) => n.classList.contains('hub-empty')).textContent, 'This folder is empty', 'an answered empty folder is not still loading');
});

test('an armed Delete prompt is cleared when the owner retires before any paint', () => {
  const f = mountPfiles();
  const fsDo = () => f.asked.filter((m) => m.t === 'fs.do');
  f.state.hub.deviceId = 'phone-1';
  f.state.hub.session = 7;
  f.render();
  f.deliverList('', [{ name: 'beta', dir: false }]);
  f.clickNode(f.rowByName('beta').label);
  f.clickNode(f.deleteBtn);
  assert.equal(f.deleteBtn.textContent, 'Delete beta?');

  // A late answer from the old owner arrives after the session changed: it retires the
  // owner without any paint, so the stale prompt must be gone already, not drawn over later.
  f.state.hub.session = 8;
  f.deliverList('', [{ name: 'beta', dir: false }]);
  assert.equal(f.deleteBtn.textContent, 'Delete', 'the armed Delete prompt is cleared on retire');
  assert.equal(f.deleteBtn.classList.contains('danger'), false);
  assert.equal(f.selBar.hidden, true, 'the old selection bar is retired');
  assert.deepEqual(fsDo(), [], 'the retired selection sends no delete');
});

test('a breadcrumb from before a reconnect cannot ask the new owner for its folder', () => {
  const f = mountPfiles();
  f.state.hub.deviceId = 'phone-1';
  f.state.hub.session = 7;
  f.render();
  f.deliverList('', [{ name: 'Sub', dir: true }]);
  f.clickNode(f.rowByName('Sub').label);
  f.deliverList('Sub', [{ name: 'Inner', dir: true }]);
  f.clickNode(f.rowByName('Inner').label);
  f.deliverList('Sub/Inner', [{ name: 'beta', dir: false }]);
  const subCrumb = f.crumb('Sub');
  assert.equal(subCrumb.disabled, false, 'Sub is an enabled breadcrumb above Inner');

  // The phone reconnects, and the new owner's root answer is drawn.
  f.state.hub.session = 8;
  f.render();
  f.deliverList('', [{ name: 'Docs', dir: true }]);

  // A's still-enabled "Sub" is detached now, but invoking it must not ask B for Sub.
  const asks = f.asked.length;
  f.clickNode(subCrumb);
  assert.equal(f.asked.length, asks, 'a detached breadcrumb asks nothing of the new owner');
  assert.equal(f.asked.at(-1).path, '', 'the new owner is not asked for A’s Sub');
});

test('a chosen file that returns as a same-name folder leaves the selection, the anchor and an armed Delete', () => {
  const f = mountPfiles();
  f.deliverList('', [{ name: 'a.txt', dir: false }, { name: 'b.txt', dir: false }]);
  f.clickNode(f.rowByName('a.txt').label);
  f.clickNode(f.deleteBtn);
  assert.equal(f.deleteBtn.textContent, 'Delete a.txt?');
  assert.equal(f.deleteBtn.classList.contains('danger'), true);

  f.deliverList('', [{ name: 'a.txt', dir: true, n: 1 }, { name: 'b.txt', dir: false }]);
  assert.deepEqual(f.chosenNames(), [], 'the folder is not left chosen');
  assert.equal(f.selBar.hidden, true);
  assert.equal(f.deleteBtn.textContent, 'Delete', 'Delete is disarmed');
  assert.equal(f.deleteBtn.classList.contains('danger'), false);

  // The old anchor went with it: a Shift-click starts over instead of ranging from the folder.
  f.clickNode(f.rowByName('b.txt').label, { shiftKey: true });
  assert.deepEqual(f.chosenNames(), ['b.txt']);
});

test('an invalid Rename stays open and focused, an unchanged name returns to Rename, and a pruned choice does not reopen', async () => {
  const f = mountPfiles();
  f.deliverList('', [{ name: 'a.txt', dir: false }]);
  f.clickNode(f.rowByName('a.txt').label);
  f.clickNode(f.renameBtn);
  await f.tick();
  const before = f.asked.length;
  for (const bad of ['', 'bad/name', 'bad\\name']) {
    const input = f.inputByLabel('New name');
    input.value = bad;
    f.key(input, 'Enter');
    assert.equal(f.asked.length, before, `"${bad}" sends no fs.do`);
    assert.equal(f.inputByLabel('New name'), input, `"${bad}" keeps the field open`);
    assert.equal(f.document.activeElement, input, `"${bad}" keeps the keyboard in the field`);
  }
  const unchanged = f.inputByLabel('New name');
  unchanged.value = ' a.txt ';
  f.key(unchanged, 'Enter');
  assert.equal(f.asked.length, before, 'an unchanged name sends no fs.do');
  assert.equal(f.inputByLabel('New name'), undefined, 'an unchanged name closes the field');
  assert.equal(f.document.activeElement, f.renameBtn, 'an unchanged name returns the keyboard to Rename');

  // A refresh that prunes the choice must not reopen the field when the name comes back.
  f.clickNode(f.renameBtn);
  await f.tick();
  f.deliverList('', [], { total: 0 });
  assert.deepEqual(f.chosenNames(), []);
  f.deliverList('', [{ name: 'a.txt', dir: false }]);
  await f.tick();
  assert.equal(f.inputByLabel('New name'), undefined, 'a refresh must not reopen the stale Rename field');
  f.clickNode(f.rowByName('a.txt').label);
  await f.tick();
  assert.equal(f.inputByLabel('New name'), undefined, 'choosing the file must not reopen it either');
});

// The phone's folder cap is 5000 entries (FsBrowse), the size the in-place selection update is
// for. Opt-in with PFILES_BENCH=1 so the ordinary gate run skips it; it asserts the counts and
// the kept nodes, never a duration.
const BENCH_ROWS = 5000;
// Save matches the chosen names against the open ones. One Set of the open names reads each
// entry's name once; a row scan per chosen name reads one per row it checks, about
// BENCH_ROWS / 2 per name. The bound is a deterministic read count, never a duration.
const SAVE_NAME_READS_MAX = BENCH_ROWS * 2;
test('a 5000-entry synthetic folder keeps every row node, its focus and the selection counts', { skip: process.env.PFILES_BENCH !== '1' }, () => {
  const f = mountPfiles();
  let nameReads = 0;
  const countNameReads = (entry) => {
    const name = entry.name;
    Object.defineProperty(entry, 'name', { get() { nameReads++; return name; }, enumerable: true });
    return entry;
  };
  f.deliverList('', Array.from({ length: BENCH_ROWS }, (_, i) => countNameReads(i % 10 === 0
    ? { name: `synthetic-folder-${String(i).padStart(4, '0')}`, dir: true, n: (i % 7) + 1, at: 1700000000000 - i * 60000 }
    : { name: `synthetic-file-${String(i).padStart(4, '0')}.bin`, dir: false, size: 1024 * (i + 1), at: 1700000000000 - i * 60000 })));
  const rows = () => f.list.children.filter((n) => n.classList.contains('hub-fs-row'));
  const start = rows();
  const checks = start.map((r) => f.checkOf(r));
  assert.equal(start.length, BENCH_ROWS, 'every delivered entry is a row');
  assert.equal(checks.filter(Boolean).length, BENCH_ROWS, 'every row has its checkbox');
  assert.equal(f.selBar.hidden, true);

  // Click 0, the middle row, then 0 again: after each click the count and its text follow it.
  for (const [index, count] of [[0, 1], [BENCH_ROWS / 2, 2], [0, 1]]) {
    const check = checks[index];
    check.focus();
    f.clickNode(check);
    assert.equal(rows().length, BENCH_ROWS, `row ${index}: the row count is unchanged`);
    assert.ok(f.checkOf(rows()[index]) === check, `row ${index}: the same checkbox node is still there`);
    assert.ok(f.document.activeElement === check, `row ${index}: focus stays on the checkbox`);
    assert.equal(f.chosenNames().length, count, `row ${index}: ${count} chosen`);
    assert.equal(f.selText.textContent, `${count} chosen`, `row ${index}: the bar reads ${count} chosen`);
  }

  f.clickNode(f.allBtn);
  assert.equal(rows().length, BENCH_ROWS, 'All keeps the row count');
  assert.equal(f.chosenNames().length, BENCH_ROWS, 'All chooses every row');
  assert.equal(f.selText.textContent, `${BENCH_ROWS} chosen`);
  assert.ok(rows().every((r, i) => r === start[i]), 'All kept every row node');
  assert.equal(rows().filter((r) => f.checkOf(r).checked).length, BENCH_ROWS, 'All checked every checkbox');

  // Save all matches the chosen names against one Set of the open names, not a row scan
  // per name: one fs.save carrying every path, and the selection is retired. Only the Save
  // phase is counted: the listing, its paint and the All click are not part of the bound.
  nameReads = 0;
  f.clickNode(f.saveBtn);
  assert.ok(nameReads <= SAVE_NAME_READS_MAX,
    `Save read ${nameReads} item names; a linear match reads at most ${SAVE_NAME_READS_MAX}`);
  const saves = f.asked.filter((m) => m.t === 'fs.save');
  assert.equal(saves.length, 1, 'Save all sends one fs.save');
  assert.equal(saves[0].paths.length, BENCH_ROWS, 'with every chosen path');
  assert.equal(f.chosenNames().length, 0, 'Save clears the selection');

  f.clickNode(f.clearBtn);
  assert.equal(rows().length, BENCH_ROWS, 'Done keeps the row count');
  assert.equal(f.chosenNames().length, 0, 'Done clears the selection');
  assert.equal(f.selText.textContent, '0 chosen');
  assert.equal(f.selBar.hidden, true);
  assert.ok(rows().every((r, i) => r === start[i]), 'Done kept every row node');
  assert.ok(rows().every((r) => !f.checkOf(r).checked), 'Done unchecked every checkbox');
});

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone Files (shared/ui-pfiles.js): Shift-click range selection, preserved flows,
// anchor invalidation and Delete confirmation via the production click handlers.
// Run: node shared/test/ui-pfiles.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(require.resolve('../ui-pfiles.js'), 'utf8');
const shareLists = fs.readFileSync(require.resolve('../ui-share-lists.js'), 'utf8');

function mountPfiles({ offline = false, kind = 'android', move = false } = {}) {
  const received = new Map();
  const asked = [];
  const calls = [];
  const deviceListeners = [];
  const document = { addEventListener() {}, createElementNS: (_, tag) => el(tag) };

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
      value: '',
      textContent: '',
      _className: '',
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k]; },
      addEventListener(type, fn) {
        this._listeners = this._listeners || {};
        (this._listeners[type] = this._listeners[type] || []).push(fn);
      },
      focus() { document.activeElement = this; },
      select() {},
      setSelectionRange() {},
      contains(target) {
        for (let cur = target; cur; cur = cur.parentNode) if (cur === this) return true;
        return false;
      },
      matches(selector) {
        return selector.split(',').map((s) => s.trim()).some((s) => {
          if (s.startsWith('.')) return this.classList.contains(s.slice(1));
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
        for (const c of this.children) if (c && typeof c === 'object') c.parentNode = null;
        this.children = [];
        this.append(...nodes);
      },
    };
    node.classList = makeClassList(node);
    Object.defineProperty(node, 'className', {
      get() { return node._className; },
      set(v) { node._className = String(v || ''); node.classList.sync(node._className); },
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

  let tab;
  const state = {
    hub: { files: !offline, connected: !offline, perm: { files: move ? { perm: 'ok', move: true } : { perm: 'ok' } }, name: 'Pixel', deviceId: 'phone-1', session: 1 },
    files: {},
    net: {},
  };
  const UI = {
    el,
    state,
    api: { hub: (msg) => calls.push(JSON.parse(JSON.stringify(msg))) },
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
    switch: () => { const s = el('input', { type: 'checkbox' }); return { el: s, set(v) { s.checked = !!v; } }; },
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
    deviceKind: () => kind,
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
  const body = el('section');
  const page = el('div', {}, [body]);
  const render = tab.build(body, page);
  render(state);

  const browser = body.querySelector('.hub-fs-browser');
  const [selBar, , listCard] = browser.children;
  const list = listCard.card.children[0];
  const [selText, , , saveBtn, renameBtn, moveBtn, deleteBtn, , clearBtn] = selBar.children;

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
  // The Mac hub stamps every Files answer with the phone and session that sent it; a test can
  // override that (a late answer from a phone the page has left) with extra.phone.
  const deliverList = (path, items, extra = {}) => received.get('fs.list')({
    path, items, phone: { deviceId: state.hub.deviceId, session: state.hub.session }, ...extra,
  });
  const changeDevice = () => {
    // Check the reset itself before showing the page can request another listing.
    page.hidden = true;
    for (const fn of deviceListeners) fn();
  };
  const showPage = () => { page.hidden = false; render(state); };

  return {
    asked, calls, list, selBar, selText, saveBtn, renameBtn, moveBtn, deleteBtn, clearBtn,
    status: browser.children[3], deliverDone: (m) => received.get('fs.done')(m),
    state, render: () => render(state), body, document, browser,
    rows, rowByName, checkOf, chosenNames, checkedNames, clickNode, deliverList, changeDevice, showPage,
  };
}

const moveInput = (f) => f.list.children.flatMap((row) => row.querySelector('.text')?.children || [])
  .find((node) => node.getAttribute('aria-label') === 'Move to');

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
  assert.deepEqual(f.asked.at(-1), { t: 'fs.do', ref: 'fs1', a: 'move', path: 'Inbox/a.txt', to: 'Docs', phone: { deviceId: 'phone-1', session: 1 } });
  assert.deepEqual(f.chosenNames(), []);

  f.clickNode(f.rowByName('b.txt').label);
  key(startMove(), 'Enter');
  assert.deepEqual(f.asked.at(-1), { t: 'fs.do', ref: 'fs2', a: 'move', path: 'Inbox/b.txt', to: '', phone: { deviceId: 'phone-1', session: 1 } });
});

test('iPhone Move to appears only when the app advertises it, and a device without it retires a pending move', () => {
  const moveInput = (f) => f.list.children.flatMap((row) => row.querySelector('.text')?.children || [])
    .find((node) => node.getAttribute('aria-label') === 'Move to');

  // Neither iPhone nor iPad handled move before this: one chosen item still hides it.
  const legacy = mountPfiles({ kind: 'ios' });
  legacy.deliverList('', [{ name: 'Inbox', dir: true }]);
  legacy.clickNode(legacy.rowByName('Inbox').label);
  legacy.deliverList('Inbox', [{ name: 'a.txt', dir: false }]);
  legacy.clickNode(legacy.rowByName('a.txt').label);
  assert.equal(legacy.moveBtn.hidden, true);

  // hub.state files.move: the same page sends the move the Android page sends.
  const f = mountPfiles({ kind: 'ios', move: true });
  f.deliverList('', [{ name: 'Docs', dir: true }, { name: 'Inbox', dir: true }]);
  f.clickNode(f.rowByName('Inbox').label);
  f.deliverList('Inbox', [{ name: 'a.txt', dir: false }]);
  f.clickNode(f.rowByName('a.txt').label);
  assert.equal(f.moveBtn.hidden, false);
  f.clickNode(f.moveBtn);
  const input = moveInput(f);
  assert.ok(input);
  input.value = 'Docs';
  input._listeners.keydown.forEach((fn) => fn({ key: 'Enter' }));
  assert.deepEqual(f.asked.at(-1), { t: 'fs.do', ref: 'fs1', a: 'move', path: 'Inbox/a.txt', to: 'Docs', phone: { deviceId: 'phone-1', session: 1 } });

  // The phone stops advertising move (another device, or an app without it): the button hides and
  // the open move field is gone, not left sending for a device that cannot take it.
  f.deliverList('Inbox', [{ name: 'b.txt', dir: false }]);
  f.clickNode(f.rowByName('b.txt').label);
  f.clickNode(f.moveBtn);
  assert.ok(moveInput(f));
  f.state.hub.perm.files.move = false;
  f.changeDevice();
  assert.equal(f.moveBtn.hidden, true);
  assert.equal(moveInput(f), undefined);
  f.showPage(); // shown again: it lists from the current owner
  f.deliverList('', [{ name: 'Inbox', dir: true }]);
  f.clickNode(f.rowByName('Inbox').label);
  f.deliverList('Inbox', [{ name: 'c.txt', dir: false }]);
  f.clickNode(f.rowByName('c.txt').label);
  assert.equal(f.moveBtn.hidden, true, 'one chosen item still hides Move without the advertisement');
});

test('A withdrawn Move capability repaints on an ordinary render, and Enter cannot submit the stale field', () => {
  const moveInput = (f) => f.list.children.flatMap((row) => row.querySelector('.text')?.children || [])
    .find((node) => node.getAttribute('aria-label') === 'Move to');

  const f = mountPfiles({ kind: 'ios', move: true });
  f.deliverList('', [{ name: 'Docs', dir: true }, { name: 'Inbox', dir: true }]);
  f.clickNode(f.rowByName('Inbox').label);
  f.deliverList('Inbox', [{ name: 'a.txt', dir: false }]);
  f.clickNode(f.rowByName('a.txt').label);
  f.clickNode(f.moveBtn);
  const input = moveInput(f);
  assert.ok(input);
  input.value = 'Docs';
  const before = f.asked.length;
  f.state.hub.perm.files.move = false;
  f.render(); // an ordinary hub-state render, not a device change
  assert.equal(f.moveBtn.hidden, true, 'the withdrawn capability hides Move');
  assert.equal(moveInput(f), undefined, 'the open move field is gone');
  input._listeners.keydown.forEach((fn) => fn({ key: 'Enter' }));
  assert.equal(f.asked.length, before, 'the stale field sends nothing');

  // A move failure arrives as a template and the item's name, so a catalog can translate it.
  f.deliverDone({ ok: false, error: 'Couldn’t move {name}', name: 'a.txt', path: 'Inbox' });
  assert.equal(f.status.textContent, 'Couldn’t move a.txt');

  // Android keeps Move without any advertisement, as before.
  const a = mountPfiles({ kind: 'android' });
  a.deliverList('', [{ name: 'Docs', dir: true }, { name: 'Inbox', dir: true }]);
  a.clickNode(a.rowByName('Inbox').label);
  a.deliverList('Inbox', [{ name: 'b.txt', dir: false }]);
  a.clickNode(a.rowByName('b.txt').label);
  a.clickNode(a.moveBtn);
  const androidInput = moveInput(a);
  androidInput.value = 'Docs';
  androidInput._listeners.keydown.forEach((fn) => fn({ key: 'Enter' }));
  assert.deepEqual(a.asked.at(-1), { t: 'fs.do', ref: 'fs1', a: 'move', path: 'Inbox/b.txt', to: 'Docs', phone: { deviceId: 'phone-1', session: 1 } });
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
  const shiftCheck = f.clickNode(f.checkOf(f.rowByName('file2.txt')), { shiftKey: true });
  assert.equal(shiftCheck.defaultPrevented, true);
  assert.deepEqual(f.chosenNames(), ['Zebra', 'file1.txt', 'file2.txt']);
  // Shift-clicking an already-checked checkbox keeps it selected.
  f.clickNode(f.checkOf(f.rowByName('file2.txt')), { shiftKey: true });
  assert.deepEqual(f.chosenNames(), ['Zebra', 'file1.txt', 'file2.txt']);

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
  assert.equal(f.list.children[0].textContent, 'Loading…');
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
  // Shown again on the next phone: its own listing (the hub stamps its phone and session).
  f.state.hub.deviceId = 'phone-2';
  f.state.hub.session = 2;
  f.showPage();
  f.deliverList('', [
    { name: 'b.txt', dir: false, size: 2 },
    { name: 'd.txt', dir: false, size: 4 },
    { name: 'e.txt', dir: false, size: 5 },
  ]);
  f.clickNode(f.rowByName('e.txt').label, { shiftKey: true });
  assert.deepEqual(f.chosenNames(), ['e.txt'], 'device change invalidated anchor before Shift-click');
});

test('Phone Files settings stay reachable offline and over Bluetooth, and an import returns to files', () => {
  const f = mountPfiles({ offline: true });
  const main = f.body.querySelector('.gear-main');
  const settings = f.body.querySelector('.gear-settings');
  const gear = main.querySelector('.gear-btn');
  const back = settings.querySelector('.feed-back').querySelector('button');
  const art = main.querySelector('.feature-art');

  assert.equal(gear.getAttribute('aria-label'), 'Settings');
  assert.equal(main.hidden, false);
  assert.equal(settings.hidden, true);
  assert.equal(art.hidden, false);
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

test('Another phone takes the page: its rows and open Move field are dropped, and it is listed from the top', () => {
  const f = mountPfiles({ kind: 'ios', move: true });
  f.deliverList('', [{ name: 'Inbox', dir: true }]);
  f.clickNode(f.rowByName('Inbox').label);
  f.deliverList('Inbox', [{ name: 'Docs', dir: true }, { name: 'a.txt', dir: false }]);
  f.clickNode(f.rowByName('a.txt').label);
  f.clickNode(f.moveBtn);
  assert.ok(moveInput(f));
  const asks = f.asked.length;
  f.state.hub.deviceId = 'phone-2';
  f.state.hub.session = 3;
  f.render();
  assert.equal(moveInput(f), undefined, 'the field belonged to the old phone');
  assert.equal(f.rows().length, 0, 'the old rows are gone');
  assert.deepEqual(f.asked.slice(asks), [{ t: 'fs.list', path: '', hidden: false }], 'the new phone is listed from the top');
  assert.ok(!f.asked.some((m) => m.t === 'fs.do'), 'nothing was sent');
});

test('Enter after the phone changed without a render sends no Move and retires the field', () => {
  const f = mountPfiles({ kind: 'ios', move: true });
  f.deliverList('', [{ name: 'Inbox', dir: true }]);
  f.clickNode(f.rowByName('Inbox').label);
  f.deliverList('Inbox', [{ name: 'Docs', dir: true }, { name: 'a.txt', dir: false }]);
  f.clickNode(f.rowByName('a.txt').label);
  f.clickNode(f.moveBtn);
  const input = moveInput(f);
  assert.ok(input);
  f.state.hub.deviceId = 'phone-2';
  f.state.hub.session = 3;
  input.value = 'Docs';
  input._listeners.keydown.forEach((fn) => fn({ key: 'Enter' }));
  assert.ok(!f.asked.some((m) => m.t === 'fs.do'), 'no Move for the new phone');
  assert.equal(moveInput(f), undefined, 'the field is retired');
});

test('A new session on the same phone drops the listing and its field but stays in the folder', () => {
  const f = mountPfiles({ kind: 'ios', move: true });
  f.deliverList('', [{ name: 'Inbox', dir: true }]);
  f.clickNode(f.rowByName('Inbox').label);
  f.deliverList('Inbox', [{ name: 'Docs', dir: true }, { name: 'a.txt', dir: false }]);
  f.clickNode(f.rowByName('a.txt').label);
  f.clickNode(f.moveBtn);
  assert.ok(moveInput(f));
  const asks = f.asked.length;
  f.state.hub.session = 3;
  f.render();
  assert.equal(moveInput(f), undefined);
  assert.equal(f.rows().length, 0);
  assert.deepEqual(f.chosenNames(), []);
  assert.deepEqual(f.asked.slice(asks), [{ t: 'fs.list', path: 'Inbox', hidden: false }], 'the same folder is listed again');
});

test('An unready render between two phones does not leave the old rows under the new one', () => {
  const f = mountPfiles({ kind: 'ios', move: true });
  f.deliverList('', [{ name: 'a.txt', dir: false }]);
  assert.equal(f.rows().length, 1);
  f.state.hub.connected = false;
  f.render();
  f.state.hub.connected = true;
  f.state.hub.deviceId = 'phone-2';
  f.state.hub.session = 3;
  f.render();
  assert.equal(f.rows().length, 0, 'the old rows are not shown under the new phone');
  assert.equal(f.list.children[0].textContent, 'Loading…');
});

test('An ordinary render keeps the field bound to its listing owner', () => {
  const f = mountPfiles({ kind: 'ios', move: true });
  f.deliverList('', [{ name: 'Inbox', dir: true }]);
  f.clickNode(f.rowByName('Inbox').label);
  f.deliverList('Inbox', [{ name: 'Docs', dir: true }, { name: 'first.txt', dir: false }]);
  f.clickNode(f.rowByName('first.txt').label);
  f.clickNode(f.moveBtn);
  f.render();
  const input = moveInput(f);
  assert.ok(input, 'the field is kept while the owner is unchanged');
  input.value = 'Docs';
  input._listeners.keydown.forEach((fn) => fn({ key: 'Enter' }));
  const m = f.asked.at(-1);
  assert.equal(m.a, 'move');
  assert.equal(m.path, 'Inbox/first.txt');
  assert.equal(m.to, 'Docs');
  assert.deepEqual(m.phone, { deviceId: 'phone-1', session: 1 });
});

test('The Move names the listing owner, not a later equal hub object', () => {
  const f = mountPfiles({ kind: 'ios', move: true });
  f.deliverList('', [{ name: 'Inbox', dir: true }]);
  f.clickNode(f.rowByName('Inbox').label);
  f.deliverList('Inbox', [{ name: 'Docs', dir: true }, { name: 'a.txt', dir: false }]);
  f.clickNode(f.rowByName('a.txt').label);
  f.clickNode(f.moveBtn);
  f.state.hub = { ...f.state.hub };
  const input = moveInput(f);
  assert.ok(input);
  input.value = 'Docs';
  input._listeners.keydown.forEach((fn) => fn({ key: 'Enter' }));
  assert.deepEqual(f.asked.at(-1).phone, { deviceId: 'phone-1', session: 1 });
});

test('A hidden page keeps no rows from the phone it left, and reopening waits for the new owner', () => {
  const f = mountPfiles({ kind: 'ios', move: true });
  f.deliverList('', [{ name: 'Docs', dir: true }, { name: 'a.txt', dir: false }]);
  f.clickNode(f.rowByName('a.txt').label);
  f.clickNode(f.moveBtn);
  assert.ok(moveInput(f));

  // The sidebar moves to another device while the Files page is hidden: owner and field go.
  f.changeDevice();
  assert.equal(f.rows().length, 0);
  assert.equal(moveInput(f), undefined);

  // The phone that was served answers Storage late; there is no owner here for it to fill.
  f.deliverList('', [{ name: 'Docs', dir: true }, { name: 'a.txt', dir: false }], { phone: { deviceId: 'phone-1', session: 1 } });
  assert.equal(f.rows().length, 0, 'a late listing does not reappear on the hidden page');

  // The next phone is active and Files is shown again: nothing old is adopted.
  f.state.hub.deviceId = 'phone-2';
  f.state.hub.session = 3;
  f.showPage();
  assert.equal(f.rows().length, 0, 'reopening assigns no earlier phone’s rows');
  assert.equal(f.list.children[0].textContent, 'Loading…');
  assert.deepEqual(f.asked.at(-1), { t: 'fs.list', path: '', hidden: false });

  // A late answer from the previous owner still does not fill it...
  f.deliverList('', [{ name: 'a.txt', dir: false }], { phone: { deviceId: 'phone-1', session: 1 } });
  assert.equal(f.rows().length, 0, 'only the owner that asked gets rows');

  // ...but the new owner’s own listing does, and its Move names the new owner.
  f.deliverList('', [{ name: 'Docs', dir: true }, { name: 'b.txt', dir: false }]);
  assert.deepEqual(f.rows().map((r) => r.label.textContent), ['Docs', 'b.txt']);
  f.clickNode(f.rowByName('b.txt').label);
  f.clickNode(f.moveBtn);
  const input = moveInput(f);
  assert.ok(input);
  input.value = 'Docs';
  input._listeners.keydown.forEach((fn) => fn({ key: 'Enter' }));
  assert.deepEqual(f.asked.at(-1), { t: 'fs.do', ref: 'fs1', a: 'move', path: 'b.txt', to: 'Docs', phone: { deviceId: 'phone-2', session: 3 } });
});

test('A listing for the same phone and session is kept across renders, as a same-session resume keeps them', () => {
  const f = mountPfiles({ kind: 'ios', move: true });
  f.deliverList('', [{ name: 'Inbox', dir: true }]);
  f.clickNode(f.rowByName('Inbox').label);
  f.deliverList('Inbox', [{ name: 'Docs', dir: true }, { name: 'a.txt', dir: false }]);
  f.clickNode(f.rowByName('a.txt').label);
  f.clickNode(f.moveBtn);
  const input = moveInput(f);
  assert.ok(input);
  f.render();
  f.render(); // an ordinary render: a same-session resume keeps the device and the session
  assert.equal(f.rows().length, 2, 'the rows stay');
  assert.ok(f.rowByName('Docs'));
  assert.equal(moveInput(f), input, 'the same field stays');
  f.deliverList('Inbox', [{ name: 'Docs', dir: true }, { name: 'a.txt', dir: false }]);
  assert.equal(f.rows().length, 2, 'the same owner’s listing is accepted');
  assert.ok(f.rowByName('Docs'));
  const again = moveInput(f);
  assert.ok(again);
  again.value = 'Docs';
  again._listeners.keydown.forEach((fn) => fn({ key: 'Enter' }));
  assert.deepEqual(f.asked.at(-1), { t: 'fs.do', ref: 'fs1', a: 'move', path: 'Inbox/a.txt', to: 'Docs', phone: { deviceId: 'phone-1', session: 1 } });
});

test('A late listing from a replaced session of the same phone is not shown', () => {
  const f = mountPfiles({ kind: 'ios', move: true });
  f.deliverList('', [{ name: 'a.txt', dir: false }]);
  assert.equal(f.rows().length, 1);
  f.state.hub.session = 2;
  f.render(); // a new session: rows go, and the folder is listed again for the new one
  assert.equal(f.rows().length, 0);
  f.deliverList('', [{ name: 'a.txt', dir: false }], { phone: { deviceId: 'phone-1', session: 1 } });
  assert.equal(f.rows().length, 0, 'the old session’s answer is dropped');
  f.deliverList('', [{ name: 'a.txt', dir: false }], { phone: { deviceId: 'phone-1', session: 2 } });
  assert.equal(f.rows().length, 1, 'the new session’s answer fills it');
});

test('Android keeps its Move: Escape sends nothing and keeps the item chosen', () => {
  const f = mountPfiles({ kind: 'android' });
  f.deliverList('', [{ name: 'Inbox', dir: true }]);
  f.clickNode(f.rowByName('Inbox').label);
  f.deliverList('Inbox', [{ name: 'Docs', dir: true }, { name: 'b.txt', dir: false }]);
  f.clickNode(f.rowByName('b.txt').label);
  f.clickNode(f.moveBtn);
  const input = moveInput(f);
  input.value = 'Docs';
  input._listeners.keydown.forEach((fn) => fn({ key: 'Escape' }));
  assert.ok(!f.asked.some((m) => m.t === 'fs.do'), 'Escape sends nothing');
  assert.deepEqual(f.chosenNames(), ['b.txt'], 'the item stays chosen');
  f.clickNode(f.moveBtn);
  const again = moveInput(f);
  again.value = 'Docs';
  again._listeners.keydown.forEach((fn) => fn({ key: 'Enter' }));
  assert.deepEqual(f.asked.at(-1), { t: 'fs.do', ref: 'fs1', a: 'move', path: 'Inbox/b.txt', to: 'Docs', phone: { deviceId: 'phone-1', session: 1 } });
});

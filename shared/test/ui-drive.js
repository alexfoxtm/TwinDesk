// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The shared-folder editor (shared/ui-drive.js): its accessible name comes from its heading, and
// closing it (Escape, Cancel, Save, Stop) returns focus to the same folder's rebuilt Edit button,
// never to another folder and never to a button that is no longer there.
// Run: ~/orca/tmp/node-22.24.0/bin/node shared/test/ui-drive.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../ui-drive.js'), 'utf8');

// A small DOM: enough for the card. A dialog remembers what was focused when it opened, and close()
// puts focus back there only while that node is still in the document, as a browser does.
function makeDocument() {
  const document = { activeElement: null, body: null, focusAttempts: [] };
  const el = (tag, props = {}, children = []) => {
    const node = {
      tag,
      id: '',
      attrs: {},
      children: [],
      parent: null,
      className: '',
      hidden: false,
      disabled: false,
      checked: false,
      open: false,
      listeners: {},
      _text: '',
      get textContent() { return this._text; },
      set textContent(v) {
        for (const child of this.children) child.parent = null;
        this.children = [];
        this._text = String(v);
      },
      append(...nodes) {
        for (const n of nodes) {
          if (n == null || n === false) continue;
          n.parent = this;
          this.children.push(n);
        }
      },
      remove() {
        if (!this.parent) return;
        const i = this.parent.children.indexOf(this);
        if (i >= 0) this.parent.children.splice(i, 1);
        this.parent = null;
      },
      setAttribute(key, value) {
        this.attrs[key] = String(value);
        if (key === 'id') this.id = String(value);
      },
      getAttribute(key) { return this.attrs[key]; },
      addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
      dispatch(type, event = {}) { for (const fn of this.listeners[type] || []) fn(event); },
      querySelector(selector) {
        const matches = (n) => (selector.startsWith('#') ? n.id === selector.slice(1) : n.tag === selector);
        const walk = (n) => {
          for (const child of n.children) {
            if (matches(child)) return child;
            const found = walk(child);
            if (found) return found;
          }
          return null;
        };
        return walk(this);
      },
      isConnected() {
        let n = this;
        while (n.parent) n = n.parent;
        return n === document.body;
      },
      focus() {
        document.focusAttempts.push(this);
        if (this.isConnected()) document.activeElement = this;
      },
      showModal() { this.open = true; this.returnTo = document.activeElement; },
      close() {
        this.open = false;
        document.activeElement = this.returnTo && this.returnTo.isConnected() ? this.returnTo : document.body;
      },
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    };
    for (const [key, value] of Object.entries(props)) {
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'attrs') for (const [a, av] of Object.entries(value)) node.setAttribute(a, av);
      else node[key] = value;
    }
    for (const child of [].concat(children)) if (child != null && child !== false) node.append(child);
    return node;
  };
  document.createElement = (tag) => el(tag);
  document.createElementNS = (_ns, tag) => el(tag);
  document.body = el('body');
  document.activeElement = document.body;
  return { document, el };
}

const devices = [
  { id: 'd1', name: 'Mac', os: 'mac', connected: true },
  { id: 'd2', name: 'Phone', os: 'ios', connected: false },
];

function mount() {
  const { document, el } = makeDocument();
  const calls = [];
  const api = {
    setDrive() {},
    pickDriveFolder() {},
    resetDriveFolder() {},
    openDriveFolder() {},
    folderShare(v) { calls.push({ act: 'share', v }); },
    folderSheet(v) { calls.push({ act: 'sheet', v }); },
    folderAdd() {},
    folderRemove(id) { calls.push({ act: 'remove', id }); },
    folderDevices(v) { calls.push({ act: 'devices', v }); },
    folderAccept() {},
    folderDecline() {},
    folderOpen() {},
  };
  const UI = {
    el,
    button(text, onclick, cls = '') {
      const b = el('button', { text });
      b.onclick = onclick;
      b.className = `btn ${cls}`.trim();
      return b;
    },
    icon(name) { return el('span', { class: 'icon', text: name }); },
    card(title, rows, { actions, cls = '' } = {}) {
      const wrap = el('div', { class: 'card-wrap' });
      const card = el('div', { class: `card ${cls}`.trim() });
      for (const row of [].concat(rows)) if (row != null && row !== false) card.append(row);
      for (const action of [].concat(actions || [])) card.append(action);
      wrap.append(card);
      wrap.card = card;
      return wrap;
    },
    row(label, hint, controls = []) {
      const hintEl = el('span', { class: 'hint', text: hint || '' });
      const row = el('div', { class: 'row' }, [
        el('div', { class: 'text' }, [el('span', { class: 'label', text: label }), hintEl]),
        el('div', { class: 'controls' }, [].concat(controls).map((c) => (c && c.el) || c)),
      ]);
      row.hint = hintEl;
      row.setHint = (text) => { hintEl.textContent = text || ''; hintEl.hidden = !text; };
      return row;
    },
    note(kind, text) {
      const n = el('div', { class: `note ${kind}`, text });
      n.set = (v) => { n.textContent = v || ''; n.hidden = !v; };
      return n;
    },
    switch(onChange, { label = '' } = {}) {
      const input = el('input', { type: 'checkbox', attrs: { 'aria-label': label } });
      input.onchange = () => onChange(input.checked);
      return { el: input, set(v) { input.checked = !!v; } };
    },
  };
  vm.runInNewContext(source, {
    UI,
    I18n: {
      t: (key, vars) => Object.entries(vars || {}).reduce(
        (s, [k, v]) => s.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v)), key),
    },
    document,
    window: {},
  }, { filename: 'shared/ui-drive.js' });
  const drive = UI.driveCard(api, { tilde: (p) => p, manager: 'Finder' });
  document.body.append(drive.card, drive.folders, drive.invites);
  const fv = {
    list: [
      { id: 'a', path: '/Users/me/Alpha', name: 'Alpha', devices: ['d1'], connected: true },
      { id: 'b', path: '/Users/me/Beta', name: 'Beta', devices: 'all', connected: true },
    ],
    offers: [],
    devices,
    max: 10,
    sheet: null,
  };
  const state = {
    drive: { on: true, folder: '/Users/me/Drive', custom: false, connected: true, files: 1, bytes: 1000, state: 'ready' },
    folders: fv,
  };
  drive.update(state);
  return { document, drive, fv, calls, state };
}

function collect(node, found = []) {
  if (!node || typeof node !== 'object') return found;
  found.push(node);
  for (const child of node.children || []) collect(child, found);
  return found;
}

const editButtons = (document) => collect(document.body)
  .filter((n) => n.tag === 'button' && n.textContent === 'Edit');
const currentDialog = (document) => document.body.children.find((n) => n.tag === 'dialog') || null;
const buttonNamed = (root, name) => collect(root).find((n) => n.tag === 'button' && n.textContent === name) || null;

function open(document, index) {
  const btn = editButtons(document)[index];
  assert.ok(btn, `Edit button ${index} exists`);
  document.activeElement = btn; // a click focuses the button
  btn.onclick();
  const dialog = currentDialog(document);
  assert.ok(dialog && dialog.open, 'the editor dialog is open');
  return dialog;
}

function assertFocusBack(document, index) {
  const edits = editButtons(document);
  assert.ok(edits[index], `Edit button ${index} was rebuilt`);
  assert.equal(document.activeElement, edits[index], 'focus returns to the same folder\'s Edit button');
  assert.equal(document.activeElement.textContent, 'Edit');
}

test('the editor dialog is named by its heading', () => {
  const { document } = mount();
  const dialog = open(document, 0);
  const panel = collect(dialog).find((n) => n.attrs.role === 'dialog');
  const heading = collect(dialog).find((n) => n.tag === 'h2');
  assert.ok(panel, 'the sheet carries the dialog role');
  assert.ok(heading && heading.id, 'the heading has an id');
  assert.equal(heading.textContent, 'Share “Alpha” with');
  assert.equal(panel.attrs['aria-labelledby'], heading.id);
});

test('Escape returns focus to the same folder\'s Edit button after the list is redrawn', () => {
  const { document } = mount();
  // The second folder, so a fallback to the first Edit button is caught.
  const dialog = open(document, 1);
  dialog.dispatch('cancel', { preventDefault() {} });
  assert.equal(currentDialog(document), null);
  assertFocusBack(document, 1);
});

test('Cancel returns focus to the same folder\'s Edit button', () => {
  const { document, calls } = mount();
  const dialog = open(document, 0);
  buttonNamed(dialog, 'Cancel').onclick();
  assert.equal(calls.length, 0, 'Cancel sends nothing');
  assert.equal(currentDialog(document), null);
  assertFocusBack(document, 0);
});

test('Save keeps its action and returns focus to the same folder\'s Edit button', () => {
  const { document, calls } = mount();
  const dialog = open(document, 0);
  buttonNamed(dialog, 'Save').onclick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].act, 'devices');
  assert.equal(calls[0].v.id, 'a');
  assert.deepEqual([...calls[0].v.devices], ['d1']);
  assert.equal(currentDialog(document), null);
  assertFocusBack(document, 0);
});

test('Stop keeps its action, and a folder that is gone takes focus with it, never another folder', () => {
  const { document, calls, fv } = mount();
  const dialog = open(document, 0);
  // The host has already dropped Alpha while its editor was open.
  fv.list = fv.list.filter((f) => f.id !== 'a');
  buttonNamed(dialog, 'Stop sharing').onclick();
  assert.deepEqual(calls, [{ act: 'remove', id: 'a' }]);
  assert.equal(currentDialog(document), null);
  assert.equal(document.activeElement, document.body, 'focus falls to the body');
  assert.equal(document.focusAttempts.length, 0, 'nothing was focused, and no stale or other folder was tried');
});

test('the editor still refuses Save with no paired device and keeps the Stop button off a new share', () => {
  const { document, drive, fv, calls, state } = mount();
  fv.devices = [];
  const dialog = open(document, 0);
  assert.equal(buttonNamed(dialog, 'Save').disabled, true);
  assert.ok(buttonNamed(dialog, 'Stop sharing'), 'an existing folder can be stopped');
  assert.ok(collect(dialog).some((n) => n.tag === 'div' && n.textContent === 'No paired devices'));
  buttonNamed(dialog, 'Cancel').onclick();
  assert.equal(calls.length, 0);

  // A folder shared from the file manager has no id: Share, never Stop, and it sends folderShare.
  document.focusAttempts.length = 0;
  fv.devices = devices;
  fv.sheet = { path: '/Users/me/New', name: 'New' };
  drive.update(state);
  const sheet = currentDialog(document);
  assert.ok(sheet && sheet.open, 'the share sheet is open');
  assert.equal(buttonNamed(sheet, 'Stop sharing'), null);
  buttonNamed(sheet, 'Share').onclick();
  assert.equal(calls[0].act, 'share');
  assert.equal(calls[0].v.path, '/Users/me/New');
  assert.equal(document.focusAttempts.length, 0, 'a new share has no folder Edit button to focus');
});

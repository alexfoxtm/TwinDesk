// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The shared-folder editor (shared/ui-drive.js): the native dialog is named by its heading (and
// nothing inside it is a second dialog), and closing it (Escape, Cancel, Save, Stop) returns focus
// to the same folder's rebuilt Edit button, across the host's next redraw too, and only when the
// editor had focus; a control the person moved to is never robbed of it. Each host snapshot is a
// new object, as the app sends it.
// Run: ~/orca/tmp/node-22.24.0/bin/node shared/test/ui-drive.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../ui-drive.js'), 'utf8');

// A small DOM: enough for the card. A dialog remembers what was focused when it opened, and close()
// puts focus back there only while that node is still in the document, as a browser does. Taking a
// node out of the document drops focus to the body, as a browser does too.
function makeDocument() {
  const document = { activeElement: null, body: null, focusAttempts: [] };
  const dropFocus = (node) => {
    if (document.activeElement && node.contains(document.activeElement)) document.activeElement = document.body;
  };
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
        for (const child of this.children) { dropFocus(child); child.parent = null; }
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
        dropFocus(this);
        const i = this.parent.children.indexOf(this);
        if (i >= 0) this.parent.children.splice(i, 1);
        this.parent = null;
      },
      contains(other) {
        for (let n = other; n; n = n.parent) if (n === this) return true;
        return false;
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
      get isConnected() {
        let n = this;
        while (n.parent) n = n.parent;
        return n === document.body;
      },
      focus() {
        document.focusAttempts.push(this);
        if (this.isConnected) document.activeElement = this;
      },
      showModal() { this.open = true; this.returnTo = document.activeElement; this.focus(); },
      close() {
        this.open = false;
        document.activeElement = this.returnTo && this.returnTo.isConnected ? this.returnTo : document.body;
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
  let fv = {
    list: [
      { id: 'a', path: '/Users/me/Alpha', name: 'Alpha', devices: ['d1'], connected: true },
      { id: 'b', path: '/Users/me/Beta', name: 'Beta', devices: 'all', connected: true },
    ],
    offers: [],
    devices,
    max: 10,
    sheet: null,
  };
  let state = {
    drive: { on: true, folder: '/Users/me/Drive', custom: false, connected: true, files: 1, bytes: 1000, state: 'ready' },
    folders: fv,
  };
  drive.update(state);
  return {
    document,
    drive,
    calls,
    view: () => fv,
    // The app sends a whole new snapshot object each time; nothing here edits one in place.
    push(patch = {}) {
      fv = { ...fv, ...patch };
      state = { ...state, folders: fv };
      drive.update(state);
    },
  };
}

function collect(node, found = []) {
  if (!node || typeof node !== 'object') return found;
  found.push(node);
  for (const child of node.children || []) collect(child, found);
  return found;
}

// Values cross the vm boundary, so compare their content, not their realm's prototypes.
const plain = (v) => JSON.parse(JSON.stringify(v));
const classesOf = (node) => String(node.className || '').split(/\s+/).filter(Boolean);
const editButtons = (document) => collect(document.body)
  .filter((n) => n.tag === 'button' && n.textContent === 'Edit');
const currentDialog = (document) => document.body.children.find((n) => n.tag === 'dialog') || null;
const buttonNamed = (root, name) => collect(root).find((n) => n.tag === 'button' && n.textContent === name) || null;
const sheetPanel = (dialog) => collect(dialog).find((n) => classesOf(n).includes('sf-sheet')) || null;

// The Edit button inside the list item that names this folder.
function editButtonFor(document, name) {
  const item = collect(document.body).find((n) => classesOf(n).includes('sf-item')
    && collect(n).some((c) => c.textContent === name));
  return item ? buttonNamed(item, 'Edit') : null;
}

function assertFocusOn(document, name) {
  const edit = editButtonFor(document, name);
  assert.ok(edit, `${name}'s Edit button exists`);
  assert.equal(document.activeElement, edit, `focus is on ${name}'s Edit button`);
}

function open(document, index) {
  const btn = editButtons(document)[index];
  assert.ok(btn, `Edit button ${index} exists`);
  document.activeElement = btn; // a click focuses the button
  btn.onclick();
  const dialog = currentDialog(document);
  assert.ok(dialog && dialog.open, 'the editor dialog is open');
  document.focusAttempts.length = 0; // only what closing does is asserted
  return dialog;
}

test('the native dialog is named by its heading, and nothing inside it is a second dialog', () => {
  const { document } = mount();
  const dialog = open(document, 0);
  const panel = sheetPanel(dialog);
  const heading = collect(dialog).find((n) => n.tag === 'h2');
  assert.equal(dialog.tag, 'dialog', 'the browser dialog is the dialog');
  assert.ok(panel, 'the sheet panel exists');
  assert.ok(heading && heading.id, 'the heading has an id');
  assert.equal(heading.textContent, 'Share “Alpha” with');
  assert.equal(dialog.attrs['aria-labelledby'], heading.id, 'the native dialog takes the heading as its name');
  assert.equal(panel.attrs.role, undefined, 'the panel inside is not a second dialog');
  assert.equal(collect(dialog).filter((n) => n.attrs.role === 'dialog').length, 0);
});

test('Escape returns focus to the same folder\'s Edit button after the list is redrawn', () => {
  const { document, calls } = mount();
  // The second folder, so a fallback to the first Edit button is caught.
  const dialog = open(document, 1);
  dialog.dispatch('cancel', { preventDefault() {} });
  assert.equal(currentDialog(document), null);
  assertFocusOn(document, 'Beta');
  assert.deepEqual(plain(calls), [], 'Escape sends nothing');
});

test('Cancel sends nothing and returns focus to the same folder\'s Edit button', () => {
  const { document, calls } = mount();
  const dialog = open(document, 0);
  buttonNamed(dialog, 'Cancel').onclick();
  assert.deepEqual(plain(calls), [], 'Cancel sends nothing');
  assert.equal(currentDialog(document), null);
  assertFocusOn(document, 'Alpha');
});

test('Save sends only {id, devices}, and focus survives the host\'s changed-device redraw', () => {
  const { document, calls, push, view } = mount();
  const dialog = open(document, 1);
  buttonNamed(dialog, 'Save').onclick();
  assert.deepEqual(plain(calls), [{ act: 'devices', v: { id: 'b', devices: 'all' } }]);
  assert.equal(currentDialog(document), null);
  assertFocusOn(document, 'Beta');
  // The host applies it and sends a new snapshot: same folder, different devices.
  push({ list: view().list.map((f) => (f.id === 'b' ? { ...f, devices: ['d1'] } : f)) });
  assertFocusOn(document, 'Beta');
});

test('focus moved to another folder\'s Edit button follows that folder across the next redraw', () => {
  const { document, push, view } = mount();
  const dialog = open(document, 0);
  buttonNamed(dialog, 'Cancel').onclick(); // focus goes back to Alpha's Edit
  assertFocusOn(document, 'Alpha');
  document.focusAttempts.length = 0;
  document.activeElement = editButtonFor(document, 'Beta'); // the person tabs on to Beta
  push({ list: view().list.map((f) => (f.id === 'b' ? { ...f, connected: false } : f)) });
  assert.equal(document.focusAttempts.length, 1, 'one focus, on Beta');
  assertFocusOn(document, 'Beta');
  // A later redraw still follows the person, now anchored on Beta.
  document.focusAttempts.length = 0;
  push({ list: view().list.map((f) => (f.id === 'b' ? { ...f, connected: true } : f)) });
  assertFocusOn(document, 'Beta');
  // If the host drops Beta, nothing else takes its place, and a later redraw stays quiet.
  document.focusAttempts.length = 0;
  push({ list: view().list.filter((f) => f.id !== 'b') });
  assert.equal(document.activeElement, document.body, 'a folder that is gone leaves focus on the body');
  assert.equal(document.focusAttempts.length, 0, 'never another folder\'s button');
  document.focusAttempts.length = 0;
  push({ list: view().list.map((f) => (f.id === 'a' ? { ...f, connected: false } : f)) });
  assert.equal(document.focusAttempts.length, 0, 'the cleared anchor is not restored later');
});

test('a tick keeps its checkbox node, so Escape still returns focus to the folder\'s Edit button', () => {
  const { document } = mount();
  const dialog = open(document, 0); // Alpha has one device selected
  const tick = collect(dialog).find((n) => n.tag === 'input' && n.attrs['aria-label'] === 'Mac');
  assert.ok(tick, 'the Mac tick exists');
  document.activeElement = tick; // the person ticks it
  tick.checked = false;
  tick.onchange();
  assert.equal(collect(dialog).includes(tick), true, 'the same checkbox node is still in the dialog');
  assert.equal(document.activeElement, tick, 'the tick keeps focus');
  assert.equal(buttonNamed(dialog, 'Save').disabled, true, 'the last device off disables Save');
  tick.checked = true;
  tick.onchange();
  assert.equal(buttonNamed(dialog, 'Save').disabled, false, 'a device on enables Save');
  dialog.dispatch('cancel', { preventDefault() {} });
  assertFocusOn(document, 'Alpha');
});

test('Stop sends the id; a folder the host dropped is not brought back, and focus goes nowhere', () => {
  const { document, calls, push, view } = mount();
  const dialog = open(document, 0);
  // The host has already dropped Alpha while its editor was open; same devices, new snapshot.
  push({ list: view().list.filter((f) => f.id !== 'a') });
  buttonNamed(dialog, 'Stop sharing').onclick();
  assert.deepEqual(plain(calls), [{ act: 'remove', id: 'a' }]);
  assert.equal(currentDialog(document), null);
  assert.equal(collect(document.body).some((n) => n.textContent === 'Alpha'), false, 'Alpha is not drawn again');
  assert.equal(editButtons(document).length, 1, 'only Beta has an Edit button');
  assert.equal(document.activeElement, document.body, 'focus falls to the body');
  assert.equal(document.focusAttempts.length, 0, 'nothing was focused, and no stale or other folder was tried');
});

test('closing an editor whose focus has left takes none', () => {
  const { document } = mount();
  const dialog = open(document, 0);
  document.activeElement = document.body; // focus left the dialog before it closed
  dialog.dispatch('click', { target: dialog }); // the backdrop
  assert.equal(currentDialog(document), null);
  assert.equal(document.focusAttempts.length, 0, 'no focus was taken from elsewhere');
  assert.equal(document.activeElement, document.body);
});

test('the editor still refuses Save with no paired device and keeps the Stop button off a new share', () => {
  const { document, push, calls } = mount();
  push({ devices: [] });
  const dialog = open(document, 0);
  assert.equal(buttonNamed(dialog, 'Save').disabled, true);
  assert.ok(buttonNamed(dialog, 'Stop sharing'), 'an existing folder can be stopped');
  assert.ok(collect(dialog).some((n) => n.tag === 'div' && n.textContent === 'No paired devices'));
  buttonNamed(dialog, 'Cancel').onclick();
  assert.deepEqual(plain(calls), []);

  // A folder shared from the file manager has no id: Share, never Stop, and it sends folderShare alone.
  document.focusAttempts.length = 0;
  push({ devices, sheet: { path: '/Users/me/New', name: 'New' } });
  const sheet = currentDialog(document);
  assert.ok(sheet && sheet.open, 'the share sheet is open');
  assert.equal(buttonNamed(sheet, 'Stop sharing'), null);
  buttonNamed(sheet, 'Share').onclick();
  assert.deepEqual(plain(calls), [{ act: 'share', v: { path: '/Users/me/New', devices: 'all' } }], 'folderShare alone, no folderSheet');
  assert.equal(document.focusAttempts.filter((n) => n.textContent === 'Edit').length, 0, 'a new share has no folder Edit button to focus');
});

test('a sheet dismissed with Escape is cancelled; it does not send the share', () => {
  const { document, push, calls } = mount();
  push({ sheet: { path: '/Users/me/New', name: 'New' } });
  const sheet = currentDialog(document);
  assert.ok(sheet && sheet.open, 'the share sheet is open');
  sheet.dispatch('cancel', { preventDefault() {} });
  assert.deepEqual(plain(calls), [{ act: 'sheet', v: null }], 'cancellation only');
  assert.equal(currentDialog(document), null);
});

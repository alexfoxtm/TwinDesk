// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Search: Escape and ⌘K close it without a pointer, and focus returns to the control that
// opened it. When that control was replaced while search was open, focus goes to the Search
// button instead of being lost on the page body. Direct and Mesh load the same shared files.
// Run: node shared/test/search-dismiss.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '../..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'shared/ui-search.js'), 'utf8');

// The two Mac windows: Direct (mac/control.html) and Multi-device (mac/mesh/control.html).
const MODES = {
  direct: ['connection', 'general'],
  mesh: ['overview', 'general', 'multi'],
};

// A small DOM good enough for the search dialog. A node is connected while its parent chain
// reaches the body, focus() only moves on a connected, enabled node that CSS does not hide,
// and removing the focused element leaves focus on the body, as a browser does.
function harness(mode) {
  const doc = { activeElement: null, body: null };
  // A browser refuses focus() to a control, or one under an ancestor, with display: none,
  // even when no hidden attribute is set. closest('[hidden], [inert]') cannot see that.
  const cssHidden = (node) => {
    for (let n = node; n; n = n.parent) if (n.style && n.style.display === 'none') return true;
    return false;
  };
  const el = (tag, props = {}, children = []) => {
    const node = {
      tag, parent: null, children: [], attrs: {}, listeners: {}, dataset: {}, style: {},
      hidden: false, disabled: false, textContent: '', value: '',
      classList: { add() {}, remove() {}, toggle() {} },
      get isConnected() {
        for (let n = this; n; n = n.parent) if (n === doc.body) return true;
        return false;
      },
      setAttribute(key, value) { this.attrs[key] = value; },
      removeAttribute(key) { delete this.attrs[key]; },
      addEventListener(type, fn) { this.listeners[type] = fn; },
      append(...nodes) { for (const n of nodes) { n.parent = this; this.children.push(n); } },
      replaceChildren(...nodes) { this.children = []; this.append(...nodes); },
      contains(other) {
        for (let n = other; n; n = n.parent) if (n === this) return true;
        return false;
      },
      remove() {
        const hadFocus = this.contains(doc.activeElement);
        if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
        if (hadFocus) doc.activeElement = doc.body;
      },
      focus() { if (this.isConnected && !this.disabled && !cssHidden(this)) doc.activeElement = this; },
      select() {},
      scrollIntoView() {},
      closest() { return null; },
      querySelector() { return null; },
    };
    for (const [k, v] of Object.entries(props)) {
      if (k === 'attrs') for (const [a, av] of Object.entries(v)) node.setAttribute(a, av);
      else node[k] = v;
    }
    for (const c of [].concat(children)) if (c != null && c !== false) node.append(c);
    return node;
  };

  doc.body = el('body');
  const command = el('button', { class: 'au-command' });
  doc.body.append(command);
  const navItems = MODES[mode].map((base) => {
    const item = el('button', { class: 'nav-item', dataset: { base } });
    item.querySelector = (sel) => (sel === '.label' ? { textContent: base } : null);
    return item;
  });
  for (const item of navItems) doc.body.append(item);
  const trigger = el('button', { class: 'nav-item', dataset: { base: 'general' } });
  doc.body.append(trigger);
  doc.activeElement = trigger;
  doc.getElementById = (id) => (id === 'pages' ? { hidden: false } : null);
  doc.querySelectorAll = (sel) => (sel.startsWith('#nav') ? navItems : []);
  doc.querySelector = (sel) => (sel === '.au-command' ? command : null);

  const went = [];
  const UI = {
    tabs: MODES[mode].map((id) => ({ id })), baseOf: (d) => d.id, pageEl: () => null,
    el, icon: () => el('i'), go: (id) => went.push(id),
  };
  let shortcut = null;
  vm.runInNewContext(SOURCE, {
    UI,
    I18n: { t: (s) => s },
    document: doc,
    navigator: { platform: 'MacIntel' },
    setTimeout: (fn) => fn(),
    window: {
      TDSearch: { forApp: () => [], match: () => [] },
      addEventListener(type, fn) { if (type === 'keydown') shortcut = fn; },
      matchMedia: () => ({ matches: true }),
    },
  });
  const overlayOf = () => doc.body.children.find((n) => n.class === 'arrange-overlay search-overlay');
  const inputOf = () => {
    const overlay = overlayOf();
    const pop = overlay.children[0];
    return pop.children.at(-1).children.at(-1); // bar > input
  };
  return {
    doc, trigger, command, went, el,
    open: () => UI.search(),
    overlayOf, inputOf,
    escape: () => inputOf().listeners.keydown({ key: 'Escape', isComposing: false, preventDefault() {}, stopPropagation() {} }),
    shortcut: () => shortcut({ key: 'k', metaKey: true, repeat: false, altKey: false, shiftKey: false, preventDefault() {} }),
  };
}

// Both Mac windows load the search before the shell that adds its button.
for (const file of ['mac/control.html', 'mac/mesh/control.html']) {
  test(`${file} loads search and the shell`, () => {
    const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.match(html, /<script src="\.\.\/shared\/ui-search\.js"><\/script>/);
    assert.match(html, /<script src="\.\.\/shared\/aurora-shell\.js"><\/script>/);
  });
}

for (const mode of Object.keys(MODES)) {
  test(`${mode}: Escape closes search and returns focus to its control`, () => {
    const h = harness(mode);
    h.open();
    assert.equal(h.doc.activeElement, h.inputOf(), 'the input takes focus');
    h.escape();
    assert.equal(h.overlayOf(), undefined, 'the dialog is closed');
    assert.equal(h.doc.activeElement, h.trigger, 'focus is back on the control that opened search');
  });

  test(`${mode}: ⌘K closes search and returns focus to its control`, () => {
    const h = harness(mode);
    h.open();
    h.shortcut();
    assert.equal(h.overlayOf(), undefined, 'the dialog is closed');
    assert.equal(h.doc.activeElement, h.trigger, 'focus is back on the control that opened search');
  });

  test(`${mode}: a replaced control hands focus to Search, never the body`, () => {
    const h = harness(mode);
    h.open();
    h.trigger.remove(); // a state render replaced the control while the dialog was open
    h.escape();
    assert.equal(h.overlayOf(), undefined, 'the dialog is closed');
    assert.notEqual(h.doc.activeElement, h.doc.body, 'focus is not lost on the body');
    assert.equal(h.doc.activeElement, h.command, 'focus goes to the Search button');
  });

  test(`${mode}: a control hidden by CSS hands focus to Search, never the body`, () => {
    const h = harness(mode);
    h.open();
    h.trigger.style.display = 'none'; // CSS only: no hidden attribute, so closest() sees nothing
    h.escape();
    assert.equal(h.overlayOf(), undefined, 'the dialog is closed');
    assert.ok(h.doc.activeElement === h.command, 'focus goes to the Search button');
  });

  test(`${mode}: a control under an ancestor hidden by CSS hands focus to Search, never the body`, () => {
    const h = harness(mode);
    const wrap = h.el('div');
    h.doc.body.append(wrap);
    wrap.append(h.trigger);
    h.open();
    wrap.style.display = 'none'; // CSS only: no hidden attribute on the ancestor
    h.escape();
    assert.equal(h.overlayOf(), undefined, 'the dialog is closed');
    assert.ok(h.doc.activeElement === h.command, 'focus goes to the Search button');
  });
}

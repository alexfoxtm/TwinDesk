// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Sharing › File Shelf's tab (shared/ui-shelf.js) on the Mac: the shelf it opens is one
// read-only list of files already received (mac/file-shelf.js), so the tab must offer one open
// action, and its steps must not promise a holding shelf, a pointer-positioned window or a
// share corner that the Mac shelf does not have.
// Run: node shared/test/ui-shelf-tab.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(require.resolve('../ui-shelf.js'), 'utf8');

function node(tag) {
  const classes = new Set();
  const n = {
    tag,
    children: [],
    attrs: {},
    dataset: {},
    textContent: '',
    hidden: false,
    checked: false,
    disabled: false,
    classList: {
      add(...cs) { for (const c of cs) if (c) classes.add(c); },
      remove(...cs) { for (const c of cs) classes.delete(c); },
      toggle(c, force) { const on = force === undefined ? !classes.has(c) : !!force; if (on) classes.add(c); else classes.delete(c); return on; },
      contains(c) { return classes.has(c); },
    },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k]; },
    append(...kids) { for (const k of kids) if (k != null && k !== false) this.children.push(k); },
    replaceChildren(...kids) { this.children = kids; },
    querySelectorAll() { return []; },
  };
  return n;
}

function mount() {
  const buttons = [];
  const switches = [];
  const steps = [];
  const shelf = [];
  const saved = [];

  const UI = {
    el(tag, props = {}, kids = []) {
      const n = node(tag);
      for (const [k, v] of Object.entries(props)) {
        if (k === 'class') n.classList.add(...String(v).split(/\s+/).filter(Boolean));
        else if (k === 'text') n.textContent = v;
        else if (k === 'attrs') n.attrs = { ...v };
        else n[k] = v;
      }
      n.append(...[].concat(kids));
      if (tag === 'li') steps.push(n);
      return n;
    },
    switch(onChange) {
      const el = node('input');
      el.onchange = () => onChange(el.checked);
      const control = { el, set: (v) => { el.checked = !!v; } };
      switches.push(control);
      return control;
    },
    button(label, onClick) {
      const el = node('button');
      el.textContent = label;
      el.onclick = onClick;
      buttons.push(el);
      return el;
    },
    row(label, hint, controls = []) {
      const row = node('div');
      row.label = node('span'); row.label.textContent = label;
      row.hint = node('span'); row.hint.textContent = hint;
      row.append(node('div'), node('div'));
      row.children[1].append(...[].concat(controls).map((c) => (c && c.el) || c));
      return row;
    },
    card(title, rows) {
      const wrap = node('div');
      wrap.card = node('div');
      wrap.card.append(...rows);
      return wrap;
    },
  };

  const context = vm.createContext({
    UI,
    I18n: { t: (key) => key },
    document: { createElementNS: (_, tag) => node(tag) },
    window: {},
  });
  vm.runInContext(source, context);

  const api = {
    showFileShelf(...args) { shelf.push(args); },
    setFiles(partial) { saved.push(partial); },
  };
  const tab = UI.shelfTab(api);
  return { tab, buttons, switches, steps, shelf, saved };
}

test('the tab has one open action, and it opens the Mac shelf', () => {
  const { buttons, shelf } = mount();
  assert.equal(buttons.length, 1, 'one action, not two buttons that open the same window');
  buttons[0].onclick();
  assert.equal(shelf.length, 1);
});

test('the steps describe what the Mac shelf does, not the retired holding shelf', () => {
  const { steps } = mount();
  assert.equal(steps.length, 4);
  const retired = /under the pointer|Drop files on it|Right-click|share corner/i;
  for (const step of steps) {
    assert.ok(step.textContent.trim(), 'a step has its text');
    assert.doesNotMatch(step.textContent, retired, `${step.textContent} promises something the Mac shelf does not do`);
  }
});

test('Shake to open still reads and writes the setting', () => {
  const { tab, switches, saved } = mount();
  assert.equal(switches.length, 1);
  const [shake] = switches;
  shake.el.checked = true;
  shake.el.onchange();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].shelf, true);
  tab.update({ files: { shelf: true } });
  assert.equal(shake.el.checked, true);
  tab.update({ files: {} });
  assert.equal(shake.el.checked, false);
});

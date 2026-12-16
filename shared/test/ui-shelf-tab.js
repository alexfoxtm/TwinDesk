// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Sharing › File Shelf's tab (shared/ui-shelf.js) on the Mac: the shelf it opens is one
// read-only list of files already received (mac/file-shelf.js), so the tab must offer one open
// action, its steps must not promise a holding shelf, a pointer-positioned window or a share
// corner that the Mac shelf does not have, and its drawing must show the shelf it really is
// (received rows, a file dragged out, the right-edge mark) as one static picture.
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

// mac/file-shelf-receipts.js pins the latest backed-up photo first whatever its time, and alone it
// does not leave the edge mark (a photo row counts only when it was also received). But the tab is
// shared by Direct and Mesh, and only Direct supplies a photo (mac/main.js; mac/mesh/main.js does
// not), so the steps say only what both shelves do: the order belongs to the received files, the
// photo row stays Direct's own, and the mark is for a received file.
test('the steps qualify the order and the edge mark to received files, and promise no photo', () => {
  const { steps } = mount();
  const order = steps.find((s) => /newest first/i.test(s.textContent));
  assert.ok(order, 'a step gives the order');
  assert.match(order.textContent, /received files/i, 'the order is the received files');
  assert.equal(order.textContent, 'It lists received files newest first', 'the shared step is mode-neutral');
  assert.doesNotMatch(order.textContent, /photo/i, 'no photo: Mesh has no photo row, so the shared step cannot promise one');
  const mark = steps.find((s) => /right edge/i.test(s.textContent));
  assert.ok(mark, 'a step gives the mark');
  assert.match(mark.textContent, /received file/i, 'the mark is for a received file');
  assert.doesNotMatch(mark.textContent, /holds something/i, 'not for anything the shelf shows');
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

function walk(n, out = []) {
  out.push(n);
  for (const kid of n.children || []) if (kid && typeof kid === 'object') walk(kid, out);
  return out;
}

function hasClass(n, name) {
  return (n.attrs?.class || '').split(/\s+/).includes(name) || !!n.classList?.contains(name);
}

function drawingOf(tab) {
  const roots = [tab.card, tab.card.card].filter(Boolean);
  const root = roots.flatMap((r) => walk(r)).find((n) => n.tag === 'svg' && hasClass(n, 'shelf-demo'));
  assert.ok(root, 'the tab draws the shelf');
  return root;
}

// The smallest box a node claims, from its own rect/line/translate attributes. The drawing is a
// fixed illustration, so this measures the real shapes instead of a copy of them.
function bounds(n) {
  const a = n.attrs || {};
  if (n.tag === 'rect') return { x: +a.x, y: +a.y, right: +a.x + +a.width, bottom: +a.y + +a.height };
  if (n.tag === 'line') return { x: Math.min(+a.x1, +a.x2), y: Math.min(+a.y1, +a.y2), right: Math.max(+a.x1, +a.x2), bottom: Math.max(+a.y1, +a.y2) };
  const m = /^translate\(([\d.]+) ([\d.]+)\)$/.exec(a.transform || '');
  if (m) return { x: +m[1], y: +m[2], right: +m[1], bottom: +m[2], translate: true };
  return null;
}

test('the drawing shows received items, a drag out and the edge mark, not the retired shelf', () => {
  const root = drawingOf(mount().tab);
  assert.equal(root.attrs.viewBox, '0 0 320 170');
  assert.equal(root.attrs.role, 'img');
  const inside = walk(root);
  assert.ok(inside.filter((n) => hasClass(n, 'sh-item')).length >= 2, 'received items are listed');
  assert.ok(inside.some((n) => hasClass(n, 'sh-out')), 'a file is dragged out');
  assert.ok(inside.some((n) => hasClass(n, 'sh-cursor')), 'the pointer carries it');
  assert.ok(inside.some((n) => hasClass(n, 'sh-edge')), 'the right-edge mark is drawn');
  const retired = ['sh-corner', 'sh-share', 'sh-device', 'sh-dev1', 'sh-kept', 'sh-shelf', 'sh-drag'];
  for (const n of inside) {
    for (const name of retired) assert.ok(!hasClass(n, name), `the drawing still has ${name}`);
    assert.ok(!['animate', 'animateTransform', 'animateMotion', 'set'].includes(n.tag), `the drawing animates with <${n.tag}>`);
  }
});

test('the drawing is static in its stylesheets too', () => {
  const css = fs.readFileSync(require.resolve('../ui-shelf.css'), 'utf8');
  assert.doesNotMatch(css, /@keyframes\s+sh-/);
  assert.doesNotMatch(css, /\.shelf-demo[^{]*\{[^}]*\banimation\b/);
  const away = fs.readFileSync(require.resolve('../ui-away.css'), 'utf8');
  assert.doesNotMatch(away, /shelf-demo/);
});

test('every shape and label stays inside the frame, and each received row inside the shelf panel', () => {
  const root = drawingOf(mount().tab);
  const inside = walk(root);
  for (const n of inside) {
    const b = bounds(n);
    if (!b) continue;
    assert.ok(b.x >= 0 && b.y >= 0 && b.right <= 320 && b.bottom <= 170,
      `<${n.tag}> at ${b.x},${b.y}..${b.right},${b.bottom} leaves the 320x170 frame`);
  }
  const panel = { x: 166, y: 16, right: 293, bottom: 154 };
  const list = inside.find((n) => hasClass(n, 'sh-list'));
  assert.ok(list, 'the received list is grouped');
  for (const n of walk(list)) {
    const b = bounds(n);
    if (!b || b.translate) continue;
    assert.ok(b.x >= panel.x && b.y >= panel.y && b.right <= panel.right && b.bottom <= panel.bottom,
      `<${n.tag}> at ${b.x},${b.y}..${b.right},${b.bottom} leaves the shelf panel`);
  }
  const rows = walk(list).filter((n) => hasClass(n, 'sh-item')).map((n) => {
    const boxes = walk(n).map(bounds).filter(Boolean);
    return { top: Math.min(...boxes.map((b) => b.y)), bottom: Math.max(...boxes.map((b) => b.bottom)) };
  });
  assert.ok(rows.length >= 2);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i].top >= rows[i - 1].bottom, 'received rows do not overlap');
});

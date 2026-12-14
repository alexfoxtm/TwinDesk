// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Clipboard Recent: a double-click on a row's bubble copies that row again, by its history ID,
// exactly as its Copy button does; a double-click on a button or link inside it does not.
// Run: node shared/test/ui-feed-dblclick.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

const filename = require.resolve('../ui-feed.js');
const source = fs.readFileSync(filename, 'utf8');
const ClipAct = require('../clipact.js');

function el(tag, props = {}, children = []) {
  const node = {
    tag,
    children: [],
    attrs: {},
    style: { setProperty() {} },
    dataset: {},
    hidden: false,
    classList: { contains() { return false; }, add() {}, remove() {}, toggle() {} },
    scrollHeight: 0,
    scrollTop: 0,
    clientHeight: 0,
    offsetParent: null,
    textContent: '',
    getBoundingClientRect() { return { top: 0 }; },
    setAttribute(key, value) { this.attrs[key] = value; },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    addEventListener() {},
    remove() {},
    close() {},
    showModal() {},
    querySelector() { return null; },
    focus() {},
    setHint() {},
    scrollIntoView() {},
    closest() { return null; },
  };
  Object.assign(node, props);
  node.children = Array.isArray(children) ? children.filter(Boolean) : [];
  return node;
}

function bubblesOf(node, found = []) {
  if (!node || typeof node !== 'object') return found;
  if (typeof node.class === 'string' && node.class.split(/\s+/).includes('hub-bubble')) found.push(node);
  for (const child of node.children || []) bubblesOf(child, found);
  return found;
}

function mount() {
  const selection = { cleared: 0 };
  const UI = {
    el,
    api: { pinHistory() {}, clearHistory() {} },
    peer() { return { name: 'Phone' }; },
    button(text, onclick) { return el('button', { text, onclick }); },
    switch() { return { el: el('span'), set() {} }; },
    row() { return el('div'); },
    card(_title, children) { return el('section', {}, children); },
    gearButton() { return el('button'); },
  };
  const document = {
    activeElement: null,
    body: el('body'),
    querySelector() { return null; },
    createElementNS() {
      return { setAttribute() {}, append() {} };
    },
  };
  vm.runInNewContext(source, {
    UI,
    I18n: { t: (key) => key },
    document,
    window: {
      innerHeight: 800,
      addEventListener() {},
      getSelection: () => ({ removeAllRanges() { selection.cleared++; } }),
      ClipAct,
    },
    ClipAct,
    localStorage: { getItem() { return null; }, setItem() {} },
    setTimeout,
    requestAnimationFrame(fn) { fn(); },
  }, { filename });
  const body = el('section');
  const page = UI.feedPage(body, {
    kind: 'clip',
    feature: 'clipboard',
    pinClip: UI.api.pinHistory,
    flat: (s) => ({ out: !!(s.clipboard && s.clipboard.send), in: !!(s.clipboard && s.clipboard.receive) }),
    setFlat() {},
    shareLabel: 'Share',
    receiveLabel: 'Receive',
    settings: [],
  });
  return { body, render: page.render, api: UI.api, selection };
}

function painted(row) {
  const { body, render, api, selection } = mount();
  const copies = [];
  api.copyHistory = (request) => copies.push(structuredClone(request));
  render({ clipboard: { send: true, receive: true, pinLimitReached: false, history: [{ dir: 'in', at: 1, pinned: false, ...row }] } });
  return { bubble: bubblesOf(body).at(-1), copies, selection };
}

test('a double-click on a Recent bubble copies its row by history ID', () => {
  const { bubble, copies, selection } = painted({ text: 'one clip', historyId: 'clip-1' });
  assert.ok(bubble, 'the row paints a bubble');
  assert.equal(typeof bubble.ondblclick, 'function', 'the bubble takes a double-click');
  bubble.ondblclick({ target: el('div') });
  assert.deepEqual(copies, [{ id: 'clip-1' }]);
  assert.equal(selection.cleared, 1, 'the text selection is cleared before the copy');
});

test('a double-click on a button or a link inside the bubble does not copy', () => {
  const { bubble, copies } = painted({ text: 'one clip', historyId: 'clip-2' });
  const button = el('button');
  const link = el('a');
  bubble.ondblclick({ target: el('span', { closest: (sel) => (sel === 'button' ? button : null) }) });
  bubble.ondblclick({ target: el('span', { closest: (sel) => (sel === 'a' ? link : null) }) });
  assert.deepEqual(copies, []);
});

test('an image row without copy takes no double-click', () => {
  const { bubble } = painted({ historyId: 'clip-3', image: { thumb: 'data:', w: 2, h: 2 } });
  assert.ok(bubble, 'the row paints a bubble');
  assert.equal(bubble.ondblclick, undefined);
});

test('an image row that can be copied takes the double-click', () => {
  const { bubble, copies } = painted({ historyId: 'clip-4', image: { copy: true, w: 2, h: 2 } });
  bubble.ondblclick({ target: el('div') });
  assert.deepEqual(copies, [{ id: 'clip-4' }]);
});

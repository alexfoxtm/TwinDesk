// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Clipboard Recent: a new clip repaints the feed, and the keyboard stays on the same
// action (Copy, Open, Pin) of the same surviving item, found by its history ID and never
// by its text. Focus outside the feed is left alone.
// Run: node shared/test/ui-feed-focus.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

const filename = require.resolve('../ui-feed.js');
const source = fs.readFileSync(filename, 'utf8');
const ClipAct = require('../clipact.js');

function mount() {
  const state = { focused: [] };
  const contains = (node, other) => {
    if (node === other) return true;
    for (const child of (node && node.children) || []) if (contains(child, other)) return true;
    return false;
  };
  const el = (tag, props = {}, children = []) => {
    const node = {
      tag,
      children: [],
      attrs: {},
      dataset: {},
      style: { setProperty() {} },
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
      querySelector(selector) {
        const m = /^\[data-clip-pin="(.*)"\]$/.exec(selector);
        if (!m) return null;
        const walk = (n) => {
          if (n.dataset && n.dataset.clipPin === m[1]) return n;
          for (const child of n.children || []) { const hit = walk(child); if (hit) return hit; }
          return null;
        };
        return walk(this);
      },
      setHint() {},
      closest() { return null; },
      contains(other) { return contains(this, other); },
      focus(opts) { state.focused.push({ node: this, opts }); document.activeElement = this; },
    };
    Object.assign(node, props);
    node.children = Array.isArray(children) ? children.filter(Boolean) : [];
    return node;
  };
  const document = {
    activeElement: null,
    body: el('body'),
    querySelector() { return null; },
    createElementNS() { return { setAttribute() {}, append() {} }; },
  };
  const UI = {
    el,
    api: { pinHistory() {}, clearHistory() {}, openClip() {} },
    peer() { return { name: 'Phone' }; },
    button(text, onclick) { return el('button', { text, onclick }); },
    switch() { return { el: el('span'), set() {} }; },
    row() { return el('div'); },
    card(_title, children) { return el('section', {}, children); },
    gearButton() { return el('button'); },
  };
  vm.runInNewContext(source, {
    UI,
    I18n: { t: (key) => key },
    document,
    window: { innerHeight: 800, addEventListener() {}, ClipAct },
    ClipAct,
    localStorage: { getItem() { return null; }, setItem() {} },
    setTimeout,
    requestAnimationFrame(fn) { fn(); },
  }, { filename });
  const page = (body) => UI.feedPage(body, {
    kind: 'clip',
    feature: 'clipboard',
    pinClip: UI.api.pinHistory,
    flat: () => ({ out: true, in: true }),
    setFlat() {},
    shareLabel: 'Share',
    receiveLabel: 'Receive',
    settings: [],
  });
  const body = el('section');
  return { body, render: page(body).render, document, state, UI, page };
}

function bubblesOf(node, found = []) {
  if (!node || typeof node !== 'object') return found;
  if (typeof node.class === 'string' && node.class.split(/\s+/).includes('hub-bubble')) found.push(node);
  for (const child of node.children || []) bubblesOf(child, found);
  return found;
}

// The action buttons of the nth bubble, oldest first.
function actionsOf(body, n = 0) {
  return bubblesOf(body)[n].children.at(-1).children;
}

const row = (historyId, text, extra = {}) => ({ historyId, at: 1, dir: 'in', pinned: false, text, ...extra });

test('a new clip keeps the keyboard on the same Copy button of the same item', () => {
  const { body, render, document, state } = mount();
  render({ clipboard: { pinLimitReached: false, history: [row('a', 'one clip')] } });
  const before = actionsOf(body).find((b) => b.title === 'Copy');
  before.focus({ preventScroll: true });
  state.focused.length = 0;
  render({ clipboard: { pinLimitReached: false, history: [row('c', 'new clip'), row('a', 'one clip')] } });
  assert.equal(state.focused.length, 1, 'focus is restored exactly once');
  const { node, opts } = state.focused[0];
  assert.equal(opts && opts.preventScroll, true);
  assert.notEqual(node, before, 'the repaint builds a new node');
  assert.equal(node.dataset.clipItem, 'a');
  assert.equal(node.dataset.clipAct, 'copy');
  assert.equal(document.activeElement, node);
});

test('a new clip keeps the keyboard on the same Open button of the same item', () => {
  const { body, render, state } = mount();
  const link = 'https://example.invalid/';
  render({ clipboard: { history: [row('b', link)] } });
  const before = actionsOf(body).find((b) => b.title === 'Open');
  assert.ok(before, 'a whole link paints Open');
  before.focus({ preventScroll: true });
  state.focused.length = 0;
  render({ clipboard: { history: [row('c', 'new clip'), row('b', link)] } });
  assert.equal(state.focused.length, 1);
  assert.equal(state.focused[0].node.dataset.clipItem, 'b');
  assert.equal(state.focused[0].node.dataset.clipAct, 'open');
  assert.equal(state.focused[0].opts && state.focused[0].opts.preventScroll, true);
});

test('a new clip keeps the keyboard on the same Pin button', () => {
  const { body, render, state } = mount();
  render({ clipboard: { pinLimitReached: false, history: [row('a', 'one clip')] } });
  const before = actionsOf(body).find((b) => b.text === 'Pin');
  before.focus({ preventScroll: true });
  state.focused.length = 0;
  render({ clipboard: { pinLimitReached: false, history: [row('c', 'new clip'), row('a', 'one clip')] } });
  assert.equal(state.focused.length, 1);
  assert.equal(state.focused[0].node.dataset.clipPin, 'a');
  assert.equal(state.focused[0].opts && state.focused[0].opts.preventScroll, true);
});

test('identical text is told apart by history ID, not by content', () => {
  const { body, render, state } = mount();
  render({ clipboard: { history: [row('a', 'same'), row('b', 'same')] } });
  // Oldest first after the reverse: b then a. Focus the second one.
  const before = actionsOf(body, 1).find((x) => x.title === 'Copy');
  before.focus({ preventScroll: true });
  state.focused.length = 0;
  render({ clipboard: { history: [row('c', 'same'), row('a', 'same'), row('b', 'same')] } });
  assert.equal(state.focused.length, 1);
  assert.equal(state.focused[0].node.dataset.clipItem, 'a', 'the focused item, not the first with that text');
});

test('a focused item that no longer survives is not replaced by another', () => {
  const { body, render, state } = mount();
  render({ clipboard: { history: [row('a', 'one clip')] } });
  actionsOf(body).find((b) => b.title === 'Copy').focus({ preventScroll: true });
  state.focused.length = 0;
  render({ clipboard: { history: [row('b', 'another clip')] } });
  assert.equal(state.focused.length, 0, 'a different item never takes the focus');
});

test('an action that no longer survives is not replaced by another action', () => {
  const { body, render, state } = mount();
  render({ clipboard: { history: [row('a', 'one clip')] } });
  actionsOf(body).find((b) => b.title === 'Copy').focus({ preventScroll: true });
  state.focused.length = 0;
  render({ clipboard: { history: [row('a', 'one clip', { truncated: true })] } });
  assert.equal(state.focused.length, 0, 'no Copy means no focus');
});

test('focus outside the feed is left alone', () => {
  const { render, document, state } = mount();
  const outside = { dataset: {}, children: [] };
  document.activeElement = outside;
  render({ clipboard: { history: [row('a', 'one clip')] } });
  render({ clipboard: { history: [row('c', 'new clip'), row('a', 'one clip')] } });
  assert.equal(state.focused.length, 0);
  assert.equal(document.activeElement, outside);
});

test('another feed repainting does not take the focus', () => {
  const { body, render, document, state, UI, page } = mount();
  render({ clipboard: { history: [row('a', 'one clip')] } });
  actionsOf(body).find((b) => b.title === 'Copy').focus({ preventScroll: true });
  state.focused.length = 0;
  const other = UI.el('section');
  page(other).render({ clipboard: { history: [row('a', 'one clip'), row('c', 'new clip')] } });
  assert.equal(state.focused.length, 0, 'the other feed finds no matching focus in its own bubbles');
  assert.ok(document.activeElement, 'the first feed keeps the focus');
});

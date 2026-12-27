// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Clipboard Recent paints one row. Run: node shared/test/ui-feed.js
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
    classList: { contains() { return false; }, add() {}, toggle() {} },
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
  return { body, render: page.render, api: UI.api, takesFrom: UI.takesFrom };
}

test('Receive files from follows the current matrix after changing a device switch', () => {
  const { takesFrom } = mount();
  const devices = [{ id: 'phone', in: true }, { id: 'tablet', in: true }];
  assert.equal(takesFrom(devices, true, 'all'), 'all');
  devices[0].in = false;
  assert.deepEqual(takesFrom(devices, true, 'all'), ['tablet']);
  devices[1].in = false;
  assert.deepEqual(takesFrom(devices, false, 'all'), []);
});

function paint(dir) {
  const { body, render } = mount();
  render({
    clipboard: {
      send: true,
      receive: true,
      pinLimitReached: false,
      history: [{
        dir,
        text: 'one clip',
        at: Date.UTC(2026, 11, 10, 17, 0, 0),
        historyId: 'clip-1',
        pinned: false,
      }],
    },
  });
  return bubblesOf(body);
}

test('one clipboard Recent row paints out for dir out and in for dir in', () => {
  const out = paint('out');
  assert.equal(out.length, 1);
  assert.equal(out[0].class, 'hub-bubble out');
  const incoming = paint('in');
  assert.equal(incoming.length, 1);
  assert.equal(incoming[0].class, 'hub-bubble in');
});

test('Recent refreshes Copy when completeness or identity changes and keeps Pin', () => {
  const { body, render, api } = mount();
  const copies = [];
  api.copyHistory = (request) => copies.push(structuredClone(request));
  for (const truncated of [false, true, false]) {
    render({ clipboard: { history: [{ historyId: 1, at: 1, text: 'preview', truncated }] } });
    const actions = bubblesOf(body)[0].children.at(-1).children;
    assert.equal(actions.some((a) => a.title === 'Copy'), !truncated);
    assert.ok(actions.some((a) => a.text === 'Pin'));
  }
  for (const historyId of [1, 2]) {
    render({ clipboard: { history: [{ historyId, at: 1, text: 'preview', truncated: false }] } });
    const actions = bubblesOf(body)[0].children.at(-1).children;
    actions.find((a) => a.title === 'Copy').onclick({ stopPropagation() {} });
  }
  assert.deepEqual(copies, [{ id: 1 }, { id: 2 }]);
});

test('Recent refreshes Open when identity changes and hides it for a clipped preview', () => {
  const { body, render, api } = mount();
  const opens = [];
  api.openClip = (request) => opens.push(structuredClone(request));
  for (const historyId of [1, 2]) {
    render({ clipboard: { history: [{ historyId, at: 1, text: 'https://example.invalid/', truncated: false }] } });
    const actions = bubblesOf(body)[0].children.at(-1).children;
    actions.find((a) => a.title === 'Open').onclick({ stopPropagation() {} });
  }
  assert.deepEqual(opens, [{ id: 1 }, { id: 2 }]);
  for (const row of [{ truncated: true }, { clipped: true }]) {
    render({ clipboard: { history: [{ historyId: 3, at: 1, text: 'https://example.invalid/', ...row }] } });
    const actions = bubblesOf(body)[0].children.at(-1).children;
    assert.equal(actions.some((a) => a.title === 'Open'), false);
  }
});

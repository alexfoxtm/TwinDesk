// TwinDesk — GPL-3.0, see LICENSE.
// The Mesh sidebar's Forget: one native control beside each device tile, one question for the whole
// group of saved pairings behind it, and nothing forgotten before the answer. Every forgetPeer here
// only records; no device, input, contact or real data is touched.
// Run with: node mac/mesh/test/forget.test.js
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const SidebarModel = require('../../../shared/sidebar-model');
const I18n = require('../../../shared/i18n').create('en');

// ---- a synthetic DOM: only the rules these controls rely on ----
class El {
  constructor(tag, props = {}, children = []) {
    this.tag = String(tag).toLowerCase();
    this.attrs = {};
    this.dataset = {};
    this.children = [];
    this.parentElement = null;
    this.listeners = {};
    this.text = '';
    this.class = '';
    this.hidden = false;
    this.disabled = false;
    this.style = { removeProperty() {} };
    this.focusCount = 0;
    for (const [key, value] of Object.entries(props)) {
      if (key === 'attrs') for (const [name, v] of Object.entries(value)) this.setAttribute(name, v);
      else this[key] = value;
    }
    const set = () => new Set(this.class.split(/\s+/).filter(Boolean));
    this.classList = {
      contains: (c) => set().has(c),
      add: (...cs) => { const s = set(); cs.forEach((c) => s.add(c)); this.class = [...s].join(' '); },
      remove: (...cs) => { const s = set(); cs.forEach((c) => s.delete(c)); this.class = [...s].join(' '); },
      toggle: (c, force) => {
        const on = force === undefined ? !set().has(c) : !!force;
        if (on) this.classList.add(c); else this.classList.remove(c);
        return on;
      },
    };
    this.append(...children);
  }
  get className() { return this.class; }
  set className(v) { this.class = v == null ? '' : String(v); }
  get textContent() { return this.text !== undefined ? this.text : this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); }
  set textContent(v) { this.text = v == null ? '' : String(v); this.children = []; }
  get tabIndex() {
    if (this.disabled) return -1;
    if (this.attrs.tabindex != null) return Number(this.attrs.tabindex);
    return this.tag === 'button' ? 0 : -1;
  }
  append(...children) {
    for (const child of children.filter(Boolean)) this.insertBefore(child, null);
  }
  insertBefore(child, before) {
    if (typeof child === 'string') child = { text: child, children: [], parentElement: this, matches: () => false };
    const siblings = child.parentElement?.children;
    if (siblings) siblings.splice(siblings.indexOf(child), 1);
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, child);
    child.parentElement = this;
  }
  replaceChildren(...children) {
    for (const child of this.children) if (child && typeof child === 'object') child.parentElement = null;
    this.children = [];
    this.append(...children);
  }
  remove() {
    const siblings = this.parentElement?.children;
    if (siblings) siblings.splice(siblings.indexOf(this), 1);
    this.parentElement = null;
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
    if (name === 'class') this.class = String(value);
  }
  getAttribute(name) { return this.attrs[name] ?? null; }
  matches(selector) {
    if (selector === '*') return true;
    const [tag, cls] = selector.split('.');
    if (tag && this.tag !== tag) return false;
    if (cls && !this.class.split(/\s+/).includes(cls)) return false;
    return true;
  }
  find(match) {
    if (match(this)) return this;
    for (const child of this.children) {
      if (typeof child === 'string') continue;
      const found = child.find?.(match);
      if (found) return found;
    }
  }
  querySelector(selector) { return this.find((n) => n !== this && n.matches(selector)) || null; }
  querySelectorAll(selector) {
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        if (typeof c === 'string') continue;
        if (c.matches(selector)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  contains(node) {
    for (let cur = node; cur; cur = cur.parentElement) if (cur === this) return true;
    return false;
  }
  focus(opts) {
    this.focusCount += 1;
    this.focusedWith = opts;
    if (this.doc) this.doc.activeElement = this;
  }
  click() { this.onclick?.({ stopPropagation() {}, preventDefault() {} }); }
  addEventListener() {}
}

// ---- the real sidebar renderer, in a vm with stubs ----
const flush = () => new Promise(setImmediate);
const offline = (id, name, extra = {}) => ({ id, name, os: 'mac', state: 'offline', connected: false, selected: false, via: [], ...extra });
const stateFor = (peers) => ({ client: null, peers, phone: { nearby: [], connected: null, info: {} }, mgr: { on: false } });

async function boot(initial) {
  const elements = new Map();
  const document = { activeElement: null, body: new El('body'), getElementById: (id) => {
    if (!elements.has(id)) { const e = new El('div', { id }); e.doc = document; elements.set(id, e); }
    return elements.get(id);
  } };
  document.body.doc = document;
  const forgotten = [];
  const failIds = new Set();
  const asks = [];
  const MeshIntro = {
    ask(copy, onOk, onNo) {
      const dialog = { copy, ok: onOk, yes: onOk, no: onNo, cancel: onNo };
      asks.push(dialog);
      return dialog;
    },
  };
  const requests = [], opened = [], timers = new Map(), errors = [];
  let publish, now = 0;
  const UI = {
    tabs: [],
    tab(def) { this.tabs.push(def); },
    el: (tag, props, children) => { const e = new El(tag, props, children); e.doc = document; return e; },
    navCustom: () => false,
    arrangeSort: (tabs) => tabs,
    arrangeHold() {},
    icon: () => new El('svg'),
    osIcon: () => new El('span'),
    osClass: () => 'pc',
    button: (text, onclick) => new El('button', { text, onclick }),
    row(text, hint, controls) {
      const label = new El('span', { text });
      const hintEl = new El('span', { text: hint });
      const row = new El('div', {}, [
        new El('div', { class: 'text' }, [label, hintEl]),
        new El('div', { class: 'controls' }, controls),
      ]);
      return Object.assign(row, { label, hint: hintEl, setHint: (value) => { hintEl.text = value; } });
    },
    card: (_title, children) => new El('div', {}, children),
    dir: (_name, children) => new El('div', {}, children),
    pair: (...children) => new El('div', {}, children),
    groupedSections: (groups) => new El('div', {}, groups.flatMap((group) => group.cards)),
    switch: () => ({ el: new El('span'), set() {} }),
    adbCard: () => ({ el: new El('div'), update() {} }),
    deviceParts: { syncPhoneAssets() {} },
    via: () => 'Wi-Fi',
    isPhone: (s) => s?.client?.os === 'android',
    names: () => ({}),
    look() {},
    setup: { render: () => false },
    WEB_KEEP: ['connection', 'general'],
    webDevOf: () => true,
    webTiles: () => {},
    api: {
      onState: (cb) => { publish = cb; },
      getState: async () => initial,
      setTab: (id) => opened.push(id),
      selectPeer: (id) => new Promise((resolve, reject) => requests.push({ id, resolve, reject })),
      connectPhone: () => {},
      forgetPeer: (id) => {
        forgotten.push(id);
        return failIds.has(id) ? Promise.reject(new Error('ipc failed')) : Promise.resolve(true);
      },
    },
  };
  const context = {
    UI, I18n, window: { UI, SidebarModel, I18n, MeshIntro, dispatchEvent() {}, addEventListener() {} },
    document,
    FeatureArt: { FREE: [], has: () => false }, PairPop: { attach() {} },
    console: { error: (...args) => errors.push(args) }, CustomEvent: class {},
    performance: { now: () => now },
    localStorage: { getItem: (key) => (key === 'td.sidebar.more' ? '1' : null), setItem() {} }, // the list expanded
    setInterval() {},
    setTimeout(fn, ms) { timers.set(fn, now + ms); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  };
  const load = (file) => runInNewContext(readFileSync(require.resolve(file), 'utf8'), context, { filename: file });
  load('../../../shared/ui-kinds.js');
  load('../ui-overview.js');
  load('../../../shared/ui-meshmgr.js');
  UI.tabs.find((def) => def.id === 'meshmgr').build = () => {};
  for (const def of [
    { id: 'overview', for: ['computer'] },
    { id: 'overview-tv', variantOf: 'overview', for: ['tv'] },
    { id: 'overview-android', variantOf: 'overview', for: ['android'] },
    { id: 'receive', for: ['computer'] }, { id: 'calls', for: ['android'] },
    { id: 'wd-overview', web: true }, { id: 'general', bottom: true },
  ]) UI.tab({ title: def.id, build: () => {}, ...def });
  load('../../../shared/ui-mesh-rest.js');
  load('../ui-start.js');
  await flush();
  const list = () => document.getElementById('phones');
  return {
    document, asks, forgotten, failIds, errors, publish,
    items: () => list().children.filter((n) => n.classList && n.classList.contains('phone-item')),
    item: (id) => list().children.find((n) => n.classList && n.classList.contains('phone-item') && n.dataset.id === id),
    tile: (id) => list().children.find((n) => n.dataset.id === id)?.querySelector('.phone-tile'),
    forget: (id) => list().children.find((n) => n.dataset.id === id)?.querySelector('.tile-forget'),
  };
}

test('one native Forget per device group: it asks once, names the device and the count, and forgets each id once', async () => {
  const shell = await boot(stateFor([offline('a', 'Office Mac'), offline('b', 'Office Mac'), { id: 'c', name: 'Phone', os: 'android', state: 'connected', connected: true, selected: true, via: [] }]));
  const items = shell.items();
  assert.equal(items.length, 2, 'the two stale pairings are one device');
  const office = shell.item('a');
  const tile = office.querySelector('.phone-tile');
  const forget = office.querySelector('.tile-forget');
  assert.ok(forget, 'the group has a Forget control');
  assert.equal(forget.tag, 'button', 'it is a native button');
  assert.equal(forget.parentElement, office, 'it is the tile’s sibling');
  assert.equal(tile.contains(forget), false, 'never inside the tile');
  assert.deepEqual(office.children, [tile, forget], 'DOM order: the tile, then its Forget');
  assert.equal(tile.querySelectorAll('*').some((n) => n.tag === 'button' || n.attrs.role === 'button'), false, 'no interactive control inside the tile');
  assert.equal(forget.getAttribute('aria-label'), 'Forget Office Mac');
  assert.equal(forget.getAttribute('aria-haspopup'), 'dialog');
  assert.equal(forget.tabIndex, 0, 'it is a tab stop');
  assert.equal(forget.onkeydown, undefined, 'no shortcut of its own');
  assert.equal(tile.onkeydown, undefined, 'none on the tile either');
  assert.equal(shell.item('c').querySelector('.tile-forget'), null, 'a connected device has no Forget');

  forget.click();
  assert.deepEqual(shell.forgotten, [], 'opening the question forgets nothing');
  assert.equal(shell.asks.length, 1);
  const ask = shell.asks[0];
  assert.equal(ask.copy.title, 'Forget Office Mac?');
  assert.equal(ask.copy.ok, 'Forget');
  assert.equal(ask.copy.danger, true);
  assert.deepEqual([...ask.copy.lines], [ // a fresh array: lines were built in the vm's realm
    '2 saved pairings for this device are removed.',
    'This removes the pairing on both devices. You’ll need a new pairing code to connect it again.',
  ]);
  forget.click();
  assert.equal(shell.asks.length, 1, 'one question at a time');
  ask.ok();
  await flush();
  assert.deepEqual(shell.forgotten, ['a', 'b'], 'each saved pairing once');
});

test('Cancel forgets nothing and puts focus back on the opener; the context menu asks too', async () => {
  const shell = await boot(stateFor([offline('a', 'Office Mac')]));
  const forget = shell.forget('a');
  forget.click();
  shell.asks[0].no();
  assert.deepEqual(shell.forgotten, []);
  assert.equal(shell.document.activeElement, forget, 'Cancel restores the opener');

  shell.tile('a').oncontextmenu({ preventDefault() {} });
  assert.equal(shell.asks.length, 2, 'the Menu key / right-click opens the same question');
  assert.deepEqual(shell.forgotten, [], 'and never forgets at once');
  shell.asks[1].ok();
  await flush();
  assert.deepEqual(shell.forgotten, ['a']);
});

test('waiting and a changed identity are still forgettable, as before', async () => {
  const shell = await boot(stateFor([
    { id: 'w', name: 'Waiting device', os: 'win', state: 'waiting', connected: false, selected: false, via: [] },
    { id: 'i', name: 'Identity device', os: 'win', state: 'identity_changed', connected: false, selected: false, via: [] },
  ]));
  assert.ok(shell.forget('w'), 'waiting keeps its Forget');
  assert.ok(shell.forget('i'), 'identity_changed keeps its Forget');
});

test('a failed Forget leaves the group and puts focus back on its control', async () => {
  const shell = await boot(stateFor([offline('a', 'Office Mac')]));
  shell.failIds.add('a');
  shell.forget('a').click();
  shell.asks[0].ok();
  await flush();
  assert.deepEqual(shell.forgotten, ['a']);
  assert.equal(shell.document.activeElement, shell.forget('a'), 'focus returns to the control');
  shell.forget('a').click();
  assert.equal(shell.asks.length, 2, 'the flow is not left pending');
});

test('the answer is re-checked: a group that changed or is no longer offline is not forgotten', async () => {
  const shell = await boot(stateFor([offline('a', 'Office Mac'), offline('b', 'Office Mac')]));
  shell.forget('a').click();
  shell.publish(stateFor([offline('a', 'Office Mac'), { ...offline('b', 'Office Mac'), state: 'connected', connected: true }]));
  shell.asks[0].ok();
  await flush();
  assert.deepEqual(shell.forgotten, [], 'the group is no longer the one the question named');
});

test('the question is a named dialog: Cancel first, a danger answer, Escape cancels, Tab stays inside', () => {
  const doc = {
    activeElement: null, listeners: {},
    body: null,
    createElement(tag) { const e = new El(tag); e.doc = doc; return e; },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn); },
  };
  doc.body = new El('body'); doc.body.doc = doc;
  const window = { I18n: { t: (key, vars) => I18n.t(key, vars) } };
  runInNewContext(readFileSync(require.resolve('../../../shared/mesh-intro.js'), 'utf8'), { window, document: doc, FeatureArt: {} });
  const key = (k, shift = false) => {
    const ev = { key: k, shiftKey: shift, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    for (const fn of [...(doc.listeners.keydown || [])]) fn(ev);
    return ev;
  };
  const seen = [];
  const ask = window.MeshIntro.ask({ title: 'Forget Office Mac?', lines: ['body'], ok: 'Forget', danger: true }, () => seen.push('yes'), () => seen.push('no'));
  assert.equal(ask.pop.getAttribute('role'), 'dialog');
  assert.equal(ask.pop.getAttribute('aria-modal'), 'true');
  assert.equal(ask.pop.getAttribute('aria-label'), 'Forget Office Mac?', 'the dialog has an accessible name');
  assert.match(ask.yes.class, /(^|\s)danger(\s|$)/);
  assert.match(ask.yes.class, /(^|\s)primary(\s|$)/);
  assert.equal(ask.no.focusCount, 1, 'Cancel has the focus first');
  assert.equal(ask.yes.focusCount, 0);
  key('Escape');
  assert.deepEqual(seen, ['no'], 'Escape cancels');
  assert.equal(doc.listeners.keydown.length, 0, 'the dialog lets its keys go');

  const second = window.MeshIntro.ask({ title: 'Forget?', ok: 'Forget', danger: true }, () => {}, () => {});
  doc.activeElement = second.yes;
  assert.equal(key('Tab').defaultPrevented, true, 'Tab stays inside');
  assert.equal(second.no.focusCount, 2);
  doc.activeElement = second.no;
  assert.equal(key('Tab', true).defaultPrevented, true, 'Shift+Tab stays inside');
  assert.equal(second.yes.focusCount, 1);

  const plain = window.MeshIntro.ask({ title: 'Turn on?', ok: 'Turn on' }, () => {}, () => {});
  assert.equal(plain.yes.focusCount, 1, 'a non-danger question still focuses its answer first');
  assert.equal(plain.no.focusCount, 0);
});

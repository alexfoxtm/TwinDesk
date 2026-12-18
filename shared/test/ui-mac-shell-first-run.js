// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Whole Mac shells first run: the real Direct and Multi-device ui-start.js, the real Share
// screen page (mac/ui-display.js, mac/mesh/ui-display.js) and the real feature introduction
// (shared/feature-art.js) in a fake DOM, with a fake UI kit, a fake window.macshare bridge and a
// fake permissions object. It never reads TCC, never asks the system for anything and captures
// no screen.
// Run: node shared/test/ui-mac-shell-first-run.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const I18n = require('../i18n').create('en');
const SidebarModel = require('../sidebar-model');

const ROOT = path.join(__dirname, '../..');
const source = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const flush = () => new Promise((resolve) => setImmediate(resolve));

// ---- a small DOM: elements, classes, hidden/inert/disabled, a selector for what the shells ask ----
function makeDom() {
  const byId = new Map();

  function simpleMatch(node, part) {
    if (!node || node.tag === '#text') return false;
    const m = /^([a-z0-9-]*)((?:[.#][\w-]+)*)$/i.exec(part);
    if (!m) return false;
    if (m[1] && node.tag !== m[1].toLowerCase()) return false;
    for (const piece of m[2].match(/[.#][\w-]+/g) || []) {
      if (piece[0] === '.') { if (!node.classList.contains(piece.slice(1))) return false; }
      else if (String(node.id || node.attrs.id || '') !== piece.slice(1)) return false;
    }
    return true;
  }
  function matches(node, selector) {
    for (const group of String(selector).split(',')) {
      const parts = group.trim().split(/\s+/).filter(Boolean);
      if (!parts.length) continue;
      let i = parts.length - 1;
      let cur = node;
      if (!simpleMatch(cur, parts[i])) continue;
      i--;
      while (i >= 0 && cur) {
        cur = cur.parentElement;
        if (cur && simpleMatch(cur, parts[i])) i--;
      }
      if (i < 0) return true;
    }
    return false;
  }

  class Node {
    constructor(tag) {
      this.tag = String(tag).toLowerCase();
      this.children = [];
      this.parentElement = null;
      this.attrs = {};
      this.dataset = {};
      this.hidden = false;
      this.disabled = false;
      this.inert = false;
      this.checked = false;
      this.value = '';
      this.scrollTop = 0;
      this._text = '';
      this._class = '';
      this._set = new Set();
      this._listeners = {};
      this.style = {
        setProperty: (key, value) => { this.style[key] = value; },
        removeProperty: (key) => { delete this.style[key]; },
      };
      this.classList = {
        add: (...names) => { for (const n of names) if (n) this._set.add(n); this._sync(); },
        remove: (...names) => { for (const n of names) this._set.delete(n); this._sync(); },
        toggle: (name, force) => {
          const on = force === undefined ? !this._set.has(name) : !!force;
          if (on) this._set.add(name); else this._set.delete(name);
          this._sync();
          return on;
        },
        contains: (name) => this._set.has(name),
      };
    }
    _sync() { this._class = [...this._set].join(' '); }
    get className() { return this._class; }
    set className(value) {
      this._class = String(value || '');
      this._set.clear();
      for (const name of this._class.split(/\s+/).filter(Boolean)) this._set.add(name);
    }
    get textContent() { return this._text; }
    set textContent(value) { this._text = String(value); this.children = []; }
    get firstChild() { return this.children[0] || null; }
    get previousSibling() {
      if (!this.parentElement) return null;
      const i = this.parentElement.children.indexOf(this);
      return i > 0 ? this.parentElement.children[i - 1] : null;
    }
    set innerHTML(html) {
      this._html = String(html);
      const svg = new Node('svg');
      svg.parentElement = this;
      this.children = [svg];
    }
    get innerHTML() { return this._html || ''; }
    append(...items) {
      for (const item of items) {
        if (item == null || item === false) continue;
        const child = typeof item === 'object' ? item : text(item);
        child.parentElement = this;
        this.children.push(child);
      }
    }
    appendChild(item) { this.append(item); return item; }
    prepend(...items) {
      const added = items.filter((item) => item != null && item !== false)
        .map((item) => (typeof item === 'object' ? item : text(item)));
      for (const child of added) child.parentElement = this;
      this.children.unshift(...added);
    }
    replaceChildren(...items) {
      this.children = [];
      this.append(...items);
    }
    insertBefore(child, before) {
      const i = before ? this.children.indexOf(before) : -1;
      child.parentElement = this;
      if (i < 0) this.children.push(child); else this.children.splice(i, 0, child);
    }
    after(child) {
      if (this.parentElement) this.parentElement.insertBefore(child, this.nextSibling);
    }
    get nextSibling() {
      if (!this.parentElement) return null;
      const i = this.parentElement.children.indexOf(this);
      return this.parentElement.children[i + 1] || null;
    }
    cloneNode() {
      const copy = new Node(this.tag);
      copy.className = this.className;
      copy.textContent = this.textContent;
      return copy;
    }
    querySelector(selector) {
      for (const child of this.children) {
        if (typeof child !== 'object') continue;
        if (matches(child, selector)) return child;
        const found = child.querySelector(selector);
        if (found) return found;
      }
      return null;
    }
    querySelectorAll(selector) {
      const out = [];
      for (const child of this.children) {
        if (typeof child !== 'object') continue;
        if (matches(child, selector)) out.push(child);
        out.push(...child.querySelectorAll(selector));
      }
      return out;
    }
    matches(selector) { return matches(this, selector); }
    closest(selector) {
      for (let cur = this; cur; cur = cur.parentElement) if (matches(cur, selector)) return cur;
      return null;
    }
    contains(target) {
      for (let cur = target; cur; cur = cur.parentElement) if (cur === this) return true;
      return false;
    }
    setAttribute(name, value) {
      this.attrs[name] = String(value);
      if (name === 'id') this.id = String(value);
    }
    getAttribute(name) { return Object.hasOwn(this.attrs, name) ? this.attrs[name] : null; }
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
    removeEventListener() {}
    focus() { document.activeElement = this; }
  }

  const text = (value) => Object.assign(new Node('#text'), { _text: String(value) });
  const document = {
    activeElement: null,
    visibilityState: 'visible',
    body: new Node('body'),
    createElement: (tag) => new Node(tag),
    createElementNS: (_ns, tag) => new Node(tag),
    getElementById(id) {
      if (!byId.has(id)) { const node = new Node('div'); node.id = id; byId.set(id, node); }
      return byId.get(id);
    },
    addEventListener() {},
  };
  return { Node, document, node: (id) => document.getElementById(id) };
}

// ---- the fake UI kit: the controls the Share screen page and the shells use ----
function makeUI(document, api) {
  const el = (tag, props = {}, children = []) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'attrs') for (const [name, attr] of Object.entries(value)) node.setAttribute(name, attr);
      else node[key] = value;
    }
    node.append(...[].concat(children));
    return node;
  };
  const UI = {
    api,
    el,
    tabs: [],
    rttViews: new Map(),
    rttView(key, fn) { if (fn) UI.rttViews.set(key, fn); else UI.rttViews.delete(key); },
    paintRtt(s) { for (const fn of UI.rttViews.values()) fn(s); },
    tab(def) { UI.tabs.push(def); },
    icon: () => el('span', { class: 'ico' }),
    osIcon: () => el('span', { class: 'os-ico' }),
    osClass: () => 'pc',
    via: () => 'Wi-Fi',
    isPhone: (s) => !!(s && s.client && ['android', 'ios'].includes(s.client.os)),
    isIphone: (s) => !!(s && s.client && s.client.os === 'ios'),
    button(label, onclick, cls = '') {
      const b = el('button', { class: `btn ${cls}`.trim(), text: label });
      b.onclick = onclick;
      return b;
    },
    row(label, hint = '', controls = []) {
      const controlsEl = el('div', { class: 'controls' }, [].concat(controls).map((c) => (c && c.el) || c));
      const row = el('div', { class: 'row' }, [
        el('div', { class: 'text' }, [el('span', { class: 'label', text: label }), el('span', { class: 'hint', text: hint })]),
        controlsEl,
      ]);
      row.setHint = (text) => { row.hint = text; };
      return row;
    },
    card(title, rows = [], { cls = '' } = {}) {
      const card = el('div', { class: `card ${cls}`.trim() }, rows);
      return el('div', { class: 'card-wrap' }, title ? [el('span', { class: 'card-title', text: title }), card] : [card]);
    },
    note(kind, text) {
      const node = el('div', { class: `note ${kind}`, text });
      node.set = (value) => { node.textContent = value || ''; node.hidden = !value; };
      return node;
    },
    switch(onChange, { disabled = false, label = '' } = {}) {
      const input = el('input', { type: 'checkbox', class: 'switch', attrs: { role: 'switch', 'aria-label': label } });
      input.disabled = disabled;
      input.onchange = () => onChange(input.checked);
      return { el: input, set: (value) => { input.checked = !!value; }, disable: (value) => { input.disabled = !!value; } };
    },
    segmented: () => ({ el: el('div', { class: 'seg' }), set() {}, disable() {} }),
    select(options, onChange) {
      const node = el('select');
      node.onchange = () => onChange(node.value);
      return { el: node, options(values) { node.options = values; }, set(value) { node.value = String(value); } };
    },
    paceRow() { const row = UI.row('Playback'); row.render = () => {}; return row; },
    codecRow() { const row = UI.row('Codec'); row.render = () => {}; return row; },
    groupedSections: (groups) => el('div', { class: 'sections' }, groups.flatMap((group) => group.cards || [])),
    monitorLabel: (label) => String(label),
    fill: (text) => String(text == null ? '' : text),
    peer: (s) => ({ name: (s && s.client && s.client.name) || 'the other computer', me: 'This Mac' }),
    names: () => ({}),
    look() {},
    setup: { render: () => false },
    deviceParts: { syncPhoneAssets() {}, setDirectVisibility() {}, invalidatePhoneAssets() {}, iosPic() {}, iosPreview: () => null },
    WEB_KEEP: ['connection', 'general', 'about', 'web'],
    webPeerLine: () => null,
    webTiles() {},
    webDevOf: () => true,
    renderPcs() {},
    arrangeSort: (tabs) => tabs,
    arrangeHold() {},
    arrangeGapBefore: () => false,
    navCustom: () => false,
    lazyView(def) { return { def }; },
    wifiGate() { const node = el('div', { class: 'wifi-note' }); return { el: node, render() {} }; },
  };
  return UI;
}

const IDS = ['nav', 'pages', 'content', 'phones', 'pcs', 'webdevs', 'peer-dot', 'peer-text', 'banner',
  'pair-title', 'pair-name', 'pair-code', 'pair-code-label', 'pair-hint', 'pair-allow', 'pair-deny',
  'net-banner', 'net-title', 'net-hint', 'net-form', 'net-ssid', 'net-pass', 'net-cancel', 'net-join'];

const monitor = { id: 1, name: 'Built-in Retina', label: 'Built-in Retina', primary: true, x: 0, y: 0, w: 1440, h: 900, width: 1440, height: 900, pixelWidth: 2880, pixelHeight: 1800, hz: 60 };

function sharingState(on) {
  return {
    on, displays: [monitor], displayId: 1, targetId: 1,
    virtual: { enabled: false, width: 1920, height: 1080, hiDPI: false },
    virtuals: [], virtualsMax: 4, bitrateMbps: 30, streamMaxHeight: 1440, fps: 0,
    audio: false, remote: true, codec: 'h264', pace: 'fast',
  };
}

// One state of the app: the permission object is fake (a plain string) and nothing else is read.
function state(shell, { permission = 'granted', on = false } = {}) {
  const base = {
    ui: { tab: 'share' },
    client: { id: 'pc-1', name: 'Desk PC', os: 'win', rttMs: 4 },
    paired: [], found: [], peers: [],
    phone: { nearby: [] },
    permissions: { screen: permission, accessibility: true, inputMonitoring: true },
    displayMode: 'extend',
    streamInput: true,
    helper: { running: true },
    sharing: sharingState(on),
    stream: { status: 'off', displays: [], targets: [] },
  };
  return shell === 'mesh' ? { ...base, mgr: { on: false } } : base;
}

// ---- boot one real shell with the real page and the real introduction ----
function boot(shell, options) {
  const { document, node } = makeDom();
  for (const id of IDS) node(id);
  const calls = [];
  const errors = [];
  let publish = null;
  const initial = state(shell, options);
  const api = new Proxy({
    onState(fn) { publish = fn; },
    getState: () => Promise.resolve(initial),
    onGo() {},
  }, {
    get(target, key) {
      if (Object.hasOwn(target, key)) return target[key];
      return (...args) => { calls.push([key, ...args]); };
    },
  });
  const UI = makeUI(document, api);
  const console = { error: (...args) => errors.push(args), log() {}, warn() {} };
  const storage = new Map();
  const sandbox = {
    UI,
    I18n,
    document,
    console,
    localStorage: { getItem: (key) => (storage.has(key) ? storage.get(key) : null), setItem: (key, value) => storage.set(key, String(value)) },
    setTimeout: () => 0,
    clearTimeout() {},
    setInterval: () => 0,
    clearInterval() {},
    performance: { now: () => 0 },
    location: { search: '' },
    URLSearchParams,
    CustomEvent: class { constructor(type, opts = {}) { this.type = type; this.detail = opts.detail; } },
    PairPop: { attach() {} },
    addEventListener() {},
    dispatchEvent() {},
  };
  sandbox.window = sandbox;
  if (shell === 'mesh') sandbox.SidebarModel = SidebarModel;
  const context = vm.createContext(sandbox);
  const load = (file) => vm.runInContext(source(file), context, { filename: file });

  load('shared/ui-kinds.js');
  if (shell === 'direct') load('mac/page-idle.js');
  load(shell === 'mesh' ? 'mac/mesh/ui-display.js' : 'mac/ui-display.js');
  load('shared/feature-art.js');
  if (shell === 'mesh') load('shared/ui-mesh-rest.js');
  load(shell === 'mesh' ? 'mac/mesh/ui-start.js' : 'mac/ui-start.js');

  const page = () => node('pages').children.find((child) => child.id === 'page-share') || null;
  const within = (selector) => page()?.querySelector(selector) || null;
  const shellApi = {
    calls, errors, node,
    async settle() { await flush(); },
    publish(next) { publish(next); },
    page,
    within,
    art: () => within('.feature-art'),
    body: () => within('.page-body'),
    gate: () => within('.note.bad.hub-top'),
    masterRow: () => within('.page-body .row'),
    masterSwitch: () => within('.page-body .row .switch'),
    openButton() {
      const gate = shellApi.gate();
      if (!gate) return null;
      return gate.querySelectorAll('button').find((button) => button.textContent === 'Open System Settings') || null;
    },
  };
  return shellApi;
}

// Shown: the node and every ancestor are neither hidden nor inert.
function shown(node) {
  for (let cur = node; cur; cur = cur.parentElement) if (cur.hidden || cur.inert) return false;
  return true;
}

function assertRecovery(shell) {
  assert.equal(shell.page().hidden, false, 'the Share screen page is open');
  assert.equal(shell.body().hidden, false, 'the page body is not hidden');
  assert.equal(shell.gate().hidden, false, 'the refusal is shown');
  assert.ok(shown(shell.gate()), 'the refusal is reachable');
  const open = shell.openButton();
  assert.ok(open, 'Open System Settings is on the page');
  assert.equal(open.disabled, false);
  assert.ok(shown(open), 'Open System Settings is reachable');
  open.onclick();
  assert.deepEqual(shell.calls.at(-1), ['openSettings', 'screen'], 'it opens the Screen Recording pane');
}

for (const shell of ['direct', 'mesh']) {
  const label = shell === 'mesh' ? 'Multi-device' : 'Direct';

  test(`${label} first run, Screen Recording allowed: the introduction sits below the settings`, async () => {
    const s = boot(shell, { permission: 'granted' });
    await s.settle();
    if (shell === 'direct') {
      assert.equal(s.art().hidden, false, 'the first-use introduction is shown');
      assert.equal(s.body().hidden, false, 'the settings are not replaced by it');
      const children = s.page().children;
      assert.ok(children.indexOf(s.art()) > children.indexOf(s.body()), 'the introduction is below the controls');
    } else {
      assert.equal(s.art(), null, 'Multi-device\'s Share screen has no introduction');
      assert.equal(s.body().hidden, false, 'its settings are shown');
    }
    assert.equal(s.masterSwitch().disabled, false, 'the sharing switch can be turned on');
    assert.deepEqual(s.errors, []);
  });

  test(`${label}: the master switch is a labelled row, not an unlabelled header control`, async () => {
    const s = boot(shell, { permission: 'granted' });
    await s.settle();
    assert.equal(s.within('.page-head .switch'), null, 'the header carries no switch');
    const row = s.masterRow();
    assert.ok(row, 'the switch has a row at the top of the page');
    const sw = s.masterSwitch();
    assert.ok(sw, 'the row holds the switch');
    const text = row.querySelector('.label').textContent.trim();
    assert.ok(text, 'the row has a visible label');
    assert.equal(sw.getAttribute('aria-label'), text, 'the switch is named by that label');
  });

  test(`${label} first run, Screen Recording denied: the introduction gives way to the refusal and its button`, async () => {
    const s = boot(shell, { permission: 'denied' });
    await s.settle();
    if (shell === 'direct') assert.equal(s.art().hidden, true, 'the introduction is not shown over a refusal');
    // Multi-device's Share screen has no introduction (featureArt: false): the body is always there.
    assertRecovery(s);
    assert.equal(s.masterSwitch().disabled, true, 'the sharing switch is disabled');
    assert.deepEqual(s.errors, []);
  });

  test(`${label} first run, Screen Recording restricted: the same refusal and the same button`, async () => {
    const s = boot(shell, { permission: 'restricted' });
    await s.settle();
    assertRecovery(s);
    assert.equal(s.masterSwitch().disabled, true);
  });

  test(`${label} sharing already on with Screen Recording denied: the switch still stops it`, async () => {
    const s = boot(shell, { permission: 'denied', on: true });
    await s.settle();
    assertRecovery(s);
    const master = s.masterSwitch();
    assert.equal(master.checked, true, 'it shows sharing on');
    assert.equal(master.disabled, false, 'the switch is the way to stop');
    master.checked = false;
    master.onchange();
    assert.deepEqual(s.calls.at(-1), ['setSharing', false], 'stopping reaches the bridge');
  });
}

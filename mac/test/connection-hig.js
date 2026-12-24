// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Connection and the devices list follow the macOS HIG for lists (spec rows 4.1–4.3; 4.4 is the
// sidebar's selection style, #236's window and sidebar work):
// every row that holds a control is titled, Refresh lives in the card's toolbar, a row is a
// switch or a disclosure row (never both), and the link shows one state-dependent action instead
// of a diagram with Connect and Disconnect side by side. The real Direct and Multi-device pages
// run in a stand-in DOM; no window, device, network or Electron is opened.
// Run: node mac/test/connection-hig.js
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { runInNewContext } = require('node:vm');

const REPO = path.resolve(__dirname, '../..');

// ---- a synthetic DOM: only what these pages touch ----
class El {
  constructor(tag, props = {}, children = []) {
    this.tag = String(tag).toLowerCase();
    this.attrs = {};
    this.dataset = {};
    this.children = [];
    this.parentElement = null;
    this.text = '';
    this.class = '';
    this.hidden = false;
    this.disabled = false;
    this.style = { removeProperty() {}, setProperty() {} };
    for (const [key, value] of Object.entries(props)) {
      if (key === 'attrs') for (const [name, v] of Object.entries(value)) this.setAttribute(name, v);
      else if (key === 'class') this.className = value;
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
  get textContent() { return this.text ? this.text : this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); }
  set textContent(v) { this.text = v == null ? '' : String(v); this.children = []; }
  append(...children) {
    for (const child of children.filter(Boolean)) {
      if (typeof child === 'object' && child.parentElement) {
        const siblings = child.parentElement.children;
        siblings.splice(siblings.indexOf(child), 1);
      }
      this.children.push(child);
      if (typeof child === 'object') child.parentElement = this;
    }
  }
  prepend(...children) {
    for (const child of children.filter(Boolean)) {
      if (typeof child === 'object' && child.parentElement) {
        const siblings = child.parentElement.children;
        siblings.splice(siblings.indexOf(child), 1);
      }
      this.children.unshift(child);
      if (typeof child === 'object') child.parentElement = this;
    }
  }
  replaceChildren(...children) {
    this.children = [];
    this.append(...children);
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
    if (name === 'class') this.className = String(value);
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
    for (const child of this.children) {
      if (!child || typeof child !== 'object' || typeof child.matches !== 'function') continue;
      if (match(child)) return child;
      const found = child.find(match);
      if (found) return found;
    }
  }
  querySelector(selector) { return this.find((n) => n.matches(selector)) || null; }
  querySelectorAll(selector) {
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        if (!c || typeof c !== 'object' || typeof c.matches !== 'function') continue;
        if (c.matches(selector)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
}

const visible = (n) => {
  for (let p = n; p; p = p.parentElement) if (p.hidden) return false;
  return true;
};

// The page's clock, moved by the test.
let now = Date.now();
const clock = class extends Date { static now() { return now; } };

// ---- the real page, in a vm with a stand-in kit ----
function boot(page, state) {
  const opened = [];
  const api = new Proxy({}, { get: (_t, key) => (key === 'then' ? undefined : () => Promise.resolve()) });
  const UI = {
    tabs: [],
    state: null,
    tab(def) { this.tabs.push(def); },
    el: (tag, props, children) => new El(tag, props, children),
    button: (text, onclick, cls = '') => new El('button', { text, onclick, class: cls }),
    row(label, hint, controls = [], { onClick } = {}) {
      const labelEl = new El('span', { class: 'label', text: label || '' });
      const hintEl = new El('span', { class: 'hint', text: hint || '' });
      const row = new El('div', { class: 'row' }, [
        new El('div', { class: 'text' }, [labelEl, hintEl]),
        new El('div', { class: 'controls' }, [].concat(controls).map((c) => (c && c.el) || c).filter(Boolean)),
      ]);
      if (onClick) row.classList.add('clickable');
      row.label = labelEl;
      row.hint = hintEl;
      row.setHint = (t) => { hintEl.text = t || ''; };
      return row;
    },
    card(title, rows, { actions } = {}) {
      const wrap = new El('div', { class: 'card-wrap' });
      const head = title || actions ? new El('div', { class: 'card-title' }, [
        new El('span', { text: title || '' }),
        actions ? new El('span', { class: 'actions' }, actions) : null,
      ]) : null;
      if (head) wrap.append(head);
      const card = new El('div', { class: 'card' }, rows);
      wrap.append(card);
      wrap.card = card;
      return wrap;
    },
    switch(set, { label = '' } = {}) {
      const el = new El('input', { class: 'switch', attrs: { role: 'switch', 'aria-label': label } });
      el.onchange = () => set(el.checked);
      return { el, set() {} };
    },
    groupedSections: (groups) => new El('div', { class: 'sections' },
      groups.map((g) => new El('section', { class: 'group', attrs: { id: g.id } }, g.cards))),
    pair: (...children) => new El('div', { class: 'pair' }, children),
    dir: (name, rows) => new El('div', { class: `dir ${name}` }, rows),
    adbCard: () => ({ el: new El('div', { class: 'adb' }), update() {} }),
    names: () => ({ Name: 'Other Mac', name: 'Other Mac', me: 'Mac Studio', there: 'Other Mac', here: 'Mac Studio' }),
    osIcon: (os) => new El('span', { class: `os-ico ${os || 'pc'}` }),
    osOf: (d) => (d && d.os) || 'mac',
    osClass: (os) => (os === 'mac' ? 'mac' : 'pc'),
    via: () => 'Wi-Fi',
    isPhone: (s) => !!(s && s.client && (s.client.os === 'android' || s.client.os === 'ios')),
    ago: (at) => (at ? `${Math.round((now - at) / 60000)} min ago` : 'now'),
    rttView() {},
    selectMeshPeer() {},
    go(id) { opened.push(id); },
    deviceParts: { iosPic() {}, iosPreview: () => ({}) },
  };
  const I18n = { t: (key, vars) => (vars ? String(key).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : key) };
  const document = { body: new El('body'), addEventListener() {}, querySelectorAll: () => [] };
  const context = {
    UI, I18n, document, console,
    window: { UI, I18n, UnlockPeers: null, dispatchEvent() {}, addEventListener() {} },
    setTimeout, clearTimeout, Date: clock,
  };
  runInNewContext(readFileSync(path.join(REPO, page), 'utf8'), context, { filename: page });
  const def = UI.tabs.find((d) => d.id === 'connection');
  assert.ok(def, `${page} registers the Connection page`);
  const body = new El('div', { class: 'page-body' });
  const render = def.build(body);
  UI.state = state;
  render(state);
  return { UI, body, render, opened };
}

const directState = (patch = {}) => ({
  addresses: ['192.168.1.20'], macName: 'Mac Studio', client: null, found: [], paired: [],
  permissions: { screen: 'granted', accessibility: true, inputMonitoring: true },
  ui: { setupDone: true }, discovery: { on: true, localNetwork: true },
  connect: {}, guest: { status: { state: 'idle' }, hosts: [], pairing: null },
  net: { ble: true, blePc: true }, phone: {}, wake: { peers: {} },
  ...patch,
});

const meshState = (patch = {}) => ({
  addresses: ['192.168.1.20'], macName: 'Mac Studio', client: null, found: [], paired: [], peers: [],
  permissions: { screen: 'granted', accessibility: true, inputMonitoring: true },
  ui: { setupDone: true }, discovery: { on: true, localNetwork: true },
  connect: {}, guest: { status: { state: 'idle' }, hosts: [], pairing: null },
  net: { ble: true, blePc: true }, phone: {}, wake: { peers: {} },
  sharing: {}, audio: {}, kvm: {}, clipboard: {}, notifs: {}, smb: {}, terminal: {}, apps: {}, papss: {}, receive: {},
  ...patch,
});

// 4.1: a row that holds a control has a title, and Refresh is a card action, not a row.
function checkTitledRows(body) {
  for (const row of body.querySelectorAll('.row')) {
    if (!visible(row)) continue;
    const controls = row.querySelector('.controls');
    if (!controls || !controls.children.length) continue;
    assert.ok(row.label && row.label.textContent.trim(), `a row with a control is titled: ${row.textContent}`);
  }
  const refresh = body.querySelectorAll('button').find((b) => b.textContent === 'Refresh');
  assert.ok(refresh, 'the Nearby card offers Refresh');
  let inActions = false;
  for (let p = refresh.parentElement; p; p = p.parentElement) {
    if (p.classList.contains('actions') && p.parentElement.classList.contains('card-title')) inActions = true;
  }
  assert.ok(inActions, 'Refresh sits in the card title’s actions, not between the cards');
  assert.equal(refresh.parentElement.className, 'actions');
}

// 4.2: a row is a switch or a disclosure row, never both.
function checkNoSwitchWithChevron(body) {
  for (const row of body.querySelectorAll('.row')) {
    const hasSwitch = row.querySelectorAll('*').some((n) => n.attrs.role === 'switch');
    if (!hasSwitch) continue;
    assert.ok(row.querySelector('.chev') === null, `no chevron beside a switch: ${row.label.textContent}`);
  }
}

// 4.3: the link is a status line, and one action shows at a time.
function checkHero(hero) {
  assert.ok(hero.querySelector('.hero-link') === null, 'no dashed link diagram: the status text is the link');
  const session = hero.querySelectorAll('.hero-actions')[0];
  assert.ok(session, 'the link has its actions');
  const shown = session.children.filter((b) => b.tag === 'button' && !b.hidden);
  assert.ok(shown.length <= 1, `one link action at a time, not Connect and Disconnect: ${shown.map((b) => b.textContent)}`);
  return shown[0] || null;
}

// ---- Direct window ----
{
  const lost = directState({ permissions: { screen: 'denied', accessibility: false, inputMonitoring: false, localNetwork: false }, discovery: { on: true, localNetwork: false } });
  const { body } = boot('mac/ui-overview.js', lost);
  checkTitledRows(body);
  const nearby = body.querySelectorAll('section').find((s) => s.attrs.id === 'nearby');
  const permRow = nearby.querySelectorAll('.row').find((r) => r.querySelectorAll('button').some((b) => b.textContent === 'Open General'));
  assert.match(permRow.label.textContent, /Screen Recording/, 'the permission row names what is missing');
  const discRow = nearby.querySelectorAll('.row').find((r) => r.querySelectorAll('button').some((b) => b.textContent === 'Allow'));
  assert.match(discRow.label.textContent, /Can’t look for computers/, 'the discovery row says why Allow is there');

  const hero = body.querySelector('.hero');
  const idle = checkHero(hero);
  assert.equal(idle, null, 'idle: no link action');

  const connected = directState({ client: { id: 'p', name: 'Work Mac', os: 'mac', transport: 'lan', rttMs: 12 } });
  const again = boot('mac/ui-overview.js', connected);
  const connectedHero = again.body.querySelector('.hero');
  const action = checkHero(connectedHero);
  assert.ok(action, 'connected: one action');
  assert.equal(action.textContent, 'Disconnect');

  const guest = directState({ client: null, guest: { status: { state: 'stopped', message: 'Disconnected' }, hosts: [{ id: 'h', name: 'Host Mac' }], pairing: null } });
  const waited = boot('mac/ui-overview.js', guest);
  const guestHero = waited.body.querySelector('.hero');
  const resume = checkHero(guestHero);
  assert.ok(resume, 'a stopped guest link offers one action');
  assert.ok(['Connect', 'Take over'].includes(resume.textContent), resume.textContent);
}

// Paired: the shell draws the page again every 15 s; "Last seen" ages and "Waking…" ends on the same buttons.
for (const [page, state] of [['mac/ui-overview.js', directState], ['mac/mesh/ui-overview.js', meshState]]) {
  const start = now;
  const s = state({
    paired: [{ id: 'a', name: 'Air', os: 'mac', lastSeen: start - 60000 }, { id: 'b', name: 'Book', os: 'mac', lastSeen: start - 60000 }],
    wake: { peers: { a: {} }, last: { id: 'a', at: start } },
  });
  const { body, render } = boot(page, s);
  const row = (name) => body.querySelectorAll('.row').find((r) => r.label.textContent === name);
  const air = row('Air');
  const wake = air.querySelectorAll('button')[0];
  assert.equal(air.hint.textContent, 'Last seen 1 min ago');
  assert.equal(wake.textContent, 'Waking…');
  now = start + 5 * 60000;
  render(s);
  assert.equal(row('Air').hint.textContent, 'Last seen 6 min ago', `${page}: the time ages`);
  assert.equal(row('Book').hint.textContent, 'Last seen 6 min ago');
  assert.equal(row('Air').querySelectorAll('button')[0].textContent, 'Wake', 'Waking… ends');
  assert.ok(row('Air') === air && air.querySelectorAll('button')[0] === wake, 'the same row and button, so a focused one keeps the keyboard');
  now = start;
}

// ---- Multi-device window ----
{
  const lost = meshState({ permissions: { screen: 'denied', accessibility: false, inputMonitoring: false, localNetwork: false }, discovery: { on: true, localNetwork: false } });
  const { body } = boot('mac/mesh/ui-overview.js', lost);
  checkTitledRows(body);
  checkNoSwitchWithChevron(body);
  const hero = body.querySelector('.hero');
  checkHero(hero);
}

console.log('connection-hig: ok');

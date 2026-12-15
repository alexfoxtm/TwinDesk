// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const SidebarModel = require('../../../shared/sidebar-model');
const I18n = require('../../../shared/i18n').create('en');

class Element {
  constructor(tag, props = {}, children = []) {
    Object.assign(this, props);
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.style = { removeProperty() {} };
    this.attrs = { ...props.attrs };
    this.classList = { add() {}, remove() {}, toggle() {} };
    this.append(...children);
  }
  get firstChild() { return this.children[0]; }
  get previousSibling() {
    return this.parentElement?.children[this.parentElement.children.indexOf(this) - 1];
  }
  append(...children) { for (const child of children.filter(Boolean)) this.insertBefore(child, null); }
  appendChild(child) { this.append(child); }
  prepend(child) { this.insertBefore(child, this.firstChild); }
  insertBefore(child, before) {
    const siblings = child.parentElement?.children;
    if (siblings) siblings.splice(siblings.indexOf(child), 1);
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, child);
    child.parentElement = this;
  }
  after(child) {
    const parent = this.parentElement;
    parent.insertBefore(child, parent.children[parent.children.indexOf(this) + 1]);
  }
  replaceChildren(...children) {
    for (const child of this.children) child.parentElement = null;
    this.children = [];
    this.append(...children);
  }
  querySelector(selector) { return this.children.find((child) => child.class === selector.slice(1)) || null; }
  find(match) {
    if (match(this)) return this;
    for (const child of this.children) {
      const found = child.find?.(match);
      if (found) return found;
    }
  }
  setAttribute(name, value) { this.attrs[name] = value; }
  cloneNode() { return new Element(this.tag, { class: this.class }); }
  focus() { this.focused = true; }
  addEventListener() {}
}

const tv = { id: 'tv', name: 'TV', os: 'android' };
const a = { id: 'a', name: 'Mac {me} <&>', os: 'mac' };
const b = { id: 'b', name: 'PC', os: 'win' };
const via = { id: 'via', name: 'Indirect', os: 'linux', state: 'via', via: ['PC'] };
const state = (selected, devices = [via, tv, a, b]) => ({
  client: selected,
  addresses: [], paired: [], found: [],
  peers: devices.map((device) => ({ connected: true, ...device, selected: device.id === selected?.id })),
  phone: { nearby: [], connected: selected === tv ? tv : null, info: { caps: selected === tv ? ['tv'] : [] } },
  mgr: { on: false },
});
const flush = () => new Promise(setImmediate);

async function boot(initial) {
  const elements = new Map();
  function node(id) {
    if (!elements.has(id)) elements.set(id, new Element('div', { id }));
    return elements.get(id);
  }
  const nav = node('nav'), requests = [], opened = [], timers = new Map(), errors = [];
  let publish, webClick, now = 0;
  const UI = {
    tabs: [],
    tab(def) { this.tabs.push(def); },
    el: (...args) => new Element(...args),
    navCustom: () => false,
    arrangeSort: (tabs) => tabs,
    arrangeHold() {},
    icon: () => new Element('svg'),
    osIcon: () => new Element('span'),
    osClass: () => 'pc',
    button: (text, onclick) => new Element('button', { text, onclick }),
    row(text, hint, controls) {
      const label = new Element('span', { text });
      const hintEl = new Element('span', { text: hint });
      const row = new Element('div', {}, [
        new Element('div', { class: 'text' }, [label, hintEl]),
        new Element('div', { class: 'controls' }, controls),
      ]);
      return Object.assign(row, { label, hint: hintEl, setHint: (value) => { hintEl.text = value; } });
    },
    card: (_title, children) => new Element('div', {}, children),
    dir: (_name, children) => new Element('div', {}, children),
    pair: (...children) => new Element('div', {}, children),
    groupedSections: (groups) => new Element('div', {}, groups.flatMap((group) => group.cards)),
    switch: () => ({ el: new Element('span'), set() {} }),
    adbCard: () => ({ el: new Element('div'), update() {} }),
    deviceParts: { syncPhoneAssets() {} },
    via: () => 'Wi-Fi',
    isPhone: (s) => s?.client?.os === 'android',
    names: () => ({}),
    look() {},
    setup: { render: () => false },
    WEB_KEEP: ['connection', 'general'],
    webDevOf: () => true,
    webTiles: (_el, _state, click) => { webClick = click; },
    api: {
      onState: (cb) => { publish = cb; },
      getState: async () => initial,
      setTab: (id) => opened.push([id, UI.state.client?.id]),
      selectPeer: (id) => new Promise((resolve, reject) => requests.push({ id, resolve, reject })),
      connectPhone: (id) => opened.push(['connect', id]),
    },
  };
  const context = {
    UI, I18n, window: { UI, SidebarModel, I18n, dispatchEvent() {}, addEventListener() {} },
    document: { getElementById: node, body: new Element('body') },
    FeatureArt: { FREE: [], has: () => false }, PairPop: { attach() {} },
    console: { error: (...args) => errors.push(args) }, CustomEvent: class {},
    performance: { now: () => now },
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
  return {
    nav, requests, opened, publish, errors,
    tab: (id) => nav.children.find((li) => li.firstChild?.attrs['aria-controls'] === `page-${id}`).firstChild,
    shortcut: (id) => nav.children.find((li) => !li.hidden && li.firstChild?.attrs['aria-describedby'] &&
      li.firstChild.querySelector('.label').text === UI.tabs.find((def) => def.id === id)?.title)?.firstChild,
    heading: () => nav.children.find((li) => li.id === 'mesh-rest-heading'),
    use: (name) => node('pages').find((el) => el.label?.text === name)
      .find((el) => el.tag === 'button' && el.text === 'Use'),
    tile: (id) => node('phones').children.find((button) => button.dataset.id === id),
    web: () => webClick('browser'),
    advance(ms) {
      now += ms;
      for (const [fn, until] of timers) if (until <= now) { timers.delete(fn); fn(); }
    },
  };
}

test('TV and web shortcuts open for the named computer after selection is confirmed', async () => {
  const shell = await boot(state(tv));
  shell.tab('overview-tv').onclick();
  assert.equal(shell.heading().textContent, 'With Mac {me} <&>');
  assert.equal(shell.shortcut('calls'), undefined);
  assert.equal(shell.shortcut('general'), undefined);
  assert.ok(!shell.shortcut('meshmgr'), 'the disabled Mesh manager has no shortcut');
  shell.shortcut('receive').onclick();
  assert.equal(shell.requests[0].id, a.id);
  shell.publish(state(a)); // the state notification may arrive before IPC resolves
  assert.deepEqual(shell.opened, [['overview-tv', tv.id]]);
  shell.requests[0].resolve(true);
  await flush();
  assert.deepEqual(shell.opened.at(-1), ['receive', a.id]);
  assert.equal(shell.tab('receive').focused, true);
  assert.equal(shell.heading().hidden, true);

  shell.publish(state(b));
  shell.web();
  assert.equal(shell.heading().textContent, 'With PC', 'a web device preserves the selected computer as its target');
  shell.shortcut('receive').onclick();
  assert.equal(shell.requests[1].id, b.id);
  shell.requests[1].resolve(true);
  await flush();
  assert.deepEqual(shell.opened.at(-1), ['wd-overview', b.id]);
  shell.publish(state(b)); // a fresh confirmation is required even when this computer was selected
  assert.deepEqual(shell.opened.at(-1), ['receive', b.id]);

  shell.publish({ ...state(tv), mgr: { on: true } });
  shell.shortcut('meshmgr').onclick();
  shell.requests[2].resolve(true);
  await flush();
  shell.publish(state(a)); // Mesh manager was disabled while the selection was pending
  assert.deepEqual(shell.opened.at(-1), ['receive', b.id]);
  assert.equal(shell.tab('meshmgr').focused, undefined);
  assert.deepEqual(shell.errors, []);
});

test('selecting a TV while a web device page is open shows the TV page', async () => {
  const shell = await boot(state(tv));
  shell.web();
  assert.equal(shell.tab('wd-overview').attrs['aria-selected'], 'true');
  shell.tile(tv.id).onclick();
  shell.requests[0].resolve(true);
  shell.publish(state(tv));
  await flush();
  assert.equal(shell.tab('overview-tv').attrs['aria-selected'], 'true', 'the TV opens its own Overview');
  assert.notEqual(shell.tab('wd-overview').attrs['aria-selected'], 'true', 'the web device page is left');
});

test('connecting a phone while a web device page is open shows the phone page', async () => {
  const near = { id: 'near', name: 'Nearby Phone', os: 'android' };
  const initial = state(tv);
  initial.phone.nearby = [{ id: near.id, name: near.name, os: near.os }];
  const shell = await boot(initial);
  shell.web();
  assert.equal(shell.tab('wd-overview').attrs['aria-selected'], 'true');
  shell.tile(near.id).onclick();
  shell.publish(state(near, [near, tv, a, b]));
  await flush();
  assert.equal(shell.tab('overview-android').attrs['aria-selected'], 'true', 'the phone opens its own Overview');
  assert.notEqual(shell.tab('wd-overview').attrs['aria-selected'], 'true', 'the web device page is left');
  assert.equal(shell.tab('calls').parentElement.hidden, false, 'phone-only sections stay in the sidebar');
});

test('a failed, expired, disconnected or superseded selection cannot open a stale computer page', async () => {
  const initial = state(tv);
  initial.mgr.on = true;
  const shell = await boot(initial);
  shell.tab('overview-tv').onclick();
  const manager = shell.shortcut('meshmgr');
  assert.ok(manager, 'the enabled Mesh manager has a shortcut');
  initial.mgr.on = false; // the click still uses the previous sidebar's button
  manager.onclick();
  assert.equal(shell.requests.length, 0, 'a stale shortcut cannot select a peer for a disabled page');

  shell.shortcut('receive').onclick();
  shell.requests[0].resolve(false);
  await flush();
  assert.equal(shell.tab('overview-tv').attrs['aria-selected'], 'true');
  shell.publish(state(b));
  assert.equal(shell.tab('overview').attrs['aria-selected'], 'true', 'an unrelated peer uses normal Overview after refusal');
  shell.publish(state(tv));

  shell.shortcut('receive').onclick();
  shell.requests[1].resolve(true);
  await flush();
  shell.publish({ ...state(tv), peers: state(a).peers }); // selected peer and the active client disagree
  assert.equal(shell.tab('overview-tv').attrs['aria-selected'], 'true');
  shell.advance(1500);
  shell.publish(state(a));
  assert.equal(shell.tab('connection').attrs['aria-selected'], 'true');
  assert.deepEqual(shell.opened, [['overview-tv', tv.id]]);

  shell.web();
  shell.shortcut('receive').onclick();
  shell.publish(state(b, [tv, { ...a, connected: false }, b]));
  shell.requests[2].resolve(true);
  await flush();
  shell.publish(state(a));
  assert.deepEqual(shell.opened.at(-1), ['wd-overview', a.id]);
  assert.equal(shell.tab('wd-overview').attrs['aria-selected'], 'true');

  shell.shortcut('receive').onclick();
  shell.tile(b.id).onclick();
  assert.deepEqual(shell.requests.slice(3).map((request) => request.id), [a.id, b.id]);
  shell.requests[3].reject(new Error('stale IPC failure'));
  shell.publish(state(a));
  shell.requests[4].resolve(true);
  await flush();
  assert.deepEqual(shell.opened.at(-1), ['wd-overview', a.id]);
  shell.publish(state(b));
  assert.deepEqual(shell.opened, [['overview-tv', tv.id], ['wd-overview', a.id], ['overview', b.id]]);

  shell.publish(state(tv));
  shell.tab('connection').onclick();
  shell.shortcut('receive').onclick();
  shell.use(b.name).onclick();
  assert.deepEqual(shell.requests.slice(5).map((request) => request.id), [a.id, b.id]);
  shell.requests[5].resolve(true);
  await flush();
  shell.publish(state(a));
  shell.requests[6].resolve(true);
  shell.publish(state(b));
  assert.equal(shell.tab('connection').attrs['aria-selected'], 'true', 'Connection Use supersedes the shortcut and stays on Connection');
  assert.deepEqual(shell.opened.at(-1), ['connection', tv.id]);
  assert.deepEqual(shell.errors, []);
});

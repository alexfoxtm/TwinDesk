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
  querySelector(selector) { // a simple class selector, searched through the subtree as a browser does
    const cls = selector.startsWith('.') ? selector.slice(1) : null;
    if (!cls) return null;
    for (const child of this.children) {
      const found = child.find((el) => el.class && el.class.split(/\s+/).includes(cls));
      if (found) return found;
    }
    return null;
  }
  find(match) {
    if (match(this)) return this;
    for (const child of this.children) {
      const found = child.find?.(match);
      if (found) return found;
    }
  }
  setAttribute(name, value) { this.attrs[name] = value; }
  cloneNode() { return new Element(this.tag, { class: this.class }); }
  focus(opts) { this.focused = true; this.focusedWith = opts; this.focusCount = (this.focusCount || 0) + 1; activeElement = this; }
  addEventListener() {}
}

// The one element the keyboard is on (document.activeElement), as a browser keeps it.
let activeElement = null;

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
  activeElement = null;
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
  const body = new Element('body');
  const document = { getElementById: node, body, visibilityState: 'visible', addEventListener() {}, get activeElement() { return activeElement || body; } };
  const context = {
    UI, I18n, window: { UI, SidebarModel, I18n, dispatchEvent() {}, addEventListener() {} },
    document,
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
    nav, requests, opened, publish, errors, body,
    tab: (id) => nav.children.find((li) => li.firstChild?.attrs['aria-controls'] === `page-${id}`).firstChild,
    shortcut: (id) => nav.children.find((li) => !li.hidden && li.firstChild?.attrs['aria-describedby'] &&
      li.firstChild.querySelector('.label').text === UI.tabs.find((def) => def.id === id)?.title)?.firstChild,
    heading: () => nav.children.find((li) => li.id === 'mesh-rest-heading'),
    use: (name) => node('pages').find((el) => el.label?.text === name)
      .find((el) => el.tag === 'button' && el.text === 'Use'),
    tile: (id) => node('phones').children.find((node) => node.dataset.id === id)?.querySelector('.phone-tile'),
    list: () => node('phones'),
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

test('a rename keeps the keyboard on the same device, without scrolling', async () => {
  const shell = await boot(state(a));
  const keep = shell.tile(b.id);
  keep.focus({ preventScroll: true });
  shell.publish(state(a, [via, tv, a, { ...b, name: 'PC renamed' }]));
  const after = shell.tile(b.id);
  assert.notEqual(after, keep, 'a renamed list is rebuilt');
  assert.equal(after.focused, true, 'the same device keeps the keyboard');
  assert.equal(after.focusedWith && after.focusedWith.preventScroll, true, 'the restore does not scroll the list');
  for (const id of [via.id, tv.id, a.id]) assert.equal(shell.tile(id).focused, undefined, `no other tile is focused (${id})`);
});

test('renaming another device keeps an unchanged sibling\'s keyboard on its new node', async () => {
  const shell = await boot(state(a));
  const keep = shell.tile(tv.id); // not the device that is renamed
  keep.focus({ preventScroll: true });
  shell.publish(state(a, [via, tv, a, { ...b, name: 'PC renamed' }]));
  const after = shell.tile(tv.id);
  assert.notEqual(after, keep, 'the renamed list is rebuilt');
  assert.equal(after.focused, true, 'the unchanged sibling keeps the keyboard');
  assert.equal(after.focusedWith && after.focusedWith.preventScroll, true, 'the restore does not scroll the list');
  assert.equal(shell.tile(b.id).focused, undefined, 'the renamed device is not focused');
});

test('renaming another offline device keeps an unchanged Forget sibling\'s keyboard', async () => {
  const off1 = { id: 'off-1', name: 'Office Mac', os: 'mac', state: 'offline', connected: false };
  const off2 = { id: 'off-2', name: 'Studio Mac', os: 'mac', state: 'offline', connected: false };
  const shell = await boot(state(a, [via, tv, a, b, off1, off2]));
  shell.list().children.find((child) => child.class === 'phones-more').onclick(); // show the folded offline devices
  const forgetOf = (id) => shell.list().children.find((node) => node.dataset.id === id)?.querySelector('.tile-forget');
  const keep = forgetOf(off1.id);
  assert.ok(keep, 'the offline device has a Forget control');
  keep.focus({ preventScroll: true });
  shell.publish(state(a, [via, tv, a, b, off1, { ...off2, name: 'Studio Mac renamed' }]));
  const after = forgetOf(off1.id);
  assert.notEqual(after, keep, 'a renamed list is rebuilt');
  assert.equal(after.focused, true, 'the unchanged Forget sibling keeps the keyboard');
  assert.equal(after.focusedWith && after.focusedWith.preventScroll, true, 'the restore does not scroll the list');
  assert.equal(forgetOf(off2.id).focused, undefined, 'the renamed device\'s Forget is not focused');
});

test('a control outside the list keeps its focus even when it carries a matching key', async () => {
  const shell = await boot(state(a));
  const outside = new Element('button', { class: 'outside' });
  shell.body.append(outside);
  outside.dataset.focusKey = `tile:${b.id}`;
  outside.focus({ preventScroll: true });
  shell.publish(state(a, [via, tv, a, { ...b, name: 'PC renamed' }]));
  assert.equal(shell.tile(b.id).focused, undefined, 'a matching key outside the list is not restored inside it');
  assert.equal(outside.focusCount, 1, 'the outside control is not focused again');
  for (const child of shell.list().children) assert.equal(child.focused, undefined, 'nothing in the list is focused');
});

test('a device that leaves the list takes its focus and gives it to no other', async () => {
  const shell = await boot(state(a));
  shell.tile(b.id).focus({ preventScroll: true });
  shell.publish(state(a, [via, tv, a]));
  assert.equal(shell.tile(b.id), undefined, 'the device is gone');
  for (const child of shell.list().children) assert.equal(child.focused, undefined, 'nothing else is focused');
});

test('a ping change still patches the tile text without a rebuild', async () => {
  const shell = await boot(state(a));
  const keep = shell.tile(b.id);
  keep.focus({ preventScroll: true });
  const peers = state(a).peers.map((peer) => (peer.id === b.id ? { ...peer, rtt: 42 } : peer));
  shell.publish({ ...state(a), peers });
  assert.equal(shell.tile(b.id), keep, 'the tile node is kept');
  assert.equal(keep.find((el) => el.class === 'phone-sub').textContent, '42 ms', 'the ping is written in place');
  assert.equal(keep.focusCount, 1, 'no focus call: the node was never replaced');
  assert.deepEqual(keep.focusedWith, { preventScroll: true }, 'the focus was not touched');
});

test('the fold control keeps the keyboard when the list is rebuilt under it', async () => {
  const off = [via, tv, a, b].map((device) => ({ ...device, connected: false }));
  const shell = await boot(state(a, off));
  const more = shell.list().children.find((child) => child.class === 'phones-more');
  assert.ok(more, 'offline devices are folded');
  more.focus({ preventScroll: true });
  more.onclick();
  const again = shell.list().children.find((child) => child.class === 'phones-more');
  assert.notEqual(again, more, 'the fold button is rebuilt');
  assert.equal(again.focused, true, 'the same control keeps the keyboard');
  assert.equal(again.focusedWith && again.focusedWith.preventScroll, true);
});

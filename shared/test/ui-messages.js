// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(require.resolve('../ui-messages.js'), 'utf8');

function inbox(state, api = {}, globals = {}) {
  const received = new Map();
  const asked = [];
  const replies = [];
  const parents = new WeakMap();
  const rects = globals.rects || {};
  const zero = { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
  const holds = (node, other) => {
    if (node === other) return true;
    for (const child of (node && node.children) || []) if (holds(child, other)) return true;
    return false;
  };
  const attached = (node) => {
    for (let n = node; n; n = parents.get(n)) if (n === document.body) return true;
    return false;
  };
  const matches = (node, selector) => {
    if (selector === '[aria-modal="true"]') return !!node.attrs && node.attrs['aria-modal'] === 'true';
    const m = /^\[role="([^"]+)"\](?::not\(\[disabled\]\))?$/.exec(selector);
    if (!m) return false;
    if ((node.attrs && node.attrs.role) !== m[1]) return false;
    return !(selector.endsWith(':not([disabled])') && node.disabled);
  };
  const queryAll = (root, selector, found = []) => {
    for (const child of (root && root.children) || []) {
      if (!child || typeof child !== 'object') continue;
      if (matches(child, selector)) found.push(child);
      queryAll(child, selector, found);
    }
    return found;
  };
  const el = (tag, props = {}, children = []) => {
    const node = {
      tag, ...props, children: children.filter(Boolean), attrs: { ...props.attrs },
      style: {}, dataset: {}, disabled: false, hidden: false,
      classList: { add() {}, toggle() {}, contains() { return false; } },
      getAttribute(key) { return Object.prototype.hasOwnProperty.call(this.attrs, key) ? this.attrs[key] : null; },
      addEventListener(type, fn) { this.listeners = this.listeners || {}; (this.listeners[type] = this.listeners[type] || []).push(fn); },
      focus() { document.activeElement = this; },
      querySelectorAll(selector) { return queryAll(this, selector); },
      contains(node) { return holds(this, node); },
      closest(selector) { for (let n = this; n; n = parents.get(n)) if (matches(n, selector)) return n; return null; },
      remove() {
        const parent = parents.get(this);
        if (parent) parent.children = parent.children.filter((child) => child !== this);
        parents.delete(this);
        // As in a browser, removing the focused node (or one holding it) leaves the page body.
        if (document.activeElement && (document.activeElement === this || holds(this, document.activeElement))) document.activeElement = document.body;
      },
      get isConnected() { return this.connected === undefined ? attached(this) : this.connected; },
      set isConnected(value) { this.connected = value; },
      getBoundingClientRect() {
        if (this.rect) return this.rect;
        for (const [key, rect] of Object.entries(rects)) if (String(this.class || '').includes(key)) return rect;
        return zero;
      },
      setAttribute(key, value) { this.attrs[key] = value; },
      append(...nodes) {
        // DOM append moves a node, also inside its own parent. The legend is one element, not a copy.
        for (const node of nodes) {
          const parent = node && typeof node === 'object' ? parents.get(node) : undefined;
          if (parent) parent.children = parent.children.filter((child) => child !== node);
          if (node && typeof node === 'object') parents.set(node, this);
          this.children.push(node);
        }
      },
      replaceChildren(...nodes) {
        for (const child of this.children) if (child && typeof child === 'object') parents.delete(child);
        this.children = nodes;
        for (const node of nodes) if (node && typeof node === 'object') parents.set(node, this);
      },
    };
    for (const child of node.children) if (child && typeof child === 'object') parents.set(child, node);
    return node;
  };
  let tab, page, shown;
  const UI = {
    el, state, api: { setChats() {}, hub() {}, notifReply: (msg) => { replies.push(msg); return true; }, ...api },
    tab(def) { tab = def; },
    hubTop: () => ({ el: el('div'), render() {} }),
    button(text, onclick) { return el('button', { text, onclick }); },
    switch: () => ({ set() {} }),
    select: () => ({ el: el('select'), options() {} }),
    row: () => el('div'),
    card: () => el('div'),
    avatar: () => el('span'),
    clock: (at) => String(at),
    hubOn: (type, fn) => received.set(type, fn),
    hubAsk: (msg) => { asked.push(msg); return globals.askResult ? globals.askResult(msg) : true; },
    hubReady: (s) => s.hub.messages,
    onShown(element, handler) { page = element; shown = handler; },
    onDeviceChange() {},
  };
  const given = globals.document || {};
  const document = {
    ...given,
    body: given.body || el('body'),
    activeElement: null,
    listeners: {},
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    createElement: given.createElement || ((tag) => el(tag)),
    createElementNS: given.createElementNS || (() => el('svg')),
    getElementById: given.getElementById || (() => null),
    querySelectorAll(selector) { return queryAll(this.body, selector); },
  };
  const { document: _givenDocument, updater, ...rest } = globals;
  const updaterSource = updater ? fs.readFileSync(require.resolve('../ui-updater-modal.js'), 'utf8') : '';
  vm.runInNewContext(source + (updaterSource ? '\n' + updaterSource : ''), { UI, window: {}, document, clearTimeout, setTimeout, localStorage: { getItem() {} }, ...rest });
  const body = el('section');
  document.body.append(body); // the page's own tree is in the document, as in the app
  const paint = tab.build(body, {});
  const [, pills, , texts, chat] = body.children.slice(api.googleMessages ? 1 : 0);
  const findPill = (label) => pills.children.find((b) => b.text === label);
  const rows = () => chat.children[0].children[1].children;
  const snippet = (row) => row.children[1].children[1].text;
  const show = (visible) => { page.hidden = !visible; shown?.(visible); };
  return { received, asked, replies, paint, texts, chat, findPill, rows, snippet, show, document };
}

test('Messages opens on All for recent notification chats and keeps the carrier route under Texts', () => {
  const state = {
    ui: { chats: true },
    hub: { messages: true, perm: { messages: { mms: true } } },
    notifs: { history: [{ app: 'com.google.android.apps.messaging', at: 3000, title: 'Summary fixture' }] },
    chats: null,
  };
  const { received, asked, replies, paint, texts, chat, findPill, rows, snippet } = inbox(state);
  paint(state);
  assert.equal(findPill('All').attrs['aria-selected'], 'true', 'history RCS still appears without structured messaging');
  assert.equal(findPill('Messages (Chat)').hidden, false, 'legacy peers can still open notification history');
  state.chatsMessaging = true;
  paint(state);
  assert.equal(findPill('Messages (Chat)').hidden, true, 'unclassified notification history is not a chat');

  state.chats = [{
    app: 'com.google.android.apps.messaging', key: 'fixture-chat', name: 'Chat fixture',
    at: 2000, reply: true, items: [{ id: 'fixture-msg', text: 'New chat', at: 2000 }],
  }];
  paint(state);
  received.get('sms.threads')({ items: [{ id: '42', at: 1000, name: 'Carrier fixture', snippet: 'Old SMS', addrs: ['2025550100'] }] });
  assert.equal(findPill('All').attrs['aria-selected'], 'true');
  assert.deepEqual(Array.from(rows(), snippet), ['New chat', 'Old SMS']);
  assert.equal(rows()[0].children[1].children[0].children[1].text, '2000');
  findPill('Messages (Chat)').onclick();
  assert.deepEqual(Array.from(rows(), snippet), ['New chat']);
  rows()[0].onclick();
  const composer = chat.children[1].children[3];
  const replyBox = composer.children[2].children[1];
  assert.equal(composer.hidden, false);
  replyBox.value = 'Fixture reply';
  composer.children[3].onclick();
  assert.equal(replies[0].chat, 'fixture-chat');
  assert.equal(replies[0].text, 'Fixture reply');
  state.chats[0].reply = false;
  paint(state);
  assert.equal(composer.hidden, true);
  replyBox.value = 'Expired reply';
  composer.children[3].onclick();
  assert.equal(replies.length, 1);
  findPill('All').onclick();
  rows()[1].onclick();
  assert.equal(texts.hidden, false);
  assert.equal(findPill('Texts').attrs['aria-selected'], 'true');
  assert.equal(asked.at(-1).t, 'sms.thread');
  assert.equal(asked.at(-1).id, '42');
  const textComposer = texts.children[1].children[3];
  textComposer.children[2].children[1].value = 'Fixture SMS';
  textComposer.children[3].onclick();
  assert.equal(asked.at(-1).t, 'sms.send');
  assert.equal(asked.at(-1).to, '2025550100');
  assert.equal(replies.length, 1);


});

test('keeps RCS notification history without structured messaging, and hides it once the phone delivers it', () => {
  const el = (tag, props = {}, children = []) => ({
    tag, ...props, children: children.filter(Boolean), attrs: { ...props.attrs },
    style: {}, classList: { add() {}, toggle() {}, contains() { return false; } },
    addEventListener() {}, focus() {},
    setAttribute(key, value) { this.attrs[key] = value; },
    getAttribute(key) { return Object.prototype.hasOwnProperty.call(this.attrs, key) ? this.attrs[key] : null; },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
  });
  const history = [{ app: 'com.google.android.apps.messaging', at: 4000, title: 'History fixture', body: 'RCS from history' }];
  const state = {
    ui: { chats: true },
    hub: { messages: true, perm: { messages: { mms: true } } },
    notifs: { history },
    chats: [{ app: 'com.whatsapp', key: 'wa', name: 'Chat app fixture', at: 1000, items: [{ text: 'WA', at: 1000 }] }],
  };
  let tab;
  const UI = {
    el, state, api: { setChats() {} },
    tab(def) { tab = def; },
    hubTop: () => ({ el: el('div'), render() {} }),
    button(text, onclick) { return el('button', { text, onclick }); },
    switch: () => ({ set() {} }),
    select: () => ({ el: el('select'), options() {} }),
    row: (label, hint) => { const n = el('div'); n.setHint = (t) => { n.hint = t; }; n.setHint(hint); return n; },
    card: () => el('div'),
    avatar: () => el('span'),
    clock: (at) => String(at),
    hubOn() {},
    hubAsk() {},
    hubReady: (s) => s.hub.messages,
    onShown() {},
    onDeviceChange() {},
  };
  vm.runInNewContext(source, { UI, window: {}, document: { createElement: (tag) => el(tag), createElementNS: () => el('svg') }, clearTimeout, setTimeout, localStorage: { getItem() {} } });
  const body = el('section');
  const paint = tab.build(body, {});
  const pills = body.children[1];
  const chatsRow = body.children[2] && body.children[2].children && body.children[2].children[0];
  const chat = body.children[4];
  const findPill = (label) => pills.children.find((b) => b.text === label);
  const rows = () => chat.children[0].children[1].children;
  const snippet = (row) => row.children[1].children[1].text;
  paint(state);
  assert.deepEqual(Array.from(rows(), snippet), ['RCS from history', 'WA']);
  assert.equal(findPill('Messages (Chat)').hidden, false);
  state.chatsMessaging = true;
  paint(state);
  assert.equal(findPill('Messages (Chat)').hidden, true, 'structured messaging replaces the history fallback');
  findPill('All').onclick();
  assert.deepEqual(Array.from(rows(), snippet), ['WA']);
});

const joinFixture = (googleState) => {
  const app = 'com.google.android.apps.messaging';
  const phone = 'fixture-phone';
  const dest = '+12025550100';
  const at = 10000;
  return {
    ui: { chats: true },
    hub: { deviceId: phone, session: 1, messages: true, perm: { messages: { mms: true } } },
    notifs: { history: [
      { id: 'notification-1', app, messagePhone: phone, messagePeer: dest, messageAt: at,
        at: at + 500, title: 'Fixture notice', body: 'Shared text' },
      { id: 'notification-2', app, messagePhone: phone, messagePeer: dest, messageAt: at + 1000,
        at: at + 1500, title: 'Fixture notice', body: 'Notification-only text' },
      { id: 'notification-3', app, messagePhone: 'other-phone', messagePeer: dest, messageAt: at,
        at, title: 'Fixture notice', body: 'Other phone text' },
    ] },
    chats: [{ key: 'group', app, name: 'Fixture group', group: true, messagePeer: dest, at: 100,
      items: [{ id: 'group-message', text: 'Separate group', at: 100 }] }],
    googleMessages: {
      owner: phone, state: googleState, enabled: true,
      rows: [
        { id: 'paired', name: 'Fixture paired', addrs: [dest], at: at + 2000, snippet: 'Paired RCS' },
        { id: 'different-country', name: 'Fixture paired', addrs: ['+442025550100'], at: 500, snippet: 'Distinct number' },
      ],
      history: { chat: 'paired', loaded: true, items: [
        { id: 'g1', at, text: 'Shared text', me: false, transport: 'text' },
        { id: 'g2', at: at + 300, text: 'Repeated', me: false, transport: 'text' },
        { id: 'g3', at: at + 2000, text: 'Paired RCS', me: false, transport: 'rcs' },
      ] },
    },
  };
};
const joinCarrier = (received) => received.get('sms.threads')({ nanp: true, items: [
  { id: 'carrier', addrs: ['2025550100'], name: 'Fixture carrier', at: 10300, snippet: 'Repeated' },
  { id: 'mms-group', addrs: ['+12025550100', '+12025550101'], name: 'Fixture group', at: 200, snippet: 'Separate MMS group' },
] });
const joinHistory = (received) => received.get('sms.thread')({ id: 'carrier', items: [
  { id: 's3', at: 10300, body: 'Repeated' },
  { id: 's2', at: 10300, body: 'Repeated' },
  { id: 's1', at: 10000, body: 'Shared text' },
  { id: 's0', at: 9000, body: 'Carrier only' },
] });
const rowName = (row) => row.children[1].children[0].children[0].text;
const rowTime = (row) => row.children[1].children[0].children[1].text;
const bubbleClasses = (chat) => Array.from(chat.children[1].children[1].children[0].children)
  .filter((node) => node.class?.startsWith('hub-bubble')).map((node) => node.class);
const bubbleWords = (chat) => Array.from(chat.children[1].children[1].children[0].children)
  .filter((node) => node.class?.startsWith('hub-bubble'))
  .map((node) => Array.from(node.children, (child) => child.text));

test('All lists one Google row per verified person in Google mode, with Google history alone and no carrier history read', () => {
  const state = joinFixture('connected');
  const { received, asked, paint, texts, chat, rows, findPill, snippet } = inbox(state, { googleMessages: async () => true });
  paint(state);
  joinCarrier(received);
  assert.equal(findPill('All').attrs['aria-selected'], 'true');
  assert.equal(rows().length, 2, 'no notification, structured or carrier row without a Google source');
  assert.deepEqual(Array.from(rows(), rowName), ['Fixture paired', 'Fixture paired']);
  assert.equal(rowTime(rows()[0]), '12000', 'the time is the Google source');
  assert.equal(snippet(rows()[0]), 'Paired RCS');
  rows()[0].onclick();
  assert.equal(asked.filter((m) => m.t === 'sms.thread').length, 0, 'the phone thread is never read');
  joinHistory(received);
  assert.deepEqual(bubbleWords(chat), [['Shared text'], ['Repeated'], ['Paired RCS']]);
  assert.deepEqual(bubbleClasses(chat), ['hub-bubble in text', 'hub-bubble in text', 'hub-bubble in rcs']);
  assert.equal(chat.children[1].children[1].children[0].children.some((n) => n.text === 'Earlier messages'), false);
  const legendOf = (root) => root.children[0].children[0].children.find((node) => node.class === 'hub-transport-legend');
  assert.equal(Array.from(legendOf(chat).children, (key) => key.children[1].text).join(), 'SMS,RCS');
  assert.deepEqual(Array.from(legendOf(chat).children, (key) => key.children[0].class), ['hub-swatch text', 'hub-swatch rcs']);
  assert.equal(legendOf(texts), undefined);
});

test('All joins one-to-one carrier and notification history by verified destination in phone mode, keeping group and ambiguous messages intact', () => {
  for (const googleState of ['disconnected', 'offline']) {
    const state = joinFixture(googleState);
    const { received, asked, paint, chat, rows, findPill } = inbox(state, { googleMessages: async () => true });
    paint(state);
    joinCarrier(received);
    assert.equal(findPill('All').attrs['aria-selected'], 'true');
    assert.equal(rows().length, 4, `${googleState}: the merged person, the other phone's notice and both groups`);
    rows()[0].onclick();
    assert.equal(asked.at(-1).t, 'sms.thread');
    assert.equal(asked.at(-1).id, 'carrier');
    joinHistory(received);
    assert.deepEqual(bubbleWords(chat), [
      ['Carrier only'], ['Shared text'], ['Repeated'], ['Repeated'],
      ['Notification-only text'],
    ], 'the same carrier and notification row works without Google Messages');
    assert.deepEqual(bubbleClasses(chat), [
      'hub-bubble in text', 'hub-bubble in text', 'hub-bubble in text', 'hub-bubble in text', 'hub-bubble in unknown',
    ]);
  }
  // Google Messages goes away while the row is open: the phone's own history takes over the same row.
  const state = joinFixture('connected');
  const { received, asked, paint, chat, rows } = inbox(state, { googleMessages: async () => true });
  paint(state);
  joinCarrier(received);
  rows()[0].onclick();
  state.googleMessages = null;
  paint(state);
  assert.equal(asked.filter((m) => m.t === 'sms.thread').length, 1);
  joinHistory(received);
  assert.deepEqual(bubbleWords(chat), [['Carrier only'], ['Shared text'], ['Repeated'], ['Repeated'], ['Notification-only text']]);
});

test('bubbles keep transport classes and hub status without transport labels, with one SMS and RCS legend', () => {
  const phone = 'fixture-phone';
  const dest = '+12025550100';
  const state = {
    ui: { chats: true },
    hub: { deviceId: phone, session: 1, messages: true, perm: { messages: { mms: true } } },
    googleMessages: {
      owner: phone, state: 'connected', enabled: true,
      rows: [{ id: 'paired', name: 'Fixture paired', addrs: [dest], at: 2000 }],
      history: { chat: 'paired', loaded: true, items: [
        { id: 'in-rcs', at: 1000, text: 'In RCS', me: false, transport: 'rcs' },
        { id: 'out-rcs', at: 1100, text: 'Out RCS', me: true, transport: 'rcs' },
        { id: 'in-sms', at: 1200, text: 'In SMS', me: false, transport: 'text' },
        { id: 'out-sms', at: 1300, text: 'Out SMS', me: true, transport: 'text' },
        { id: 'in-unknown', at: 1400, text: 'In unknown', me: false },
        { id: 'out-unknown', at: 1500, text: 'Out unknown', me: true, transport: 'other' },
        { id: 'failed-rcs', at: 1600, text: 'Failed RCS', me: true, transport: 'rcs', status: 'failed', error: 'No service' },
      ] },
    },
  };
  const { received, paint, texts, chat, rows, findPill } = inbox(state, { googleMessages: async () => true });
  paint(state);
  rows()[0].onclick();
  const bubbles = () => Array.from(chat.children[1].children[1].children[0].children)
    .filter((node) => String(node.class || '').startsWith('hub-bubble'));
  assert.deepEqual(bubbles().map((node) => node.class), [
    'hub-bubble in rcs',
    'hub-bubble out rcs',
    'hub-bubble in text',
    'hub-bubble out text',
    'hub-bubble in unknown',
    'hub-bubble out unknown',
    'hub-bubble out rcs failed',
  ]);
  const transportWords = new Set(['Text', 'RCS', 'Unknown transport']);
  assert.equal(bubbles().some((node) => node.children.some((child) => transportWords.has(child.text))), false);
  assert.deepEqual(Array.from(bubbles().at(-1).children, (child) => child.text), ['Failed RCS', 'Not sent: No service']);
  const legendOf = (root) => root.children[0].children[0].children.find((node) => node.class === 'hub-transport-legend');
  const legend = legendOf(chat);
  assert.equal(legendOf(texts), undefined);
  assert.deepEqual(Array.from(legend.children, (key) => [key.children[0].class, key.children[1].text]), [
    ['hub-swatch text', 'SMS'],
    ['hub-swatch rcs', 'RCS'],
  ]);
  assert.equal(legend.children.length, 2);
  received.get('sms.threads')({ items: [{ id: 'sms1', addrs: ['+12025550199'], name: 'Fixture texts', at: 50, snippet: 'List snippet' }] });
  findPill('Texts').onclick();
  assert.equal(legendOf(chat), undefined);
  assert.equal(legendOf(texts), legend);
  texts.children[0].children[1].children[0].onclick();
  received.get('sms.thread')({ id: 'sms1', items: [
    { id: 'bad', at: 300, body: 'Failed text', out: true, status: 'failed', error: 'No service' },
    { id: 'out', at: 200, body: 'Out text', out: true },
    { id: 'in', at: 100, body: 'In text', out: false },
  ] });
  const textBubbles = () => Array.from(texts.children[1].children[1].children.find((node) => node.class === 'hub-bubbles').children)
    .filter((node) => String(node.class || '').startsWith('hub-bubble'));
  assert.deepEqual(textBubbles().map((node) => node.class), [
    'hub-bubble in text',
    'hub-bubble out text',
    'hub-bubble out text failed',
  ]);
  assert.equal(textBubbles().some((node) => node.children.some((child) => transportWords.has(child.text))), false);
  assert.ok(textBubbles().at(-1).children.some((child) => child.text === 'Not sent: No service'));
});

test('one reply uses its exact Google conversation or an independently verified carrier route', async () => {
  const phone = 'fixture-phone';
  const dest = '+12025550100';
  const state = {
    ui: { chats: true },
    hub: { deviceId: phone, session: 1, messages: true, perm: { messages: { missing: [] } } },
    googleMessages: {
      owner: phone, state: 'connected', enabled: true,
      rows: [{ id: 'paired', addrs: [dest], reply: true, kind: 'sms', at: 1000 }],
      history: { chat: 'paired', loaded: true, items: [] },
    },
  };
  const google = [];
  let result = true;
  const { received, asked, replies, paint, chat, rows } = inbox(state, {
    async googleMessages(msg) {
      google.push(msg);
      // The helper dropped: the paired conversation is no longer available.
      if (result === 'not-dispatched') state.googleMessages = { owner: phone, enabled: true, state: 'offline', rows: [] };
      return result;
    },
  });
  paint(state);
  received.get('sms.threads')({ items: [{ id: 'carrier', addrs: [dest], at: 500 }] });
  assert.equal(rows().length, 1);
  rows()[0].onclick();
  assert.equal(asked.filter((x) => x.t === 'sms.thread').length, 0, 'Google mode never reads the phone thread');
  const composer = chat.children[1].children[3];
  const reply = async () => {
    composer.children[2].children[1].value = 'Synthetic reply';
    await composer.children[3].onclick();
  };
  const texts = () => asked.filter((x) => x.t === 'sms.send');
  await reply();
  assert.equal(google.at(-1).op, 'send');
  assert.equal(google.at(-1).chat, 'paired');
  assert.equal(texts().length, 0);
  result = false;
  await reply();
  assert.equal(google.length, 2);
  assert.equal(texts().length, 0, 'an unconfirmed dispatch must never be retried by SMS');
  result = 'not-dispatched';
  // Google reported this conversation as SMS, and it supplied the verified destination. It
  // remains eligible for one SMS if the helper drops even without a carrier thread.
  received.get('sms.threads')({ items: [] });
  await reply();
  assert.equal(google.length, 3);
  assert.equal(texts().length, 1);
  assert.equal(texts()[0].to, dest);
  assert.equal(texts()[0].phone.session, 1);
  state.googleMessages = { owner: phone, enabled: true, state: 'keychain-error', rows: [] };
  paint(state);
  await reply();
  assert.equal(google.length, 3);
  assert.equal(texts().length, 2);
  assert.equal(replies.length, 0);

  state.hub.session++;
  paint(state);
  await reply();
  assert.equal(texts().length, 2, 'a replacement phone session invalidates the selected address');
  state.hub.perm.messages.missing = ['send'];
  paint(state);
  await reply();
  assert.equal(texts().length, 2, 'carrier permission still gates the fallback');
});

test('live notification and structured Reply precede SMS, with unverified titles scoped to device and app', async () => {
  const phone = 'fixture-phone';
  const dest = '+12025550100';
  const app = 'com.google.android.apps.messaging';
  const active = { id: 'notice', app, title: 'Fixture', at: 200, body: 'Fixture body',
    from: phone, messagePhone: phone, messagePeer: dest, messageAt: 100, reply: true, replySession: 'session-one' };
  const state = {
    ui: { chats: true },
    hub: { deviceId: phone, session: 1, messages: true, perm: { messages: { missing: [] } } },
    notifs: { history: [active,
      { ...active, id: 'unknown-1', messagePeer: null, reply: false },
      { ...active, id: 'unknown-2', messagePeer: null, reply: false },
      { ...active, from: 'other-phone', id: 'unknown-3', messagePeer: null, reply: false },
    ] },
  };
  const { received, asked, replies, paint, chat, rows } = inbox(state);
  paint(state);
  received.get('sms.threads')({ items: [{ id: 'carrier', addrs: [dest], at: 100 }] });
  assert.equal(rows().length, 3, 'one verified contact and one unverified title per device');
  rows().at(-1).onclick();
  const composer = chat.children[1].children[3];
  async function reply() {
    composer.children[2].children[1].value = 'Fixture reply';
    await composer.children[3].onclick();
  }
  const texts = () => asked.filter((x) => x.t === 'sms.send');
  await reply();
  assert.equal(replies.length, 1);
  assert.ok(replies[0].id === active.id && replies[0].from === phone && replies[0].replySession === active.replySession);
  assert.equal(texts().length, 0);
  state.chatsMessaging = true;
  state.chats = [{ key: 'structured', app, name: 'Fixture', messagePeer: dest, from: phone,
    replySession: 'r:fixture', reply: true, at: 200, items: [{ text: 'Fixture body', at: 100 }] }];
  paint(state);
  await reply();
  assert.equal(replies.length, 2);
  assert.ok(replies[1].chat === 'structured' && replies[1].from === phone && replies[1].replySession === 'r:fixture');
  assert.equal(texts().length, 0);
  state.chats[0].reply = false;
  paint(state);
  await reply();
  assert.equal(texts().length, 1);
});

test('a not-dispatched result for a replaced Google conversation does not send by SMS', async () => {
  const phone = 'fixture-phone';
  const dest = '+12025550100';
  const state = {
    ui: { chats: true },
    hub: { deviceId: phone, session: 1, messages: true, perm: { messages: {} } },
    googleMessages: {
      owner: phone, state: 'connected', enabled: true,
      rows: [{ id: 'first', addrs: [dest], reply: true, kind: 'sms', at: 100 }],
      history: { chat: 'first', loaded: true, items: [] },
    },
  };
  let settle;
  const { asked, paint, chat, rows } = inbox(state, {
    googleMessages: (msg) => msg.op === 'send' ? new Promise((resolve) => { settle = resolve; }) : Promise.resolve(true),
  });
  paint(state);
  rows()[0].onclick();
  const composer = chat.children[1].children[3];
  composer.children[2].children[1].value = 'Fixture draft';
  const sending = composer.children[3].onclick();
  state.googleMessages.rows[0].id = 'replacement';
  state.googleMessages.history.chat = 'replacement';
  paint(state);
  settle('not-dispatched');
  await sending;
  assert.equal(asked.filter((m) => m.t === 'sms.send').length, 0);
  assert.ok(composer.children[2].children[1].value);
});

test('late photo conversion cannot populate or send in another conversation or replacement phone session', async () => {
  const phone = 'fixture-phone';
  const state = {
    ui: { chats: true },
    hub: { deviceId: phone, session: 1, messages: true, perm: { messages: { mms: true } } },
  };
  let finish;
  class FileReader {
    readAsDataURL() { finish = () => { this.result = 'data:image/jpeg;base64,AA=='; this.onload(); }; }
  }
  class Image {
    constructor() { this.naturalWidth = this.naturalHeight = 1; }
    set src(_) { this.onload(); }
  }
  const document = { createElement: () => ({
    getContext: () => ({ fillRect() {}, drawImage() {} }), toDataURL: () => 'data:image/jpeg;base64,AA==',
  }) };
  const { received, asked, paint, chat, rows } = inbox(state, {}, { FileReader, Image, document });
  const load = () => received.get('sms.threads')({ items: [
    { id: 'first', addrs: ['+12025550100'], at: 200 },
    { id: 'second', addrs: ['+12025550101'], at: 100 },
  ] });
  paint(state);
  load();
  rows()[0].onclick();
  const composer = chat.children[1].children[3];
  const input = composer.children[4];
  const chip = composer.children[2].children[0];
  const start = () => { input.files = [{ type: 'image/jpeg' }]; input.onchange(); };
  const end = async () => { finish(); await Promise.resolve(); };
  start();
  rows()[1].onclick();
  await end();
  assert.equal(chip.hidden, true);
  start();
  state.hub.session++;
  paint(state);
  load();
  rows()[1].onclick();
  await end();
  assert.equal(chip.hidden, true);
  await composer.children[3].onclick();
  assert.equal(asked.filter((m) => m.t === 'sms.send').length, 0);
  start();
  await end();
  assert.equal(chip.hidden, false);
  await composer.children[3].onclick();
  assert.equal(asked.filter((m) => m.t === 'sms.send').length, 1);
});

const fire = (node, type, event = {}) => { for (const fn of node.listeners?.[type] || []) fn(event); };
const hints = (chat) => Array.from(chat.children[1].children[1].children[0].children)
  .filter((node) => node.class === 'hint').map((node) => node.text);

test('a notification draft keeps its pinned offer when a newer same-title notice arrives, and keeps the draft on refusal', async () => {
  const app = 'com.whatsapp';
  const first = { id: 'n1', app, title: 'Fixture title', body: 'First body', at: 100, from: 'phone-a', reply: true, replySession: 's1' };
  const state = {
    ui: { chats: true },
    hub: { deviceId: 'phone-a', session: 1, messages: true, perm: { messages: {} } },
    notifs: { history: [first] },
  };
  let refuse = false;
  const sent = [];
  const { paint, chat, rows } = inbox(state, { notifReply: (msg) => { sent.push(msg); return !refuse; } });
  paint(state);
  rows()[0].onclick();
  const composer = chat.children[1].children[3];
  const box = composer.children[2].children[1];
  box.value = 'Synthetic draft';
  fire(box, 'input');
  state.notifs.history = [{ ...first, id: 'n2', body: 'Newer body', at: 200, from: 'phone-b', replySession: 's2' }, first];
  paint(state);
  await composer.children[3].onclick();
  assert.equal(sent.length, 1);
  assert.ok(sent[0].id === 'n1' && sent[0].from === 'phone-a' && sent[0].replySession === 's1', 'the draft stays on its pinned offer');
  assert.equal(box.value, '');

  const newer = state.notifs.history[0];
  state.notifs.history = [first];
  paint(state);
  box.value = 'Second draft';
  fire(box, 'input');
  state.notifs.history = [newer, { ...first, reply: false }];
  paint(state);
  await composer.children[3].onclick();
  assert.equal(sent.length, 1, 'an expired pinned offer is never retargeted to the newer notice');
  assert.equal(box.value, 'Second draft', 'the draft is kept');
  assert.equal(hints(chat).length, 1, 'the failure is shown');

  box.value = '';
  fire(box, 'input');
  box.value = 'Third draft';
  fire(box, 'input');
  refuse = true;
  await composer.children[3].onclick();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].id, 'n2');
  assert.equal(box.value, 'Third draft', 'a refused Reply keeps the draft');
  assert.equal(hints(chat).length, 1, 'and shows the failure');
});

test('a New Message picture cannot move to a different To while it converts or after it is attached', async () => {
  const state = { hub: { deviceId: 'fixture-phone', session: 1, messages: true, perm: { messages: { mms: true } } } };
  let finish;
  class FileReader {
    readAsDataURL() { finish = () => { this.result = 'data:image/jpeg;base64,AA=='; this.onload(); }; }
  }
  class Image {
    constructor() { this.naturalWidth = this.naturalHeight = 1; }
    set src(_) { this.onload(); }
  }
  const document = { createElement: () => ({
    getContext: () => ({ fillRect() {}, drawImage() {} }), toDataURL: () => 'data:image/jpeg;base64,AA==',
  }) };
  const { asked, paint, texts } = inbox(state, {}, { FileReader, Image, document });
  paint(state);
  texts.children[0].children[0].children[1].onclick();
  const conv = texts.children[1];
  const to = conv.children[0].children[0];
  const compose = conv.children[3];
  const chip = compose.children[2].children[0];
  const box = compose.children[2].children[1];
  const start = () => { compose.children[4].files = [{ type: 'image/jpeg' }]; compose.children[4].onchange(); };
  const end = async () => { finish(); await Promise.resolve(); };
  to.value = '+12025550100';
  start();
  to.value = '+12025550101';
  fire(to, 'input');
  await end();
  assert.equal(chip.hidden, true, 'conversion finishing after a To edit is dropped');
  start();
  await end();
  assert.equal(chip.hidden, false);
  to.value = '+12025550100';
  fire(to, 'input');
  box.value = 'Synthetic text';
  compose.children[3].onclick();
  const sends = asked.filter((m) => m.t === 'sms.send');
  assert.equal(sends.length, 1);
  assert.equal(sends[0].to, '+12025550100');
  assert.equal(sends[0].image, undefined, 'the picture attached for the first To is not transferred');
});

test('a structured conversation fully matched to carrier history keeps its live phone Reply ahead of SMS', async () => {
  const phone = 'fixture-phone';
  const dest = '+12025550100';
  const app = 'com.google.android.apps.messaging';
  const state = {
    ui: { chats: true }, chatsMessaging: true,
    hub: { deviceId: phone, session: 1, messages: true, perm: { messages: {} } },
    chats: [{ key: 'structured', app, name: 'Fixture', messagePeer: dest, from: phone, replySession: 'r:live', reply: true, at: 100, items: [] }],
  };
  const { received, asked, replies, paint, chat, rows } = inbox(state);
  paint(state);
  received.get('sms.threads')({ items: [{ id: 'carrier', addrs: [dest], at: 100 }] });
  assert.equal(rows().length, 1);
  rows()[0].onclick();
  received.get('sms.thread')({ id: 'carrier', items: [{ id: 's1', at: 100, body: 'Shared text' }] });
  assert.deepEqual(bubbleWords(chat), [['Shared text']], 'no duplicated history');
  const composer = chat.children[1].children[3];
  composer.children[2].children[1].value = 'Synthetic reply';
  fire(composer.children[2].children[1], 'input');
  await composer.children[3].onclick();
  assert.equal(replies.length, 1);
  assert.ok(replies[0].chat === 'structured' && replies[0].replySession === 'r:live');
  assert.equal(asked.filter((m) => m.t === 'sms.send').length, 0);
});

test('not-dispatched does not send SMS when the same Google conversation is writable again', async () => {
  const phone = 'fixture-phone';
  const dest = '+12025550100';
  const state = {
    ui: { chats: true },
    hub: { deviceId: phone, session: 1, messages: true, perm: { messages: {} } },
    googleMessages: {
      owner: phone, state: 'connected', enabled: true,
      rows: [{ id: 'paired', addrs: [dest], reply: true, kind: 'sms', at: 100 }],
      history: { chat: 'paired', loaded: true, items: [] },
    },
  };
  const { received, asked, paint, chat, rows } = inbox(state, {
    googleMessages: async (msg) => msg.op === 'send' ? 'not-dispatched' : true,
  });
  paint(state);
  received.get('sms.threads')({ items: [{ id: 'carrier', addrs: [dest], at: 50 }] });
  assert.equal(rows().length, 1);
  rows()[0].onclick();
  assert.equal(asked.filter((m) => m.t === 'sms.thread').length, 0);
  const composer = chat.children[1].children[3];
  composer.children[2].children[1].value = 'Synthetic draft';
  await composer.children[3].onclick();
  assert.equal(asked.filter((m) => m.t === 'sms.send').length, 0);
  assert.equal(composer.children[2].children[1].value, 'Synthetic draft');
});

test('a group with an unresolved member is never sent to the resolved subset', () => {
  const state = { hub: { deviceId: 'fixture-phone', session: 1, messages: true, perm: { messages: { mms: true } } } };
  const { received, asked, paint, texts } = inbox(state);
  paint(state);
  received.get('sms.threads')({ items: [{ id: 'g', group: true, unresolved: true, addrs: ['+12025550100', '+12025550101'], at: 100 }] });
  texts.children[0].children[1].children[0].onclick();
  const compose = texts.children[1].children[3];
  compose.children[2].children[1].value = 'Synthetic group text';
  compose.children[3].onclick();
  assert.equal(asked.filter((m) => m.t === 'sms.send').length, 0);
  assert.equal(compose.hidden, true);
});

test('matching older history cannot remove a new send before its failure receipt', () => {
  const dest = '+12025550100';
  const state = {
    ui: { chats: true },
    hub: { deviceId: 'fixture-phone', session: 1, messages: true, perm: { messages: { mms: true } } },
  };
  const { received, asked, paint, chat, rows } = inbox(state);
  paint(state);
  received.get('sms.threads')({ items: [{ id: 'carrier', addrs: [dest], at: 100 }] });
  rows()[0].onclick();
  received.get('sms.thread')({ id: 'carrier', items: [] });
  const composer = chat.children[1].children[3];
  composer.children[2].children[1].value = 'Same text';
  composer.children[3].onclick();
  const send = asked.findLast((m) => m.t === 'sms.send');
  received.get('sms.new')({ thread: 'carrier', msg: { id: 's-old', at: Date.now() - 60000, body: 'Same text', out: true } });
  received.get('sms.sent')({ ref: send.ref, ok: false, error: 'No service' });
  const failed = bubbleWords(chat).filter((b) => b.some((t) => typeof t === 'string' && t.startsWith('Not sent')));
  assert.equal(failed.length, 1, 'the failed send keeps its visible failure row');
});

test('a captioned attachment MMS does not collapse into a plain text projection', () => {
  const dest = '+12025550100';
  const app = 'com.google.android.apps.messaging';
  const state = {
    ui: { chats: true }, chatsMessaging: true,
    hub: { deviceId: 'fixture-phone', session: 1, messages: true, perm: { messages: {} } },
    chats: [{ key: 'structured', app, name: 'Fixture', messagePeer: dest, at: 5000, items: [{ id: 'x', text: 'Caption', at: 5000 }] }],
  };
  const { received, paint, chat, rows } = inbox(state);
  paint(state);
  received.get('sms.threads')({ items: [{ id: 'carrier', addrs: [dest], at: 5000 }] });
  rows()[0].onclick();
  received.get('sms.thread')({ id: 'carrier', items: [{ id: 'm1', at: 5000, body: 'Caption', attachment: true, parts: [] }] });
  assert.equal(bubbleWords(chat).length, 2);
});

test('a draft follows a newer offer of its proven conversation only, and is never discarded', async () => {
  const phone = 'fixture-phone';
  const peer = '+12025550100';
  const app = 'com.google.android.apps.messaging';
  const first = { id: 'n1', app, title: 'Fixture', body: 'Fixture body', at: 100, from: phone, messagePhone: phone,
    messagePeer: peer, messageAt: 100, reply: true, replySession: 's1' };
  const state = {
    ui: { chats: true },
    hub: { deviceId: phone, session: 1, messages: true, perm: { messages: { missing: ['send'] } } },
    notifs: { history: [first] },
  };
  const sent = [];
  const { asked, paint, chat, rows } = inbox(state, { notifReply: (msg) => { sent.push(msg); return true; } });
  paint(state);
  rows()[0].onclick();
  const composer = chat.children[1].children[3];
  const box = composer.children[2].children[1];
  const type = (text) => { box.value = ''; fire(box, 'input'); box.value = text; fire(box, 'input'); };
  type('Synthetic draft');
  // The phone re-posts the same conversation: a new notification and a new reply session.
  const second = { ...first, id: 'n2', at: 200, messageAt: 200, replySession: 's2' };
  state.notifs.history = [second, { ...first, reply: false }];
  paint(state);
  await composer.children[3].onclick();
  assert.equal(sent.length, 1, 'the draft stays sendable');
  assert.ok(sent[0].id === 'n2' && sent[0].from === phone && sent[0].replySession === 's2');
  assert.equal(box.value, '');

  type('Second draft');
  const stale = { ...second, reply: false };
  const cases = [
    ['another phone', [{ ...second, id: 'n3', from: 'other-phone', messagePhone: 'other-phone', replySession: 's3' }, stale]],
    ['another peer', [{ ...second, id: 'n4', messagePeer: '+12025550101', replySession: 's4' }, stale]],
    ['an unverified same title', [{ ...second, id: 'n5', messagePeer: null, messagePhone: null, replySession: 's5' }, stale]],
  ];
  for (const [label, history] of cases) {
    state.notifs.history = history;
    paint(state);
    await composer.children[3].onclick();
    assert.equal(sent.length, 1, `never retargeted to ${label}`);
    assert.equal(box.value, 'Second draft', `the draft is kept (${label})`);
  }
  state.notifs.history = [{ ...second, id: 'n6', replySession: 's6' }, stale];
  paint(state);
  await composer.children[3].onclick();
  assert.equal(sent.length, 2, 'the same proven conversation is still sendable');
  assert.ok(sent[1].id === 'n6' && sent[1].replySession === 's6');

  type('Third draft');
  // The same phone on a new session: the pinned draft is refused, never carried, and its text stays.
  state.notifs.history = [{ ...second, id: 'n7', replySession: 's7' }, { ...second, id: 'n6', replySession: 's6', reply: false }];
  state.hub.session = 2;
  paint(state);
  await composer.children[3].onclick();
  assert.equal(sent.length, 2, 'never carried across a replacement phone session');
  assert.equal(box.value, 'Third draft', 'a same-phone session change keeps the typed draft');
  assert.equal(asked.filter((m) => m.t === 'sms.send').length, 0, 'never retried by SMS');
});

test('ordinary Texts sends and reads carry their phone; a receipt without a contact repaints and reloads', () => {
  const timers = [];
  const state = { hub: { deviceId: 'fixture-phone', session: 1, messages: true, perm: { messages: { mms: true } } } };
  const { received, asked, paint, texts } = inbox(state, {}, { setTimeout: (fn) => { timers.push(fn); return timers.length; } });
  paint(state);
  const reads = asked.filter((m) => m.t === 'sms.threads');
  assert.ok(reads.length >= 1 && reads.every((m) => m.phone && m.phone.deviceId === 'fixture-phone' && m.phone.session === 1));
  received.get('sms.threads')({ items: [{ id: 't1', addrs: ['+12025550100'], at: 100 }] });
  texts.children[0].children[1].children[0].onclick();
  assert.ok(asked.filter((m) => m.t === 'sms.thread').every((m) => m.phone?.session === 1), 'history reads carry the phone');
  texts.children[0].children[0].children[1].onclick();
  const conv = texts.children[1];
  const to = conv.children[0].children[0];
  const compose = conv.children[3];
  to.value = '+12025550102';
  compose.children[2].children[1].value = 'Synthetic text';
  compose.children[3].onclick();
  const send = asked.findLast((m) => m.t === 'sms.send');
  assert.ok(send && send.phone.deviceId === 'fixture-phone' && send.phone.session === 1, 'an ordinary send names its phone');
  const before = asked.filter((m) => m.t === 'sms.threads').length;
  state.hub.session = 2;
  assert.doesNotThrow(() => received.get('sms.sent')({ ref: send.ref, ok: true }));
  timers.splice(0).forEach((fn) => fn());
  const after = asked.filter((m) => m.t === 'sms.threads');
  assert.equal(after.length, before + 1, 'the new conversation is reloaded');
  assert.equal(after.at(-1).phone.session, 1, 'asked of the phone session that sent it');
});

test('a refused carrier request marks its send failed rather than leaving it sending', async () => {
  const state = { hub: { deviceId: 'fixture-phone', session: 1, messages: true, perm: { messages: { mms: true } } } };
  const { received, asked, paint, texts } = inbox(state, {}, { askResult: (m) => m.t !== 'sms.send' });
  paint(state);
  received.get('sms.threads')({ items: [{ id: 't1', addrs: ['+12025550100'], at: 100 }] });
  texts.children[0].children[1].children[0].onclick();
  received.get('sms.thread')({ id: 't1', items: [] });
  const compose = texts.children[1].children[3];
  compose.children[2].children[1].value = 'Synthetic text';
  compose.children[3].onclick();
  await new Promise((r) => setImmediate(r));
  const shown = JSON.stringify(texts.children[1].children[1], (k, v) => (k === 'listeners' ? undefined : v));
  assert.match(shown, /Not sent/, 'the refusal is shown, not retried');
  assert.equal(asked.filter((m) => m.t === 'sms.send').length, 1);
});

test('an oversized group is refused with its note and never cut down to 20', () => {
  const state = { hub: { deviceId: 'fixture-phone', session: 1, messages: true, perm: { messages: { mms: true } } } };
  const { received, asked, paint, texts } = inbox(state);
  paint(state);
  const many = Array.from({ length: 21 }, (_, i) => `+120255501${String(i).padStart(2, '0')}`);
  received.get('sms.threads')({ items: [{ id: 'g', group: true, addrs: many, at: 100 }] });
  texts.children[0].children[1].children[0].onclick();
  const conv = texts.children[1];
  const compose = conv.children[3];
  compose.children[2].children[1].value = 'Synthetic group text';
  compose.children[3].onclick();
  assert.equal(asked.filter((m) => m.t === 'sms.send').length, 0, 'an existing 21-member group is refused');
  assert.equal(conv.children[2].hidden, false, 'with its note');

  texts.children[0].children[0].children[1].onclick();
  const to = conv.children[0].children[0];
  to.value = many.join(', ');
  fire(to, 'input');
  assert.equal(conv.children[2].hidden, false, 'New Message shows the note for 21 recipients');
  compose.children[2].children[1].value = 'Synthetic group text';
  compose.children[3].onclick();
  assert.equal(asked.filter((m) => m.t === 'sms.send').length, 0, 'a 21-recipient New Message is refused');
  assert.equal(compose.children[2].children[1].value, 'Synthetic group text', 'its text is kept');
  to.value = many.slice(0, 20).join(', ');
  fire(to, 'input');
  compose.children[3].onclick();
  const sends = asked.filter((m) => m.t === 'sms.send');
  assert.equal(sends.length, 1);
  assert.equal(sends[0].addrs.length, 20, 'exactly 20 is sent whole');
});

test('a same-phone reconnect keeps the Texts draft, the open conversation and unsent bubbles; another phone clears them', async () => {
  const phone = 'fixture-phone';
  const state = { hub: { deviceId: phone, session: 1, messages: true, perm: { messages: { mms: true } } } };
  const { received, asked, paint, texts } = inbox(state, {}, { askResult: (m) => m.t !== 'sms.send' });
  paint(state);
  const threads = () => received.get('sms.threads')({ items: [{ id: 't1', addrs: ['+12025550100'], at: 100 }] });
  threads();
  texts.children[0].children[1].children[0].onclick();
  received.get('sms.thread')({ id: 't1', items: [] });
  const conv = texts.children[1];
  const compose = conv.children[3];
  const box = compose.children[2].children[1];
  box.value = 'Synthetic refused';
  compose.children[3].onclick();
  await new Promise((r) => setImmediate(r));
  const shown = () => JSON.stringify(conv.children[1], (k, v) => (k === 'listeners' ? undefined : v));
  assert.match(shown(), /Not sent/);
  box.value = 'Synthetic draft';
  // The same phone drops and comes back: two session changes, no device ID in between.
  state.hub = { ...state.hub, deviceId: '', session: 2, messages: false };
  paint(state);
  state.hub = { ...state.hub, deviceId: phone, session: 3, messages: true };
  paint(state);
  assert.equal(box.value, 'Synthetic draft', 'the draft survives a same-phone reconnect');
  assert.equal(conv.hidden, false, 'the conversation stays open');
  const reread = asked.filter((m) => m.t === 'sms.thread' && m.phone.session === 3);
  assert.ok(reread.length === 1 && reread[0].id === 't1', 'the open conversation is read again from the new session');
  threads();
  received.get('sms.thread')({ id: 't1', items: [] });
  assert.match(shown(), /Synthetic refused/, 'the unsent bubble is kept');
  assert.match(shown(), /Not sent/);
  state.hub = { ...state.hub, deviceId: 'other-phone', session: 4 };
  paint(state);
  assert.equal(box.value, '', 'another phone never inherits the draft');
  assert.equal(conv.hidden, true, 'another phone closes the conversation');
  assert.doesNotMatch(shown(), /Synthetic refused/);
});

test('with the Chats switch off, an open chat and its draft outlast a phone drop and a Google Messages outage; another phone clears them', async () => {
  const phone = 'fixture-phone';
  const dest = '+12025550100';
  const gm = (row) => ({ owner: phone, state: 'connected', enabled: true, rows: [row], history: { chat: row.id, loaded: true, items: [] } });
  const paired = { id: 'paired', addrs: [dest], reply: true, at: 1000 };
  const group = { id: 'group', name: 'Synthetic group', addrs: [dest, '+12025550101'], group: true, reply: true, at: 1000 };
  const hub = { deviceId: phone, session: 1, messages: true, perm: { messages: { missing: [] } } };
  const open = (row) => {
    // No ui.chats: only the paired Google Messages shows the chats.
    const state = { hub: { ...hub }, googleMessages: gm(row) };
    const google = [];
    const page = inbox(state, { async googleMessages(msg) { google.push(msg); return true; } });
    page.paint(state);
    page.findPill('All').onclick(); // a pill the user chose is not picked again by itself
    page.rows()[0].onclick();
    const conv = page.chat.children[1];
    const composer = conv.children[3];
    const box = composer.children[2].children[1];
    return { ...page, state, google, conv, composer, box };
  };

  // The same phone drops and comes back; its Google Messages view goes and returns with it.
  const one = open(paired);
  one.box.value = 'Synthetic chat draft';
  one.state.hub = { ...hub, deviceId: '', session: 2, messages: false };
  one.state.googleMessages = null;
  one.paint(one.state);
  assert.equal(one.chat.hidden, true, 'no chats while the phone is away');
  one.state.hub = { ...hub, session: 3 };
  one.state.googleMessages = { owner: phone, state: 'connecting', enabled: true, rows: [] };
  one.paint(one.state);
  one.state.googleMessages = gm(paired);
  one.paint(one.state);
  assert.equal(one.box.value, 'Synthetic chat draft', 'the draft survives a same-phone reconnect');
  assert.equal(one.findPill('All').attrs['aria-selected'], 'true', 'the chosen pill is back');
  assert.ok(!one.chat.hidden && !one.conv.hidden, 'the conversation is open again');
  await one.composer.children[3].onclick();
  const sent = one.google.filter((m) => m.op === 'send');
  assert.ok(sent.length === 1 && sent[0].chat === 'paired' && sent[0].text === 'Synthetic chat draft', 'the draft goes to its own conversation');
  one.box.value = 'Synthetic second draft';
  one.state.hub = { ...hub, deviceId: '', session: 4, messages: false };
  one.state.googleMessages = null;
  one.paint(one.state);
  one.state.hub = { ...hub, deviceId: 'other-phone', session: 5 };
  one.state.googleMessages = { ...gm(paired), owner: 'other-phone' };
  one.paint(one.state);
  assert.equal(one.box.value, '', 'another phone never inherits the draft');
  assert.ok(one.chat.hidden || one.conv.hidden, 'another phone never shows the conversation');

  // The phone stays; its Google Messages helper drops out and returns.
  const two = open(group);
  two.box.value = 'Synthetic group draft';
  for (const state of ['connecting', 'offline']) {
    two.state.googleMessages = { owner: phone, state, enabled: true, rows: [] };
    two.paint(two.state);
    assert.equal(two.chat.hidden, true);
  }
  two.state.googleMessages = gm(group);
  two.paint(two.state);
  assert.equal(two.box.value, 'Synthetic group draft', 'the draft survives a Google Messages outage');
  assert.ok(!two.chat.hidden && !two.conv.hidden, 'the conversation is open again');
});

test('All collapses Chat and Texts for one verified person across national and E.164 forms, in time order and route priority', async () => {
  const phone = 'fixture-phone';
  const app = 'com.google.android.apps.messaging';
  const order = (chat) => Array.from(chat.children[1].children[1].children[0].children)
    .filter((node) => node.class?.startsWith('hub-bubble')).map((node) => node.children[0].text);
  const hub = () => ({ deviceId: phone, session: 1, messages: true, perm: { messages: { missing: [] } } });

  // A national messagePeer under this phone's NANP context joins the E.164 carrier thread. An
  // unusable peer with no address, a group and a display name alone never join it.
  const state = {
    ui: { chats: true }, hub: hub(), chatsMessaging: true,
    chats: [
      { key: 'national-peer', app, name: 'Fixture person', messagePeer: '2025550100', from: phone,
        replySession: 'r:fixture', reply: true, at: 2500,
        items: [{ id: 'r1', text: 'Chat one', at: 1500 }, { id: 'r2', text: 'Chat two', at: 2500 }] },
      { key: 'unusable-peer', app, name: 'Fixture person', messagePeer: 'not-a-number', at: 3000,
        items: [{ id: 'u1', text: 'Unverified', at: 3000 }] },
      { key: 'group', app, name: 'Fixture person', group: true, messagePeer: '+12025550100', at: 50,
        items: [{ id: 'g1', text: 'Group', at: 50 }] },
    ],
  };
  const one = inbox(state);
  one.paint(state);
  one.received.get('sms.threads')({ nanp: true, items: [
    { id: 'carrier', addrs: ['+12025550100'], e164: '+12025550100', name: 'Fixture person', at: 2000, snippet: 'Text two' },
  ] });
  assert.equal(one.rows().length, 3, 'one merged person, the unverified chat and the group');
  one.rows()[1].onclick();
  assert.equal(one.asked.at(-1).t, 'sms.thread');
  assert.equal(one.asked.at(-1).id, 'carrier');
  one.received.get('sms.thread')({ id: 'carrier', items: [
    { id: 's2', at: 2000, body: 'Text two', out: true },
    { id: 's1', at: 1000, body: 'Text one' },
  ] });
  assert.deepEqual(order(one.chat), ['Text one', 'Chat one', 'Text two', 'Chat two']);
  const composer = one.chat.children[1].children[3];
  const reply = async (page, c) => {
    c.children[2].children[1].value = 'Synthetic reply';
    await c.children[3].onclick();
  };
  const texts = (page) => page.asked.filter((x) => x.t === 'sms.send');
  await reply(one, composer);
  assert.equal(one.replies.length, 1, 'the live exact phone Reply goes first');
  assert.equal(one.replies[0].chat, 'national-peer');
  assert.equal(texts(one).length, 0);
  state.chats[0].reply = false;
  state.chats[0].replySession = undefined;
  one.paint(state);
  await reply(one, composer);
  assert.equal(one.replies.length, 1);
  assert.equal(texts(one).length, 1, 'then exactly one SMS to the verified destination');
  assert.equal(texts(one)[0].to, '+12025550100');

  // An unusable peer on a paired Google row falls through to its verified E.164 address, which
  // joins the national carrier thread. Writable RCS goes first; an unconfirmed send is never retried by SMS.
  const google = [];
  let result = true;
  const paired = {
    ui: { chats: true }, hub: hub(),
    googleMessages: {
      owner: phone, state: 'connected', enabled: true,
      rows: [{ id: 'paired', name: 'Fixture person', messagePeer: 'not-a-number', addrs: ['+12025550111'], reply: true, kind: 'sms', at: 3000 }],
      history: { chat: 'paired', loaded: true, items: [{ id: 'h1', at: 1500, text: 'RCS one', me: false, transport: 'rcs' }] },
    },
  };
  const two = inbox(paired, { async googleMessages(msg) { google.push(msg); return msg.op === 'send' ? result : true; } });
  two.paint(paired);
  two.received.get('sms.threads')({ nanp: true, items: [
    { id: 'carrier-national', addrs: ['2025550111'], e164: '+12025550111', name: 'Fixture person', at: 2000, snippet: 'SMS two' },
  ] });
  assert.equal(two.rows().length, 1, 'the paired row and the national carrier thread are one person');
  two.rows()[0].onclick();
  assert.equal(two.asked.filter((x) => x.t === 'sms.thread').length, 0, 'Google mode never reads the phone thread');
  two.received.get('sms.thread')({ id: 'carrier-national', items: [
    { id: 't2', at: 2000, body: 'SMS two' }, { id: 't1', at: 1000, body: 'SMS one' },
  ] });
  assert.deepEqual(order(two.chat), ['RCS one'], 'Google history alone');
  const pairedComposer = two.chat.children[1].children[3];
  await reply(two, pairedComposer);
  const sends = () => google.filter((x) => x.op === 'send');
  assert.equal(sends().length, 1);
  assert.equal(sends()[0].chat, 'paired');
  assert.equal(sends()[0].allowCarrier, true);
  result = false;
  await reply(two, pairedComposer);
  assert.equal(sends().length, 2);
  assert.equal(texts(two).length, 0, 'an uncertain dispatch is never repeated by SMS');

  // Phone mode: the same national carrier thread and its E.164 form are one row with the phone's history.
  paired.googleMessages = { ...paired.googleMessages, state: 'disconnected', rows: [] };
  two.paint(paired);
  assert.equal(two.rows().length, 1);
  assert.equal(two.asked.at(-1).t, 'sms.thread');
  assert.equal(two.asked.at(-1).id, 'carrier-national');
  two.received.get('sms.thread')({ id: 'carrier-national', items: [
    { id: 't2', at: 2000, body: 'SMS two' }, { id: 't1', at: 1000, body: 'SMS one' },
  ] });
  assert.deepEqual(order(two.chat), ['SMS one', 'SMS two']);
});

test('an unknown transport never takes the RCS fill, and the legend shows once and only on SMS or RCS lists', () => {
  const phone = 'fixture-phone';
  const dest = '+12025550100';
  const state = {
    ui: { chats: true }, chatsMessaging: true,
    hub: { deviceId: phone, session: 1, messages: true, perm: { messages: { mms: true } } },
    chats: [
      { key: 'rcs', app: 'com.google.android.apps.messaging', appName: 'Messages', name: 'Fixture contact', group: false, messagePeer: dest, at: 2000,
        items: [{ at: 1500, from: 'Fixture contact', text: 'Chat in', me: false }, { at: 2000, from: '', text: 'Chat out', me: true }] },
      { key: 'wa', app: 'com.whatsapp', appName: 'WhatsApp', name: 'Fixture other app', group: false, at: 900,
        items: [{ at: 800, from: 'Fixture other app', text: 'App in', me: false }, { at: 900, from: '', text: 'App out', me: true }] },
    ],
  };
  const { received, paint, texts, chat, rows, findPill } = inbox(state);
  paint(state);
  received.get('sms.threads')({ nanp: true, items: [{ id: 'carrier', addrs: ['(202) 555-0100'], e164: dest, name: 'Fixture contact', at: 1000, snippet: 'Text in' }] });
  const legendsOf = (root) => root.children[0].children[0].children.filter((node) => node.class === 'hub-transport-legend');
  const bubbles = () => Array.from(chat.children[1].children[1].children[0].children)
    .filter((node) => String(node.class || '').startsWith('hub-bubble')).map((node) => node.class);
  const named = (name) => rows().find((row) => row.children[1].children[0].children[0].text === name);
  findPill('All').onclick();
  paint(state);
  paint(state);
  assert.equal(legendsOf(chat).length, 1, 'repainting keeps one legend');
  assert.equal(legendsOf(texts).length, 0);
  const legend = legendsOf(chat)[0];
  assert.equal(!!legend.hidden, false);
  named('Fixture contact').onclick();
  received.get('sms.thread')({ id: 'carrier', items: [{ id: 's1', at: 1000, body: 'Text in' }] });
  assert.deepEqual(bubbles(), ['hub-bubble in text', 'hub-bubble in unknown', 'hub-bubble out unknown']);
  findPill('Messages (Chat)').onclick();
  assert.equal(legend.hidden, false);
  findPill('WhatsApp').onclick();
  assert.equal(legend.hidden, true, 'no SMS and RCS legend on another app');
  named('Fixture other app').onclick();
  assert.deepEqual(bubbles(), ['hub-bubble in', 'hub-bubble out'], 'another app keeps the plain bubbles');
  findPill('Texts').onclick();
  assert.equal(legend.hidden, false);
  assert.deepEqual([legendsOf(texts).length, legendsOf(chat).length], [1, 0]);
  findPill('All').onclick();
  assert.equal(legend.hidden, false);
  assert.deepEqual([legendsOf(texts).length, legendsOf(chat).length], [0, 1]);
});

test('transport colours are fixed tokens that hold for every accent, and the legend has its own row', () => {
  const css = fs.readFileSync(require.resolve('../phonehub.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g), (m) => [m[1].trim().replace(/\s+/g, ' '), m[2].trim().replace(/\s+/g, ' ')]);
  const body = (selector) => rules.filter(([sel]) => sel.split(',').map((part) => part.trim()).includes(selector)).map(([, text]) => text).join(' ');
  const transport = rules.filter(([sel]) => /\.hub-(?:bubble|swatch)[^,]*\.(?:rcs|text|unknown)\b/.test(sel));
  assert.ok(transport.length >= 5);
  for (const [sel, text] of transport) assert.doesNotMatch(text, /--accent/, `${sel} must not follow the configurable accent`);
  const tokens = body('.hub-bubbles');
  const rcs = /--msg-rcs:\s*(#[0-9a-f]{6})\b/i.exec(tokens)?.[1];
  assert.ok(rcs, 'RCS is a fixed colour');
  assert.match(tokens, /--msg-sms:\s*var\(--good\)/);
  assert.ok(body('.hub-transport-legend').includes(`--msg-rcs: ${rcs}`), 'the legend swatches use the same tokens as the bubbles');
  assert.match(body('.hub-bubble.out:not(.failed).rcs'), /background:\s*var\(--msg-rcs\)/);
  assert.match(body('.hub-swatch.rcs'), /background:\s*var\(--msg-rcs\)/);
  assert.match(body('.hub-bubble.out:not(.failed).text'), /background:\s*var\(--msg-sms\)/);
  assert.match(body('.hub-swatch.text'), /background:\s*var\(--msg-sms\)/);
  const ink = /(?:^|[; ])color:\s*(#[0-9a-f]{6})\b/i.exec(body('.hub-bubble.out:not(.failed).rcs'))?.[1];
  assert.ok(ink, 'outgoing RCS has a fixed ink');
  const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const [hi, lo] = [lum(ink), lum(rcs)].sort((a, b) => b - a);
  assert.ok((hi + 0.05) / (lo + 0.05) >= 4.5, 'outgoing RCS text is at least 4.5:1');
  const unknown = body('.hub-bubble.out:not(.failed).unknown');
  assert.match(unknown, /background:\s*color-mix\(in srgb, var\(--text\) 22%, var\(--card\)\)/);
  assert.match(unknown, /(?:^|[; ])color:\s*var\(--text\)/);
  const legend = body('.hub-transport-legend');
  assert.match(legend, /flex:\s*0 0 100%/);
  assert.doesNotMatch(legend, /order:\s*-1/);
  assert.match(body('.hub-side-head'), /flex-wrap:\s*wrap/);
  assert.match(body('.hub-transport-legend[hidden]'), /display:\s*none/);
});

// ---- Google Messages as the source of truth while it is connected ----
const gmPhone = 'fixture-phone';
const gmDest = '+12025550100';
const connected = (rows, history = { chat: rows[0]?.id, loaded: true, items: [] }) =>
  ({ owner: gmPhone, state: 'connected', enabled: true, rows, history });
const photoFixture = (items, fetchPhoto, rows = [{ id: 'paired', addrs: [gmDest], at: 1000 }]) => {
  const state = {
    hub: { deviceId: gmPhone, session: 1, messages: true, perm: { messages: { missing: [] } } },
    googleMessages: connected(rows, { chat: 'paired', loaded: true, items }),
  };
  const requests = [];
  const page = inbox(state, { async googleMessages(msg) {
    if (msg.op !== 'photo') return true;
    requests.push([msg.owner, msg.chat, msg.message, msg.part]);
    return fetchPhoto(msg);
  } });
  const messages = page.chat.children[1].children[1].children[0];
  const photos = () => Array.from(messages.children)
    .flatMap((bubble) => Array.from(bubble.children))
    .filter((node) => node.class === 'hub-pic' || node.text === 'Load photo');
  page.paint(state);
  return { ...page, state, requests, photos };
};

test('Google photos load automatically in the open chat and stay cached across repaints, up to a bounded recent window', async () => {
  const image = 'data:image/png;base64,AAAA';
  const first = { id: 'first', at: 500, photos: [0] };
  const second = { id: 'second', at: 1000, photos: [1] };
  let finish;
  const page = photoFixture([first, second], (msg) => msg.message === 'second' ? new Promise((resolve) => {
    finish = resolve;
  }) : image);
  assert.equal(page.requests.length, 0, 'the list does not fetch photos');
  page.rows()[0].onclick();
  assert.deepEqual(page.requests, [[gmPhone, 'paired', 'second', 1]]);
  assert.ok(page.photos().every((node) => node.tag === 'img' && !node.src), 'loading shows placeholders');
  page.state.googleMessages.history.typing = true;
  page.paint(page.state);
  assert.equal(page.requests.length, 1, 'a repaint does not duplicate an in-flight fetch');
  finish(image);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(page.requests.at(-1), [gmPhone, 'paired', 'first', 0]);
  assert.deepEqual(page.photos().map((node) => node.src), [image, image]);
  page.state.googleMessages.history.typing = false;
  page.paint(page.state);
  assert.equal(page.requests.length, 2, 'repainting both cached photos makes no additional fetch');
  assert.deepEqual(page.photos().map((node) => node.src), [image, image]);
  page.state.hub.session++;
  page.paint(page.state);
  assert.equal(page.requests.length, 2, 'same-phone, same-chat session changes reuse the cache');
  assert.deepEqual(page.photos().map((node) => node.src), [image, image]);

  const more = Array.from({ length: 15 }, (_, i) => ({ id: 'photo-' + i, at: 1500 + i, photos: [0] }));
  page.state.googleMessages.history.items = [first, second, ...more];
  page.paint(page.state);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(page.requests.length, 14, 'only the 12 newest parts in the expanded history are fetched');
  assert.deepEqual(page.requests.slice(2).map((request) => request[2]), more.slice(-12).reverse().map((msg) => msg.id));
  assert.equal(page.photos().filter((node) => node.src).length, 14, 'the existing two photos fit beside the recent set');

  const scroll = page.chat.children[1].children[1];
  const bubbles = scroll.children[0];
  scroll.getBoundingClientRect = () => ({ top: 0, bottom: 100 });
  const showEarlierPhoto = () => {
    page.photos().forEach((node, i) => {
      node.getBoundingClientRect = () => i >= 2 && i <= 4 ? { top: 0, bottom: 60 } : { top: 200, bottom: 260 };
    });
  };
  const replaceChildren = bubbles.replaceChildren.bind(bubbles);
  bubbles.replaceChildren = (...nodes) => { replaceChildren(...nodes); showEarlierPhoto(); };
  showEarlierPhoto();
  for (let i = 0; i < 5; i++) scroll.listeners.scroll[0]();
  assert.equal(page.requests.length, 14, 'a burst of scroll events defers layout work');
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(page.requests.slice(14), more.slice(0, 3).map((msg) => [gmPhone, 'paired', msg.id, 0]),
    'scrolling loads only the newly visible parts');
  assert.ok(page.photos().slice(-12).every((node) => node.src === image), 'visible older parts do not evict recent photos');
  assert.equal(page.photos().filter((node) => node.src).length, 16, 'the cache remains capped');
});

test('a failed automatic Google photo fetch shows a retry and discards stale results after disconnect', async () => {
  const image = 'data:image/png;base64,AAAA';
  let attempt = 0;
  let finish;
  const page = photoFixture([{ id: 'message', at: 1000, photos: [0] }], () => {
    attempt++;
    if (attempt === 1 || attempt === 3) return false;
    if (attempt === 4) return new Promise((resolve) => { finish = resolve; });
    return image;
  });
  page.rows()[0].onclick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(page.requests.length, 1);
  assert.equal(page.photos()[0].text, 'Load photo');
  page.state.googleMessages.history.typing = true;
  page.paint(page.state);
  assert.equal(page.requests.length, 1, 'failed photos wait for a click');
  await page.photos()[0].onclick();
  assert.equal(page.requests.length, 2);
  assert.equal(page.photos()[0].src, image);

  const gm = page.state.googleMessages;
  page.state.googleMessages = { ...gm, state: 'offline' };
  page.paint(page.state);
  page.state.googleMessages = gm;
  page.paint(page.state);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(page.photos()[0].text, 'Load photo', 'reconnecting refetches the old cached part');
  const stale = page.photos()[0].onclick();
  page.state.googleMessages = { ...gm, state: 'offline' };
  page.paint(page.state);
  page.state.googleMessages = gm;
  page.paint(page.state);
  finish('data:image/png;base64,BBBB');
  await stale;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(page.requests.length, 5);
  assert.equal(page.photos()[0].src, image, 'only the connected visit can fill its cache');
});

test('hidden Google chats resume photos when shown and a stale download cannot block the next chat', async () => {
  const image = 'data:image/png;base64,AAAA';
  const message = { id: 'same-id', at: 1000, photos: [0] };
  let finish;
  const page = photoFixture([message], ({ chat }) => chat === 'paired'
    ? new Promise((resolve) => { finish = resolve; }) : image, [
      { id: 'paired', addrs: [gmDest], at: 1000 },
      { id: 'next', addrs: ['+12025550101'], at: 500 },
    ]);
  page.show(false);
  page.rows()[0].onclick();
  assert.equal(page.requests.length, 0);
  page.show(true);
  assert.deepEqual(page.requests, [[gmPhone, 'paired', 'same-id', 0]]);
  page.rows()[1].onclick();
  page.state.googleMessages.history = { chat: 'next', loaded: true, items: [message] };
  page.paint(page.state);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(page.requests[1], [gmPhone, 'next', 'same-id', 0]);
  assert.equal(page.photos()[0].src, image, 'the next chat loads with the earlier request unresolved');
  finish('data:image/png;base64,BBBB');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(page.photos()[0].src, image);
});

test('reopening the same loaded Google chat replaces its stalled photo download', async () => {
  const image = 'data:image/png;base64,AAAA';
  const staleImage = 'data:image/png;base64,BBBB';
  let finishFirst, firstView;
  const stalled = new Promise((resolve) => { finishFirst = resolve; });
  const page = photoFixture([{ id: 'photo', at: 1000, photos: [0] }], ({ photoView }) => {
    if (page.requests.length === 1) firstView = photoView;
    return photoView === firstView ? stalled : image;
  });
  page.rows()[0].onclick();
  assert.equal(page.requests.length, 1);
  assert.equal(page.photos()[0].src, undefined);

  page.findPill('Texts').onclick();
  page.findPill('All').onclick();
  page.rows()[0].onclick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(page.requests.length, 2);
  assert.equal(page.photos()[0].src, image, 'the reopened chat must load before the first request finishes');

  finishFirst(staleImage);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(page.photos()[0].src, image, 'the stale reply cannot replace the reopened photo');
});

test('a Google or carrier photo sizing in follows the bottom only for a reader still there', async () => {
  const image = 'data:image/png;base64,AAAA';
  const page = photoFixture([{ id: 'msg', at: 1000, photos: [0] }], () => image);
  const chatScroll = page.chat.children[1].children[1];
  Object.assign(chatScroll, { scrollHeight: 300, clientHeight: 100, scrollTop: 200 });
  page.rows()[0].onclick();
  await new Promise((resolve) => setImmediate(resolve));
  const loaded = page.photos()[0];
  loaded.isConnected = true;
  chatScroll.scrollHeight = 450;
  loaded.listeners.load[0]();
  assert.equal(chatScroll.scrollTop, 450);

  page.state.googleMessages.history.typing = true;
  page.paint(page.state);
  const cached = page.photos()[0];
  cached.isConnected = true;
  chatScroll.scrollTop = 100;
  chatScroll.scrollHeight = 510;
  cached.listeners.load[0]();
  assert.equal(chatScroll.scrollTop, 100, 'an image does not pull a reader back down');

  const carrier = inbox({ hub: { messages: true, perm: { messages: { mms: true } } } });
  carrier.received.get('sms.threads')({ items: [{ id: 'thread', at: 1000, addrs: ['2025550100'] }] });
  carrier.texts.children[0].children[1].children[0].onclick();
  carrier.received.get('sms.thread')({ id: 'thread', items: [{ id: 'm1', at: 1000, parts: [{ id: 'p1' }] }] });
  const scroll = carrier.texts.children[1].children[1];
  const bubbles = scroll.children[1];
  const mms = bubbles.children.find((node) => node.class?.includes('hub-bubble')).children[0];
  mms.isConnected = true;
  bubbles.querySelectorAll = () => [mms];
  Object.assign(scroll, { scrollHeight: 300, clientHeight: 100, scrollTop: 200 });
  carrier.received.get('sms.part')({ id: 'p1', data: image });
  scroll.scrollHeight = 450;
  mms.listeners.load[0]();
  assert.equal(scroll.scrollTop, 450);
});

const gmPage = (googleMessages, extra = {}, result = () => true) => {
  const state = {
    ui: { chats: true },
    hub: { deviceId: gmPhone, session: 1, messages: true, perm: { messages: { mms: true, missing: [] } } },
    googleMessages, ...extra,
  };
  const google = [];
  const page = inbox(state, { async googleMessages(msg) { google.push(msg); return msg.op === 'send' ? result(msg, state) : true; } });
  page.paint(state);
  const composer = page.chat.children[1].children[3];
  const reply = async (text = 'Synthetic reply') => {
    composer.children[2].children[1].value = text;
    await composer.children[3].onclick();
  };
  return {
    ...page, state, google, composer, reply,
    sms: () => page.asked.filter((m) => m.t === 'sms.send'),
    gmSends: () => google.filter((m) => m.op === 'send'),
  };
};

test('a phone thread and a Google row flagged as a group for the same person show one row', () => {
  const page = gmPage(connected([{ id: 'flagged', name: 'Fixture person', group: true, addrs: [gmDest], reply: true, kind: 'rcs', at: 2000 }]));
  page.received.get('sms.threads')({ items: [{ id: 'carrier', addrs: [gmDest], name: 'Fixture carrier', at: 3000, snippet: 'Carrier text' }] });
  assert.equal(page.rows().length, 1);
  assert.equal(rowName(page.rows()[0]), 'Fixture person');
});

test('an SMS-kind Google row and its phone thread are one row with Google messages only and no carrier history read', () => {
  const page = gmPage(connected([{ id: 'sms-row', name: 'Fixture Google', addrs: [gmDest], reply: true, kind: 'sms', at: 5000, snippet: 'Google snippet' }],
    { chat: 'sms-row', loaded: true, items: [{ id: 'g1', at: 4000, text: 'Google text', me: false, transport: 'text' }] }));
  page.received.get('sms.threads')({ items: [{ id: 'carrier', addrs: [gmDest], name: 'Fixture carrier', at: 6000, snippet: 'Carrier snippet' }] });
  assert.equal(page.rows().length, 1);
  assert.deepEqual([rowName(page.rows()[0]), rowTime(page.rows()[0]), page.snippet(page.rows()[0])], ['Fixture Google', '5000', 'Google text']);
  page.rows()[0].onclick();
  page.received.get('sms.thread')({ id: 'carrier', items: [{ id: 's1', at: 4500, body: 'Carrier text' }] });
  assert.deepEqual(bubbleWords(page.chat), [['Google text']]);
  assert.equal(page.asked.filter((m) => m.t === 'sms.thread').length, 0);
});

test('Google mode search ignores the joined carrier thread name and snippet', () => {
  const page = gmPage(connected([{ id: 'paired', name: 'Fixture Google', addrs: [gmDest], reply: true, kind: 'sms', at: 1000 }]));
  page.received.get('sms.threads')({ items: [{ id: 'carrier', addrs: [gmDest], name: 'Zebra carrier', at: 500, snippet: 'Quokka text' }] });
  assert.equal(rowName(page.rows()[0]), 'Fixture Google');
  const search = page.chat.children[0].children[0].children[0];
  for (const query of ['Zebra', 'Quokka']) {
    search.value = query;
    search.listeners.input[0]();
    assert.equal(page.rows().filter((row) => row.tag === 'button').length, 0, query);
  }
});

test('notification and structured Chat rows are hidden in Google mode; WhatsApp stays', () => {
  const app = 'com.google.android.apps.messaging';
  const extra = {
    notifs: { history: [{ id: 'notice', app, title: 'Fixture notice', body: 'Notice text', at: 3000 }] },
    chats: [
      { key: 'structured', app, name: 'Fixture structured', messagePeer: '+12025550155', at: 4000, items: [{ id: 's', text: 'Structured', at: 4000 }] },
      { key: 'wa', app: 'com.whatsapp', name: 'Fixture WhatsApp', at: 1000, items: [{ id: 'w', text: 'WA', at: 1000 }] },
    ],
  };
  const gm = connected([{ id: 'g', name: 'Fixture Google', addrs: ['+12025550177'], reply: true, kind: 'rcs', at: 2000 }]);
  const page = gmPage(gm, extra);
  assert.deepEqual(Array.from(page.rows(), rowName), ['Fixture Google', 'Fixture WhatsApp']);
  page.findPill('Messages (Chat)').onclick();
  assert.deepEqual(Array.from(page.rows(), rowName), ['Fixture Google']);
  page.findPill('WhatsApp').onclick();
  assert.deepEqual(Array.from(page.rows(), rowName), ['Fixture WhatsApp']);
  page.state.googleMessages = { ...gm, state: 'disconnected', rows: [] };
  page.findPill('All').onclick();
  assert.deepEqual(Array.from(page.rows(), rowName), ['Fixture structured', 'Fixture notice', 'Fixture WhatsApp'], 'phone mode lists them again');
});

test('not-dispatched on an RCS conversation never sends SMS without a notification offer; an SMS conversation falls back', async () => {
  for (const kind of ['rcs', 'sms']) {
    // The send is not dispatched and the same conversation is no longer writable.
    const page = gmPage(connected([{ id: 'paired', addrs: [gmDest], reply: true, kind, at: 1000 }]), {},
      (msg, state) => { state.googleMessages.rows[0].reply = false; return 'not-dispatched'; });
    page.received.get('sms.threads')({ items: [{ id: 'carrier', addrs: [gmDest], at: 500 }] });
    page.rows()[0].onclick();
    await page.reply();
    assert.equal(page.gmSends().length, 1);
    assert.equal(page.gmSends()[0].allowCarrier, kind === 'sms');
    assert.equal(page.replies.length, 0);
    if (kind === 'rcs') {
      assert.equal(page.sms().length, 0, 'an RCS conversation is never sent by the carrier');
      assert.deepEqual(hints(page.chat), ['Google Messages is unavailable. Check the reply options and try again.']);
    } else {
      assert.equal(page.sms().length, 1, 'an SMS conversation falls back to the carrier');
      assert.equal(page.sms()[0].to, gmDest);
    }
  }
});

test('through an outage the row keeps its key, and a carrier send follows the last known kind until Google disconnects', async () => {
  for (const kind of ['rcs', 'sms']) {
    const page = gmPage(connected([{ id: 'paired', addrs: [gmDest], reply: true, kind, at: 1000 }]));
    page.received.get('sms.threads')({ items: [{ id: 'carrier', addrs: [gmDest], at: 500 }] });
    page.rows()[0].onclick();
    page.state.googleMessages = { owner: gmPhone, state: 'offline', enabled: true, rows: [] };
    page.paint(page.state);
    assert.equal(page.rows().length, 1);
    assert.match(page.rows()[0].class, /active/, 'the same contact row stays selected');
    assert.equal(page.chat.children[1].hidden, false);
    await page.reply();
    assert.equal(page.sms().length, kind === 'sms' ? 1 : 0, `last known ${kind}`);
    assert.equal(page.composer.hidden, kind === 'rcs');
    if (kind === 'sms') continue;
    page.state.googleMessages = { owner: gmPhone, state: 'disconnected', enabled: true, rows: [] };
    page.paint(page.state);
    assert.equal(page.composer.hidden, false);
    await page.reply();
    assert.equal(page.sms().length, 1, 'allowed once Google Messages is disconnected');
    page.state.googleMessages = { owner: gmPhone, state: 'offline', enabled: true, rows: [] };
    page.paint(page.state);
    await page.reply();
    assert.equal(page.sms().length, 2, 'disconnect forgets the last known kind');
    page.state.googleMessages = { owner: gmPhone, state: 'connecting', enabled: true, rows: [] };
    page.paint(page.state);
    await page.reply();
    assert.equal(page.sms().length, 2, 'never while Google Messages is connecting');
  }
});

test('the carrier composer follows state-only changes between connecting and offline', () => {
  const page = gmPage({ owner: gmPhone, state: 'connecting', enabled: true, rows: [] });
  page.received.get('sms.threads')({ items: [{ id: 'carrier', addrs: [gmDest], at: 500 }] });
  page.rows()[0].onclick();
  assert.equal(page.composer.hidden, true);
  page.state.googleMessages.state = 'offline';
  page.paint(page.state);
  assert.equal(page.composer.hidden, false);
  page.state.googleMessages.state = 'connecting';
  page.paint(page.state);
  assert.equal(page.composer.hidden, true);
});

test('a read-only Google row with a number never sends', async () => {
  const app = 'com.google.android.apps.messaging';
  const page = gmPage(connected([{ id: 'read-only', addrs: [gmDest], reply: false, kind: 'sms', at: 1000 }]), {
    notifs: { history: [{ id: 'n1', app, title: 'Fixture', body: 'Notice', at: 900, from: gmPhone, messagePhone: gmPhone,
      messagePeer: gmDest, reply: true, replySession: 's1' }] },
  });
  page.received.get('sms.threads')({ items: [{ id: 'carrier', addrs: [gmDest], at: 500 }] });
  assert.equal(page.rows().length, 1);
  page.rows()[0].onclick();
  assert.equal(page.composer.hidden, true);
  assert.equal(page.chat.children[1].children[2].textContent, 'This conversation is read-only.');
  await page.reply();
  assert.equal(page.gmSends().length, 0);
  assert.equal(page.sms().length, 0);
  assert.equal(page.replies.length, 0);
});

test('a Google group shows its members and senders and never sends by the carrier', async () => {
  const members = ['+12025550101', '+12025550102'];
  const page = gmPage(connected([{ id: 'group', name: 'Fixture group', group: true, addrs: members, reply: true, kind: 'sms', at: 3000,
    people: [{ name: 'Fixture Ann', number: members[0] }, { name: 'Fixture Bob', number: members[1] }] }],
  { chat: 'group', loaded: true, items: [
    { id: 'm1', at: 1000, text: 'Hello', me: false, from: 'Fixture Ann' },
    { id: 'm2', at: 2000, text: 'Hi', me: false, from: 'Fixture Bob' },
  ] }), {}, (msg, state) => { state.googleMessages.rows[0].reply = false; return 'not-dispatched'; });
  page.received.get('sms.threads')({ items: [{ id: 'mms', group: true, addrs: members, at: 4000 }] });
  assert.equal(page.rows().length, 1, 'the phone MMS group is not listed');
  page.rows()[0].onclick();
  const title = page.chat.children[1].children[0].children[1];
  assert.equal(title.children[1].text, 'Fixture Ann, Fixture Bob');
  assert.deepEqual(bubbleWords(page.chat), [['Fixture Ann', 'Hello'], ['Fixture Bob', 'Hi']]);
  await page.reply();
  assert.equal(page.gmSends().length, 1);
  assert.equal(page.gmSends()[0].allowCarrier, false);
  assert.equal(page.sms().length, 0);
});

test('a Google group header updates when only the member names change', () => {
  const members = ['+12025550101', '+12025550102'];
  const row = { id: 'group', name: 'Fixture group', group: true, addrs: members, reply: true, kind: 'sms', at: 3000,
    people: [{ name: 'Ann', number: members[0] }, { name: '', number: members[1] }] };
  const page = gmPage(connected([row]));
  page.rows()[0].onclick();
  const header = () => page.chat.children[1].children[0].children[1].children[1].text;
  assert.equal(header(), 'Ann');
  page.state.googleMessages.rows = [{ ...row, people: [row.people[0], { ...row.people[1], name: 'Bob' }] }];
  page.paint(page.state);
  assert.equal(header(), 'Ann, Bob');
});

test('New message to a known Google one-to-one opens that row in All with the text, never a new send', async () => {
  let finish;
  class FileReader {
    readAsDataURL() { finish = () => { this.result = 'data:image/jpeg;base64,AA=='; this.onload(); }; }
  }
  class Image {
    constructor() { this.naturalWidth = this.naturalHeight = 1; }
    set src(_) { this.onload(); }
  }
  const document = { createElement: () => ({
    getContext: () => ({ fillRect() {}, drawImage() {} }), toDataURL: () => 'data:image/jpeg;base64,AA==',
  }) };
  const state = {
    ui: { chats: true },
    hub: { deviceId: gmPhone, session: 1, messages: true, perm: { messages: { mms: true } } },
    googleMessages: connected([{ id: 'paired', name: 'Fixture person', addrs: [gmDest], reply: true, kind: 'rcs', at: 1000 }]),
  };
  const { received, asked, paint, texts, chat, rows, findPill } = inbox(state, { googleMessages: async () => true }, { FileReader, Image, document });
  paint(state);
  received.get('sms.threads')({ nanp: true, items: [{ id: 'carrier', addrs: [gmDest], at: 500 }] });
  findPill('Texts').onclick();
  texts.children[0].children[0].children[1].onclick();
  const conv = texts.children[1];
  const to = conv.children[0].children[0];
  const compose = conv.children[3];
  const chip = compose.children[2].children[0];
  const box = compose.children[2].children[1];
  to.value = '(202) 555-0100';
  compose.children[4].files = [{ type: 'image/jpeg' }];
  compose.children[4].onchange();
  finish();
  await Promise.resolve();
  assert.equal(chip.hidden, false);
  box.value = 'Synthetic text';
  compose.children[3].onclick();
  assert.equal(asked.filter((m) => m.t === 'sms.send').length, 0, 'not dispatched');
  assert.equal(findPill('All').attrs['aria-selected'], 'true');
  assert.equal(chat.hidden, false);
  assert.equal(chat.children[1].hidden, false);
  assert.match(rows()[0].class, /active/);
  assert.equal(chat.children[1].children[3].children[2].children[1].value, 'Synthetic text', 'the text moves to its composer');
  assert.equal(box.value, '');
  assert.equal(chip.hidden, true, 'the picture is cleared');
  assert.equal(chat.children[1].children[3].children[2].children[0].hidden, false, 'the picture moves with the text');

  // Another number is still a new carrier send.
  findPill('Texts').onclick();
  texts.children[0].children[0].children[1].onclick();
  to.value = '+12025550199';
  box.value = 'Other text';
  compose.children[3].onclick();
  assert.equal(asked.filter((m) => m.t === 'sms.send').length, 1);
});

function pictureEnv() {
  let finish;
  class FileReader {
    readAsDataURL() { finish = () => { this.result = 'data:image/jpeg;base64,AA=='; this.onload(); }; }
  }
  class Image {
    constructor() { this.naturalWidth = this.naturalHeight = 1; }
    set src(_) { this.onload(); }
  }
  const document = { createElement: () => ({
    getContext: () => ({ fillRect() {}, drawImage() {} }), toDataURL: () => 'data:image/jpeg;base64,AA==',
  }) };
  return {
    FileReader, Image, document,
    async attach(input) {
      input.files = [{ type: 'image/jpeg' }];
      input.onchange();
      finish();
      await Promise.resolve();
    },
  };
}

test('Texts drafts stay with their phone and conversation, and a new message keeps its own', () => {
  const phone = 'fixture-phone';
  const state = { hub: { deviceId: phone, session: 1, messages: true, perm: { messages: { mms: true } } } };
  const { received, paint, texts } = inbox(state);
  paint(state);
  const load = () => received.get('sms.threads')({ items: [
    { id: 'a', name: 'A', addrs: ['+12025550100'], at: 200 },
    { id: 'b', name: 'B', addrs: ['+12025550101'], at: 100 },
  ] });
  load();
  const row = (i) => texts.children[0].children[1].children[i];
  const box = () => texts.children[1].children[3].children[2].children[1];
  const to = () => texts.children[1].children[0].children[0];
  const fresh = () => texts.children[0].children[0].children[1];
  row(0).onclick();
  box().value = 'Draft A';
  row(1).onclick();
  assert.equal(box().value, '', 'opening B does not keep A’s text');
  box().value = 'Draft B';
  row(0).onclick();
  assert.equal(box().value, 'Draft A');
  fresh().onclick();
  assert.equal(box().value, '');
  box().value = 'Draft new';
  to().value = '+12025550109';
  row(1).onclick();
  assert.equal(box().value, 'Draft B');
  fresh().onclick();
  assert.equal(box().value, 'Draft new');
  assert.equal(to().value, '+12025550109', 'the new-message draft keeps its own recipient');
  row(1).onclick();
  box().value = 'Draft B edited';
  row(1).onclick();
  assert.equal(box().value, 'Draft B edited', 'staying in the conversation does not replace the draft');
  state.hub = { ...state.hub, deviceId: 'other-phone', session: 2 };
  paint(state);
  assert.equal(box().value, '');
  state.hub = { ...state.hub, deviceId: phone, session: 3 };
  paint(state);
  load();
  texts.children[0].children[1].children[0].onclick();
  assert.equal(box().value, '', 'ownership turnover drops the saved draft');
});

test('an All chat draft survives switching to Texts and back', () => {
  const state = {
    ui: { chats: true },
    hub: { deviceId: 'fixture-phone', session: 1, messages: true, perm: { messages: {} } },
    chats: [{ key: 'fixture-chat', app: 'com.whatsapp', name: 'Fixture', at: 3000, reply: true, items: [{ id: 'm', text: 'Hi', at: 3000 }] }],
  };
  const { paint, chat, findPill, rows } = inbox(state);
  paint(state);
  rows()[0].onclick();
  const box = () => chat.children[1].children[3].children[2].children[1];
  box().value = 'Chat draft';
  fire(box(), 'input');
  findPill('Texts').onclick();
  findPill('All').onclick();
  rows()[0].onclick();
  assert.equal(box().value, 'Chat draft');
});

test('a Google send keeps the caption with its picture and clears only an unchanged draft', async () => {
  const pics = pictureEnv();
  const state = {
    ui: { chats: true },
    hub: { deviceId: gmPhone, session: 1, messages: true, perm: { messages: { mms: true } } },
    googleMessages: connected([
      { id: 'paired', name: 'Fixture', addrs: [gmDest], reply: true, kind: 'rcs', at: 2000 },
      { id: 'another', name: 'Other fixture', addrs: ['+12025550199'], reply: true, kind: 'rcs', at: 1000 },
    ], {
      chat: 'paired', loaded: true, items: [
        { id: 'file-1', at: 1000, text: '', attachment: true, me: false },
        { id: 'file-2', at: 2000, text: 'Hello', me: false },
      ],
    }),
  };
  const sent = [];
  let resolveSend;
  const { asked, paint, chat, rows } = inbox(state, {
    googleMessages: (msg) => {
      if (msg.op !== 'send') return Promise.resolve(true);
      sent.push(msg);
      return new Promise((resolve) => { resolveSend = resolve; });
    },
  }, pics);
  paint(state);
  rows()[0].onclick();
  const bubbles = bubbleWords(chat);
  assert.equal(bubbles.length, 2, 'the attachment stays its own history row');
  assert.ok(bubbles.some((line) => line.includes('Attachment')));
  assert.ok(bubbles.some((line) => line.includes('Hello')));
  const composer = chat.children[1].children[3];
  const box = composer.children[2].children[1];
  const chip = composer.children[2].children[0];
  await pics.attach(composer.children[4]);
  box.value = 'Caption';
  const sending = composer.children[3].onclick();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, 'Caption');
  assert.equal(sent[0].image, 'data:image/jpeg;base64,AA==');
  assert.equal(sent[0].allowCarrier, false, 'RCS is not sent by SMS');
  assert.equal(asked.filter((m) => m.t === 'sms.send').length, 0);
  box.value = 'Caption edited';
  resolveSend(true);
  await sending;
  assert.equal(box.value, 'Caption edited', 'an edit during the send stays');
  assert.equal(chip.hidden, true, 'the acknowledged picture clears');
  await pics.attach(composer.children[4]);
  box.value = 'Second';
  const again = composer.children[3].onclick();
  resolveSend(true);
  await again;
  assert.equal(box.value, '');
  assert.equal(chip.hidden, true);
  assert.equal(sent.at(-1).text, 'Second');
  assert.equal(sent.at(-1).image, 'data:image/jpeg;base64,AA==');
  assert.equal(sent.at(-1).allowCarrier, false);

  box.value = 'Send before switching';
  const leaving = composer.children[3].onclick();
  rows()[1].onclick();
  assert.equal(box.value, '');
  resolveSend(true);
  await leaving;
  rows()[0].onclick();
  assert.equal(box.value, '', 'a confirmed send never reappears as a stored draft');
});

test('a new-message picture stays visible when that Google chat cannot take it', async () => {
  const pics = pictureEnv();
  const state = {
    ui: { chats: true },
    hub: { deviceId: gmPhone, session: 1, messages: true, perm: { messages: { mms: true } } },
    googleMessages: connected([{ id: 'paired', name: 'Fixture', addrs: [gmDest], reply: false, kind: 'rcs', at: 1000 }]),
  };
  const { asked, paint, texts, findPill } = inbox(state, { googleMessages: async () => true }, pics);
  paint(state);
  findPill('Texts').onclick();
  texts.children[0].children[0].children[1].onclick();
  const conv = texts.children[1];
  const compose = conv.children[3];
  const box = compose.children[2].children[1];
  const chip = compose.children[2].children[0];
  conv.children[0].children[0].value = gmDest;
  await pics.attach(compose.children[4]);
  box.value = 'Keep me';
  compose.children[3].onclick();
  assert.equal(asked.filter((m) => m.t === 'sms.send').length, 0);
  assert.equal(findPill('Texts').attrs['aria-selected'], 'true');
  assert.equal(box.value, 'Keep me');
  assert.equal(chip.hidden, false, 'the picture stays on the new message');
  assert.equal(conv.children[2].hidden, false);
  assert.equal(conv.children[2].textContent, 'This picture stays with the new message. Remove it to open that Google Messages chat.');
});

test('Google attachment cards show filename and MIME and Save only a downloadable exact message part', async () => {
  const state = {
    ui: { chats: true }, hub: { deviceId: gmPhone, session: 1, messages: true, perm: { messages: {} } },
    googleMessages: connected([{ id: 'paired', name: 'Fixture', addrs: [gmDest], reply: true, kind: 'rcs', at: 2000 }], {
      chat: 'paired', loaded: true, items: [{ id: 'attachment', at: 1000, me: false, attachment: true,
        attachments: [{ part: 2, revision: 'a'.repeat(64), name: 'fixture.pdf', mime: 'application/pdf', size: 1024, save: true },
          { part: 3, name: 'remote-only.mp4', mime: 'video/mp4', size: 9000000, save: false }] }],
    }),
  };
  const sent = [];
  const { paint, chat, rows } = inbox(state, { googleMessages: async (msg) => { sent.push(msg); return true; } });
  paint(state); rows()[0].onclick();
  const nodes = [];
  const visit = (node) => { if (node && typeof node === 'object') { nodes.push(node); for (const child of node.children || []) visit(child); } };
  visit(chat);
  assert.ok(nodes.some((node) => node.text === 'fixture.pdf · application/pdf · 1 KB'));
  assert.ok(nodes.some((node) => node.text?.includes('remote-only.mp4')));
  const save = nodes.filter((node) => node.text === 'Save attachment');
  assert.equal(save.length, 1, 'unretrievable parts never expose Save');
  await save[0].onclick();
  const cmd = sent.find((msg) => msg.op === 'saveAttachment');
  assert.equal(cmd.chat, 'paired'); assert.equal(cmd.message, 'attachment'); assert.equal(cmd.part, 2); assert.equal(cmd.revision, 'a'.repeat(64));
});

// The Actions menu in a Texts conversation: its name, focus and keys, where it is placed,
// and that an action rechecks the conversation, phone, permission and node it belongs to.
const actionsState = () => ({
  ui: { chats: true },
  hub: { deviceId: 'fixture-phone', session: 1, messages: true, perm: { messages: { mms: true, readState: true } } },
});
const openActions = (page, state, { thread = 't1', row = 0, messages = [{ id: 'm1', at: 100, body: 'One' }], rect } = {}) => {
  page.paint(state);
  page.findPill('Texts').onclick(); // the Actions button belongs to the Texts view
  page.received.get('sms.threads')({ items: [
    { id: 't1', addrs: ['+12025550100'], at: 100 },
    { id: 't2', addrs: ['+12025550101'], at: 90 },
  ] });
  page.texts.children[0].children[1].children[row].onclick();
  page.received.get('sms.thread')({ id: thread, items: messages });
  const trigger = page.texts.children[1].children[0].children.at(-1);
  if (rect) trigger.rect = rect;
  trigger.onclick();
  const menu = page.document.body.children.find((node) => String(node.class).includes('msg-actions-menu'));
  return { trigger, menu };
};

test('the Actions menu is named, focuses its first enabled item, moves with the arrows and Home/End, returns on Escape, and stays inside the window', async () => {
  const state = actionsState();
  const page = inbox(state, {}, {
    window: { innerWidth: 420, innerHeight: 300 },
    rects: { 'msg-actions-menu': { left: 0, top: 0, width: 190, height: 120, right: 190, bottom: 120 } },
  });
  const { trigger, menu } = openActions(page, state, { rect: { left: 380, top: 100, bottom: 170, right: 440, width: 60, height: 20 } });

  assert.ok(menu, 'the menu is in the document');
  assert.equal(menu.attrs.role, 'menu');
  assert.equal(menu.attrs['aria-label'], trigger.text, 'the menu is named by its trigger\'s visible label');
  assert.equal(menu.attrs['aria-label'], 'Actions', 'and that label is the translated one, not a second key');
  assert.equal(trigger.attrs['aria-haspopup'], 'menu');
  assert.equal(trigger.attrs['aria-expanded'], 'true');
  assert.equal(page.document.activeElement, menu.children[0], 'the first enabled item takes focus');

  // The button is at the window's right edge and low enough that below would overflow:
  // both axes are clamped (left 420 - 190 - 8, top 8 after the flip above the button).
  assert.equal(menu.style.left, '222px');
  assert.equal(menu.style.top, '8px');

  fire(menu, 'keydown', { key: 'ArrowDown', preventDefault() {} });
  assert.equal(page.document.activeElement, menu.children[1]);
  fire(menu, 'keydown', { key: 'End', preventDefault() {} });
  assert.equal(page.document.activeElement, menu.children[3]);
  fire(menu, 'keydown', { key: 'Home', preventDefault() {} });
  assert.equal(page.document.activeElement, menu.children[0]);
  fire(menu, 'keydown', { key: 'ArrowUp', preventDefault() {} });
  assert.equal(page.document.activeElement, menu.children[3], 'an arrow wraps');

  fire(menu, 'keydown', { key: 'Escape', preventDefault() {} });
  assert.equal(page.document.body.children.includes(menu), false, 'Escape closes it');
  assert.equal(page.document.activeElement, trigger, 'Escape returns to the Actions button');
  assert.equal(trigger.attrs['aria-expanded'], 'false');

  trigger.onclick();
  let next = page.document.body.children.find((node) => String(node.class).includes('msg-actions-menu'));
  fire(next, 'keydown', { key: 'Tab', preventDefault() {} });
  assert.equal(page.document.body.children.includes(next), false, 'Tab dismisses it');
  assert.equal(page.document.activeElement, trigger, 'Tab moves on from the button');

  trigger.onclick();
  next = page.document.body.children.find((node) => String(node.class).includes('msg-actions-menu'));
  for (const fn of page.document.listeners.mousedown || []) fn({ target: page.document.body });
  assert.equal(page.document.body.children.includes(next), false, 'a click outside dismisses it');

  trigger.onclick();
  next = page.document.body.children.find((node) => String(node.class).includes('msg-actions-menu'));
  page.document.activeElement = page.document.body;
  fire(next, 'focusout', { relatedTarget: page.document.body });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(page.document.body.children.includes(next), false, 'focus leaving dismisses it');
});

test('an Actions menu never acts after its conversation, phone, permission or node is replaced', () => {
  const state = actionsState();
  const page = inbox(state);
  const reads = () => page.asked.filter((msg) => msg.t === 'sms.readstate');
  const { trigger, menu } = openActions(page, state);

  menu.children.at(-1).onclick();
  assert.equal(reads().length, 1, 'the live menu sends its action');
  assert.equal(reads()[0].op, 'allRead');
  assert.equal(reads()[0].phone.deviceId, 'fixture-phone');
  assert.equal(reads()[0].phone.session, 1);

  // The conversation under the open menu is replaced.
  const staleArchive = menu.children[0];
  page.texts.children[0].children[1].children[1].onclick();
  staleArchive.onclick();
  assert.equal(reads().length, 1, 'an action from another conversation sends nothing');

  // The phone session is replaced while the menu is open.
  page.received.get('sms.thread')({ id: 't2', items: [{ id: 'm2', at: 200 }] });
  trigger.onclick();
  const staleAll = page.document.body.children.find((node) => String(node.class).includes('msg-actions-menu')).children.at(-1);
  state.hub.session = 2;
  page.paint(state);
  staleAll.onclick();
  assert.equal(reads().length, 1, 'an action from another phone session sends nothing');

  // The texting-app permission is withdrawn while the menu is open.
  page.received.get('sms.threads')({ items: [{ id: 't2', addrs: ['+12025550101'], at: 90 }] });
  page.texts.children[0].children[1].children[0].onclick();
  page.received.get('sms.thread')({ id: 't2', items: [{ id: 'm2', at: 200 }] });
  trigger.onclick();
  const noPermission = page.document.body.children.find((node) => String(node.class).includes('msg-actions-menu')).children.at(-1);
  state.hub.perm.messages.readState = false;
  noPermission.onclick();
  assert.equal(reads().length, 1, 'an action without the read permission sends nothing');

  // The menu node is detached without going through its own close.
  state.hub.perm.messages.readState = true;
  trigger.onclick();
  const detachedMenu = page.document.body.children.find((node) => String(node.class).includes('msg-actions-menu'));
  const detachedAll = detachedMenu.children.at(-1);
  detachedMenu.remove();
  detachedAll.onclick();
  assert.equal(reads().length, 1, 'a detached menu sends nothing');
});

test('a replaced Actions menu is inert: its Archive never sends for the next conversation and never closes the menu that replaced it', () => {
  const state = actionsState();
  const page = inbox(state);
  const reads = () => page.asked.filter((msg) => msg.t === 'sms.readstate');
  const menuIn = () => page.document.body.children.find((node) => String(node.class).includes('msg-actions-menu'));

  const { trigger, menu } = openActions(page, state);
  const staleArchive = menu.children[0];
  fire(menu, 'keydown', { key: 'Escape', preventDefault() {} });
  assert.equal(menuIn(), undefined, 'Escape closes the first menu');

  // The second conversation and its menu replace the first.
  page.texts.children[0].children[1].children[1].onclick();
  page.received.get('sms.thread')({ id: 't2', items: [{ id: 'm2', at: 200 }] });
  trigger.onclick();
  const replacement = menuIn();
  assert.ok(replacement, 'the second menu is open');

  staleArchive.onclick();
  assert.equal(reads().length, 0, 'the detached Archive sends nothing, for t2 or otherwise');
  assert.equal(menuIn(), replacement, 'and it does not close the menu that replaced it');

  replacement.children[0].onclick();
  assert.equal(reads().length, 1, 'the replacement menu still acts');
  assert.equal(reads()[0].op, 'archive');
  assert.equal(reads()[0].thread, 't2', 'for its own conversation');
});

test('an Actions menu retires on page hide, read-permission loss even if restored, and a phone, session or conversation change', () => {
  const menuIn = (page) => page.document.body.children.find((node) => String(node.class).includes('msg-actions-menu'));

  { // the page hides
    const state = actionsState();
    const page = inbox(state);
    openActions(page, state);
    assert.ok(menuIn(page));
    page.show(false);
    assert.equal(menuIn(page), undefined, 'hiding the page closes it');
    page.show(true);
    assert.equal(menuIn(page), undefined, 'showing it again does not bring it back');
  }

  { // the read permission goes, then comes back
    const state = actionsState();
    const page = inbox(state);
    openActions(page, state);
    state.hub.perm.messages.readState = false;
    page.paint(state);
    assert.equal(menuIn(page), undefined, 'losing the read permission closes it');
    state.hub.perm.messages.readState = true;
    page.paint(state);
    assert.equal(menuIn(page), undefined, 'restoring it does not bring the menu back');
  }

  for (const [what, change] of [
    ['phone', (state) => { state.hub.deviceId = 'other-phone'; }],
    ['session', (state) => { state.hub.session = 2; }],
  ]) {
    const state = actionsState();
    const page = inbox(state);
    openActions(page, state);
    change(state);
    page.paint(state);
    assert.equal(menuIn(page), undefined, `a ${what} change closes it`);
  }

  { // another conversation
    const state = actionsState();
    const page = inbox(state);
    openActions(page, state);
    page.texts.children[0].children[1].children[1].onclick();
    assert.equal(menuIn(page), undefined, 'opening another conversation closes it');
  }
});

test('an Actions item sends the phone and session its menu opened on, and refuses after a switch', () => {
  const state = actionsState();
  const page = inbox(state);
  const reads = () => page.asked.filter((msg) => msg.t === 'sms.readstate');
  const menuIn = () => page.document.body.children.find((node) => String(node.class).includes('msg-actions-menu'));
  const { menu } = openActions(page, state); // fixture-phone, session 1
  // Between the menu's own check and the request the live pair moves on: the first read is the
  // check, the second the request. The item sends the pair it checked, or nothing at all.
  let liveReads = 0;
  Object.defineProperty(state.hub, 'session', { configurable: true, get: () => (++liveReads > 1 ? 2 : 1) });
  menu.children.at(-1).onclick();
  assert.equal(reads().length, 0, 'no request goes to the replacement phone');
  assert.equal(menuIn(), undefined, 'and the menu retires');
});

test('an Actions item sends nothing after its conversation disappears', () => {
  const state = actionsState();
  const page = inbox(state);
  const reads = () => page.asked.filter((msg) => msg.t === 'sms.readstate');
  const { menu } = openActions(page, state); // t1 is open
  page.received.get('sms.threads')({ items: [{ id: 't2', addrs: ['+12025550101'], at: 90 }] }); // t1 is gone, openId still t1
  menu.children[0].onclick(); // Archive
  assert.equal(reads().length, 0, 'the stale Archive sends nothing');
});

test('an Actions item sends nothing once the phone is released', () => {
  const state = actionsState();
  const page = inbox(state);
  const reads = () => page.asked.filter((msg) => msg.t === 'sms.readstate');
  const { menu } = openActions(page, state);
  // A released phone has no live role and no connection, as the Mac's view reports it.
  state.hub.perm.messages.readState = false;
  state.hub.connected = false;
  menu.children.at(-1).onclick();
  assert.equal(reads().length, 0, 'a released phone gets no action');
});

test('a read-state receipt refreshes only the phone it was sent for, and only while that is still current', () => {
  const state = actionsState();
  const page = inbox(state);
  const reads = () => page.asked.filter((msg) => msg.t === 'sms.readstate');
  const { menu } = openActions(page, state);
  menu.children.at(-1).onclick(); // Mark all read
  const sent = reads().at(-1);
  assert.equal(typeof sent.ref, 'string', 'the action carries a ref for its receipt');

  // The same phone: the receipt refreshes its lists and sends no state of its own back.
  let at = page.asked.length;
  page.received.get('sms.readstate.done')({ t: 'sms.readstate.done', ref: sent.ref, op: 'allRead', ok: true });
  assert.deepEqual(page.asked.slice(at).map((m) => m.t), ['sms.threads', 'sms.thread'], 'it only refreshes the lists');
  assert.equal(reads().length, 1, 'the receipt sends no new read-state action');

  // The phone is replaced before the receipt: it asks nothing of the new phone, even though the
  // receipt names no phone at all.
  const second = actionsState();
  const p2 = inbox(second);
  const { menu: m2 } = openActions(p2, second);
  m2.children.at(-1).onclick();
  const ref2 = p2.asked.filter((m) => m.t === 'sms.readstate').at(-1).ref;
  second.hub.deviceId = 'other-phone';
  second.hub.session = 2;
  p2.paint(second);
  at = p2.asked.length;
  p2.received.get('sms.readstate.done')({ t: 'sms.readstate.done', ref: ref2, op: 'allRead', ok: true });
  assert.equal(p2.asked.length, at, 'a receipt for the replaced phone asks nothing of the new one');
  // A ref this page never sent is no read-state receipt either.
  p2.received.get('sms.readstate.done')({ t: 'sms.readstate.done', ref: 'not-mine', op: 'allRead', ok: true });
  assert.equal(p2.asked.length, at, 'an unknown ref asks nothing');
});

test('the update prompt hands the keyboard off before it captures its opener', () => {
  const state = actionsState();
  const page = inbox(state);
  const { trigger, menu } = openActions(page, state);
  assert.equal(typeof menu.dismissForModal, 'function', 'the menu offers the handoff');
  menu.dismissForModal();
  assert.equal(page.document.body.children.includes(menu), false, 'the handoff closes it');
  assert.equal(page.document.activeElement, trigger, 'and gives the keyboard back to the Actions button');
});

// ---- lane 607: focus return, the Actions gate in place, and a bounded ref map ----

const menuIn = (page) => page.document.body.children.find((node) => String(node.class).includes('msg-actions-menu'));
const menusIn = (page) => page.document.body.children.filter((node) => String(node.class).includes('msg-actions-menu'));
const headOf = (page) => page.texts.children[1].children[0];
const scrollOf = (page) => page.texts.children[1].children[1];
const boxOf = (page) => page.texts.children[1].children[3].children[2].children[1];

test('closing a focused Actions menu on a shown page hands the keyboard to Actions, or the message box when Actions is gone; a hidden page, a newer modal, or a keyboard elsewhere moves nothing', () => {
  { // the phone changes: the menu retires and Actions is still offered
    const state = actionsState();
    const page = inbox(state);
    const { trigger, menu } = openActions(page, state);
    assert.equal(page.document.activeElement, menu.children[0]);
    state.hub.deviceId = 'other-phone';
    page.paint(state);
    assert.equal(menuIn(page), undefined, 'the menu is gone');
    assert.equal(page.document.activeElement, trigger, 'the keyboard goes to Actions');
  }

  { // the read permission goes: the menu and the button both retire, so the box takes it
    const state = actionsState();
    const page = inbox(state);
    const { trigger } = openActions(page, state);
    state.hub.perm.messages.readState = false;
    page.paint(state);
    assert.equal(menuIn(page), undefined, 'the menu is gone');
    assert.equal(headOf(page).children.includes(trigger), false, 'and so is Actions');
    assert.equal(page.document.activeElement, boxOf(page), 'the message box takes the keyboard');
  }

  { // the page hides: nothing is moved
    const state = actionsState();
    const page = inbox(state);
    openActions(page, state);
    page.show(false);
    assert.equal(menuIn(page), undefined, 'the menu is gone');
    assert.equal(page.document.activeElement, page.document.body, 'the body is left as removal leaves it');
  }

  { // a newer modal is open: nothing is moved
    const state = actionsState();
    const page = inbox(state);
    openActions(page, state);
    const modal = page.document.createElement('div');
    modal.setAttribute('aria-modal', 'true');
    modal.getClientRects = () => [{}];
    page.document.body.append(modal);
    state.hub.deviceId = 'other-phone'; // Actions is still offered: only the modal keeps it back
    page.paint(state);
    assert.equal(menuIn(page), undefined, 'the menu is gone');
    assert.equal(page.document.activeElement, page.document.body, 'the modal keeps the keyboard');
  }

  { // a closed dialog is still in the page, as the iPhone signing one is: it keeps nothing back
    const state = actionsState();
    const page = inbox(state);
    const { trigger } = openActions(page, state);
    const closed = page.document.createElement('dialog');
    closed.setAttribute('aria-modal', 'true');
    closed.getClientRects = () => [];
    page.document.body.append(closed);
    state.hub.deviceId = 'other-phone';
    page.paint(state);
    assert.equal(page.document.activeElement, trigger, 'the keyboard goes to Actions');
  }

  { // the keyboard was elsewhere: nothing is moved
    const state = actionsState();
    const page = inbox(state);
    openActions(page, state);
    page.document.activeElement = page.document.body;
    page.findPill('All').onclick();
    assert.equal(menuIn(page), undefined, 'the menu is gone');
    assert.equal(page.document.activeElement, page.document.body, 'the keyboard stays where it was');
  }
});

test('the Actions button follows the read gate in place, keeping the conversation, the draft and the scroll position', () => {
  const state = actionsState();
  const page = inbox(state);
  const { trigger } = openActions(page, state);
  const head = headOf(page);
  const bubbles = scrollOf(page).children[1];
  const box = boxOf(page);
  const scroll = scrollOf(page);
  box.value = 'a draft';
  scroll.scrollTop = 42;

  state.hub.perm.messages.readState = false;
  page.paint(state);
  assert.equal(head.children.includes(trigger), false, 'the gate closed: Actions is gone');
  assert.equal(headOf(page), head, 'the head is the same node');
  assert.equal(scrollOf(page).children[1], bubbles, 'the bubbles are not redrawn');
  assert.equal(box.value, 'a draft', 'the draft is kept');
  assert.equal(scroll.scrollTop, 42, 'the scroll position is kept');

  state.hub.perm.messages.readState = true;
  page.paint(state);
  assert.equal(head.children.includes(trigger), true, 'the gate opened: the same button is back');
  assert.equal(box.value, 'a draft');
  assert.equal(scroll.scrollTop, 42);
});

test('with no read-state role the Actions button is never offered', () => {
  const state = actionsState();
  state.hub.perm.messages.readState = false;
  const page = inbox(state);
  page.paint(state);
  page.findPill('Texts').onclick();
  page.received.get('sms.threads')({ items: [{ id: 't1', addrs: ['+12025550100'], at: 100 }] });
  page.texts.children[0].children[1].children[0].onclick();
  page.received.get('sms.thread')({ id: 't1', items: [{ id: 'm1', at: 100 }] });
  assert.equal(headOf(page).children.some((node) => node.text === 'Actions'), false);
});

test('each read-state request carries its own ref, and a receipt drops it', () => {
  const state = actionsState();
  const page = inbox(state);
  const reads = () => page.asked.filter((msg) => msg.t === 'sms.readstate');
  const act = () => { const { menu } = openActions(page, state); menu.children.at(-1).onclick(); return reads().at(-1); };

  const first = act();
  const second = act();
  assert.notEqual(first.ref, second.ref, 'two requests never share a ref');

  let at = page.asked.length;
  page.received.get('sms.readstate.done')({ t: 'sms.readstate.done', ref: second.ref, ok: true });
  assert.ok(page.asked.length > at, 'the first receipt refreshes');
  at = page.asked.length;
  page.received.get('sms.readstate.done')({ t: 'sms.readstate.done', ref: second.ref, ok: true });
  assert.equal(page.asked.length, at, 'the same receipt twice refreshes once: its ref was dropped');
});

test('a failed receipt refreshes nothing', () => {
  const state = actionsState();
  const page = inbox(state);
  const { menu } = openActions(page, state);
  menu.children.at(-1).onclick();
  const sent = page.asked.filter((msg) => msg.t === 'sms.readstate').at(-1);
  const at = page.asked.length;
  page.received.get('sms.readstate.done')({ t: 'sms.readstate.done', ref: sent.ref, ok: false });
  assert.equal(page.asked.length, at);
});

test('a receipt needs both the phone and the session its request named', () => {
  for (const [what, change] of [
    ['phone', (state) => { state.hub.deviceId = 'other-phone'; }],
    ['session', (state) => { state.hub.session = 2; }],
  ]) {
    const state = actionsState();
    const page = inbox(state);
    const { menu } = openActions(page, state);
    menu.children.at(-1).onclick();
    const sent = page.asked.filter((msg) => msg.t === 'sms.readstate').at(-1);
    change(state);
    const at = page.asked.length;
    page.received.get('sms.readstate.done')({ t: 'sms.readstate.done', ref: sent.ref, ok: true });
    assert.equal(page.asked.length, at, `a ${what} change stops the refresh`);
  }
});

test('a pill change and a window blur each retire the Actions menu, and a second click opens no second menu', () => {
  { // a pill change
    const state = actionsState();
    const page = inbox(state);
    openActions(page, state);
    page.findPill('All').onclick();
    assert.equal(menuIn(page), undefined);
  }

  { // window blur
    const listeners = {};
    const win = { innerWidth: 420, innerHeight: 300, addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); } };
    const state = actionsState();
    const page = inbox(state, {}, { window: win });
    openActions(page, state);
    for (const fn of listeners.blur || []) fn();
    assert.equal(menuIn(page), undefined);
  }

  { // a second click closes, never opens a second
    const state = actionsState();
    const page = inbox(state);
    const { trigger } = openActions(page, state);
    trigger.onclick();
    assert.equal(menusIn(page).length, 0);
  }
});

test('a disabled Actions item does nothing', () => {
  const state = actionsState();
  const page = inbox(state);
  const { menu } = openActions(page, state);
  menu.children[1].disabled = true; // Mark read, disabled as it is when no text is newest
  menu.children[1].onclick();
  assert.equal(page.asked.filter((msg) => msg.t === 'sms.readstate').length, 0);
});

test('a phone that never answers cannot grow the ref map forever, and a late receipt is harmless', () => {
  const state = actionsState();
  const page = inbox(state);
  const reads = () => page.asked.filter((msg) => msg.t === 'sms.readstate');
  const refs = [];
  for (let i = 0; i < 17; i++) { const { menu } = openActions(page, state); menu.children.at(-1).onclick(); refs.push(reads().at(-1).ref); }
  const at = page.asked.length;
  page.received.get('sms.readstate.done')({ t: 'sms.readstate.done', ref: refs[0], ok: true });
  assert.equal(page.asked.length, at, 'the oldest ref was dropped, so its late receipt refreshes nothing');
  page.received.get('sms.readstate.done')({ t: 'sms.readstate.done', ref: refs.at(-1), ok: true });
  assert.ok(page.asked.length > at, 'the newest still refreshes');
});

test('the real update prompt hands the keyboard from the real Actions menu back to its button', () => {
  const win = { innerWidth: 420, innerHeight: 300, addEventListener() {} };
  const state = actionsState();
  const page = inbox(state, {}, { updater: true, window: win });
  const { trigger, menu } = openActions(page, state);
  assert.equal(page.document.activeElement, menu.children[0]);
  win.UpdaterModal.show({ latest: '9.9.9', current: '1.0.0', releaseNotes: 'Notes' });
  assert.equal(menuIn(page), undefined, 'the prompt dismissed the menu first');
  win.UpdaterModal.hide();
  assert.equal(page.document.activeElement, trigger, 'and returns to the Actions button');
});

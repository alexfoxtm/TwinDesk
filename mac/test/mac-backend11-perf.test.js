// TwinDesk — GPL-3.0, see LICENSE.
// Run with env -u NODE_PATH node --test mac/test/mac-backend11-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { after, test } = require('node:test');
const vm = require('node:vm');
const { create } = require('../../shared/i18n');

const load = Module._load;
Module._load = function (name) {
  if (name === 'electron' || name === 'ws') return {};
  return load.apply(this, arguments);
};
after(() => { Module._load = load; });
const { Link } = require('../link');

function loadUi() {
  const I18n = create('en');
  let writes = 0;
  class El {
    constructor(tag) {
      this.tagName = String(tag || '').toUpperCase();
      this.attributes = {};
      this.children = [];
      this.className = '';
      this._text = '';
      this.value = '';
      this.dataset = {};
      this.options = this.tagName === 'SELECT' ? [] : undefined;
      this.parentElement = null;
    }

    get textContent() { return this._text; }
    set textContent(value) { writes++; this._text = value == null ? '' : String(value); }
    setAttribute(key, value) { this.attributes[key] = String(value); }
    append(...children) {
      for (const child of children) {
        if (child == null || child === false) continue;
        child.parentElement = this;
        this.children.push(child);
        if (this.options && child.tagName === 'OPTION') this.options.push(child);
      }
    }

    replaceChildren(...children) {
      this.children = [];
      if (this.options) this.options.length = 0;
      this.append(...children);
    }

    closest() { return null; }
  }
  const nodes = [];
  const document = {
    activeElement: null,
    createElement: (tag) => new El(tag),
    querySelectorAll: (sel) => nodes.filter((node) => match(node, sel)),
  };
  const window = {
    macshare: {},
    MacShareProtocol: { HOTKEYS: ['AltRight'], hotkeyName: (name) => name },
    document,
  };
  const context = vm.createContext({ window, document, I18n, console });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../control.js'), 'utf8'), context, { filename: 'control.js' });
  return {
    UI: context.window.UI,
    I18n,
    document,
    nodes,
    El,
    reads: () => writes,
    reset() { writes = 0; },
    setI18n(next) { context.I18n = next; },
  };
}

function match(node, sel) {
  if (sel === '[data-side]') return node.dataset.side != null;
  if (sel === '[data-os]') return node.dataset.os != null;
  if (sel === '[data-peer]') return node.dataset.peer != null;
  return false;
}

// The peer text from before this cache: a state push must keep every field.
function peerOld(s, I18n, isTv) {
  const c = s && s.client;
  let os = c && c.os, name = c && c.name;
  if (!os && s) {
    const all = [...(s.paired || []), ...((s.guest && s.guest.hosts) || [])].sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
    const g = s.guest;
    const shown = g && g.shown && g.hosts.find((h) => h.id === g.shown);
    if (shown || all[0]) ({ os, name } = shown || all[0]);
  }
  os = os || 'win';
  const same = os === 'mac';
  const phoneOs = os === 'android' || os === 'ios';
  const pad = os === 'ios' && !!(s && s.phone && s.phone.info && s.phone.info.platform === 'ipados');
  const tv = !!(isTv && isTv(s));
  const kind = os === 'linux' ? 'Linux' : same ? 'Mac' : os === 'ios' ? (pad ? 'iPad' : 'iPhone') : tv ? 'TV' : phoneOs ? I18n.t('Phone') : 'PC';
  const me = (s && s.macName) || I18n.t('This Mac');
  name = name || I18n.t('the other computer');
  const Name = name.charAt(0).toUpperCase() + name.slice(1);
  return {
    os, same, kind, me, name, Name, phone: phoneOs, iphone: os === 'ios', tv, ico: tv ? 'tv' : os,
    there: name, here: me, meName: me,
    out: `${me} → ${name}`,
    in: `${name} → ${me}`,
    thereScreen: I18n.t('{name}’s screen', { name }),
  };
}

function guestLink(hosts, extra = {}) {
  return Object.assign(Object.create(Link.prototype), {
    hosts,
    status: { state: 'idle', message: '' },
    pairState: null,
    authed: false,
    busyBy: '',
    asleep: false,
    stopped: null,
    saidBy: '',
  }, extra);
}

test('peer labels stay equal across copies and still follow a rename, a connection and a locale', () => {
  const ui = loadUi();
  const { UI, I18n } = ui;
  let tvCalls = 0;
  UI.isTv = (s) => { tvCalls++; return !!(s && s.client && s.client.os === 'android' && s.phone && s.phone.info && s.phone.info.caps && s.phone.info.caps.includes('tv')); };
  const cases = [
    { macName: 'Mac', client: { os: 'mac', name: 'Work Mac' }, phone: { info: { platform: '' } } },
    { macName: 'Mac', client: { os: 'win', name: 'Desk' } },
    { macName: 'Mac', client: { os: 'linux', name: 'box' } },
    { macName: 'Mac', client: { os: 'ios', name: 'Pad' }, phone: { info: { platform: 'ipados' } } },
    { macName: 'Mac', client: { os: 'ios', name: 'Phone' }, phone: { info: { platform: 'iphone' } } },
    { macName: 'Mac', client: { os: 'android', name: 'Fold' }, phone: { info: { platform: '', caps: ['tv'] }, connected: { id: 'tv' } } },
    { macName: '', client: { os: 'mac', name: '' } },
    { client: { os: '', name: 'Ignored' }, paired: [{ os: 'mac', name: 'Saved', lastSeen: 1 }], guest: { hosts: [] } },
    { macName: 'Mac', paired: [{ os: 'win', name: 'Newer', lastSeen: 100 }], guest: { shown: 'old', hosts: [{ id: 'old', os: 'linux', name: 'Shown', lastSeen: 1 }] } },
    { macName: 'Mac', paired: [{ os: 'win', name: 'A', lastSeen: 5 }, { os: 'mac', name: 'B', lastSeen: 9 }], guest: { hosts: [{ id: 'h', os: 'linux', name: 'C', lastSeen: 8 }] } },
    { macName: 'Mac', paired: [], guest: { hosts: [], shown: '' } },
  ];
  for (const state of cases) {
    const again = structuredClone(state);
    const first = UI.peer(state);
    const before = tvCalls;
    const second = UI.peer(again);
    assert.equal(tvCalls, before + 1);
    assert.equal(second, first);
    assert.deepEqual({ ...first }, { ...peerOld(state, I18n, UI.isTv) });
    tvCalls = 0;
  }
  const saved = { id: 'h', os: 'mac', name: 'One', lastSeen: 4 };
  const named = { macName: 'Mac', paired: [saved], guest: { hosts: [] } };
  assert.equal(UI.peer(named).name, 'One');
  saved.name = 'Two';
  assert.equal(UI.peer(named).name, 'Two');
  assert.equal(UI.peer(named), UI.peer({ macName: 'Mac', paired: [{ os: 'mac', name: 'Two', lastSeen: 4 }], guest: { hosts: [] } }));
  assert.throws(() => UI.peer({ guest: { shown: 'gone' } }), /reading 'find'/);
  assert.equal(UI.peer({ macName: 'Mac', client: { os: 'mac', name: 'Work Mac' } }).name, 'Work Mac');
  const de = create('de');
  ui.setI18n(de);
  const german = UI.peer({ macName: 'Mac', client: { os: 'mac', name: 'Work Mac' } });
  assert.equal(german.thereScreen, de.t('{name}’s screen', { name: 'Work Mac' }));
  assert.notEqual(german, UI.peer({ macName: 'Studio', client: { os: 'mac', name: 'Work Mac' } }));
});

test('names repaints a connection change and a built card, and leaves an unchanged document alone', () => {
  const ui = loadUi();
  const { UI } = ui;
  UI.isTv = () => false;
  const side = new ui.El('span');
  side.dataset.side = 'name';
  const templ = new ui.El('span');
  templ.dataset.peer = 'Waiting for {name}.';
  templ.closest = () => null;
  ui.nodes.push(side, templ);
  const desk = { id: 'p', os: 'win', name: 'Desk', lastSeen: 3 };
  const offline = { macName: 'Mac', paired: [desk], guest: { hosts: [] }, phone: {} };
  const online = { macName: 'Mac', paired: [desk], guest: { hosts: [] }, phone: {}, client: desk };
  UI.names(offline);
  assert.equal(side.textContent, 'Desk');
  assert.equal(templ.textContent, 'Waiting for Desk.');
  ui.reset();
  assert.equal(UI.names(offline).name, 'Desk');
  assert.equal(ui.reads(), 0);
  UI.names(online);
  assert.ok(ui.reads() > 0);
  const card = new ui.El('div');
  let scoped = 0;
  card.querySelectorAll = (sel) => { scoped++; return [templ].filter((node) => match(node, sel)); };
  ui.reset();
  UI.names(online, card);
  UI.names(online, card);
  assert.ok(scoped >= 2);
  ui.reset();
  assert.equal(UI.names(online).name, 'Desk');
  assert.equal(ui.reads(), 0);
});

test('select sets an existing value without copying its options and still adds a missing one', () => {
  const { UI, document } = loadUi();
  const sel = UI.select([{ value: 'h264', label: 'H.264' }, { value: 'h265', label: 'H.265' }], () => {});
  assert.equal(sel.el.options.length, 2);
  sel.set('h264');
  assert.equal(sel.el.options.length, 2);
  assert.equal(sel.el.value, 'h264');
  sel.set('av1');
  assert.deepEqual(sel.el.options.map((o) => o.value), ['h264', 'h265', 'av1']);
  sel.set('av1');
  assert.equal(sel.el.options.length, 3);
  document.activeElement = sel.el;
  sel.set('h264');
  assert.equal(sel.el.value, 'av1');
  document.activeElement = null;
  sel.set('');
  assert.equal(sel.el.options.filter((o) => o.value === '').length, 1);
  sel.set('');
  assert.equal(sel.el.options.filter((o) => o.value === '').length, 1);
});

test('shortcut labels keep the symbol map, including an empty part, and repeat the same text', () => {
  const { UI } = loadUi();
  assert.equal(UI.keysLabel('Control+Alt+C'), '⌃⌥C');
  assert.equal(UI.keysLabel('Control+Alt+C'), '⌃⌥C');
  assert.equal(UI.keysLabel('Scrolllock'), 'Scroll Lock');
  assert.equal(UI.keysLabel('Control+'), '⌃');
  assert.equal(UI.keysLabel('+C'), 'C');
  assert.equal(UI.keysLabel('Control++C'), '⌃C');
  assert.equal(UI.keysLabel('Foo+Bar'), 'FooBar');
  assert.equal(UI.keysLabel(''), '');
  assert.equal(UI.keysLabel(), '');
  assert.equal(UI.keysLabel(null), '');
  assert.equal(UI.keysLabel('Control+Alt+Shift+Command+Scrolllock'), '⌃⌥⇧⌘Scroll Lock');
});

test('guest view reuses an unchanged host list and still publishes a rename, a pairing phase and a busy host', () => {
  const stored = { id: 'a', name: 'Host', os: 'mac', address: '192.0.2.8', port: 46545, lastSeen: 10, token: 'secret', fp: 'fp' };
  const link = guestLink([stored]);
  const first = link.view();
  assert.deepEqual(first, {
    status: { state: 'idle', message: '', busy: '', forHost: '' },
    pairing: null,
    hosts: [{ id: 'a', name: 'Host', os: 'mac', address: '192.0.2.8', lastSeen: 10 }],
  });
  assert.equal(first.hosts[0].token, undefined);
  assert.equal(first.hosts[0].fp, undefined);
  assert.equal(link.view(), first);
  first.hosts[0].lastSeen = 999;
  const rebuilt = link.view();
  assert.notEqual(rebuilt.hosts, first.hosts);
  assert.equal(rebuilt.hosts[0].lastSeen, 10);
  stored.lastSeen = 12;
  stored.name = 'Renamed';
  const renamed = link.view();
  assert.equal(renamed.hosts[0].name, 'Renamed');
  assert.equal(renamed.hosts[0].lastSeen, 12);
  assert.equal(link.view().hosts, renamed.hosts);
  link.hosts = [{ id: 'b', name: 'Other', os: 'win', address: '192.0.2.9', lastSeen: 3, token: 'other' }];
  assert.equal(link.view().hosts[0].name, 'Other');
  assert.equal(link.view().hosts[0].token, undefined);

  link.status = { state: 'stopped', message: 'bye' };
  const stopped = link.view();
  assert.equal(stopped.status.state, 'stopped');
  assert.equal(stopped.status.message, 'bye');
  assert.equal(renamed.status.state, 'idle');
  link.stopped = { why: 'released', message: '' };
  link.saidBy = 'b';
  assert.equal(link.view().status.forHost, 'b');
  link.saidBy = 'missing';
  assert.equal(link.view().status.forHost, '');
  link.stopped = null;
  link.busyBy = 'In use';
  assert.equal(link.view().status.busy, 'In use');
  link.authed = true;
  assert.equal(link.view().status.busy, '');

  link.authed = false;
  link.busyBy = '';
  link.pairState = { phase: 'code', address: '192.0.2.9', port: 1, name: 'Other', code: '123', error: '' };
  const coding = link.view();
  assert.equal(link.view(), coding);
  assert.equal(coding.pairing.code, '123');
  assert.equal(coding.pairing.token, undefined);
  link.pairState.phase = 'waiting';
  link.pairState.code = '';
  const waiting = link.view();
  assert.notEqual(waiting, coding);
  assert.equal(waiting.pairing.phase, 'waiting');
  assert.equal(coding.pairing.phase, 'code');
  link.pairState = null;
  assert.equal(link.view().pairing, null);

  const other = guestLink([{ id: 'z', name: 'Z', os: 'linux', address: '192.0.2.10', lastSeen: 1 }]);
  assert.equal(other.view().hosts[0].id, 'z');
  assert.equal(link.view().hosts[0].name, 'Other');
});

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const vm = require('node:vm');
const file = require.resolve('../mesh/main.js');
const source = require('node:fs').readFileSync(file, 'utf8');
const P = require('../../shared/protocol');

function section(start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, start);
  return source.slice(from, to);
}

test('Mesh keeps unchanged menus, but refreshes status, checkboxes and same-label pairing targets', () => {
  const trays = [], menus = [], paired = [];
  const state = { client: { id: 'a', name: 'Laptop', os: 'mac', rttMs: 8 },
    found: [{ id: 'b', name: 'Office', os: 'mac' }] };
  const settings = { kvm: {}, keys: {}, app: {}, sharing: { on: true }, files: {}, clipboard: {}, audio: {} };
  const i18n = require('../../shared/i18n').create('en');
  let mode = 'mirror';
  const update = vm.runInNewContext(section('function applyAppMenu(', '// Settings (#238)') +
    section('function updateTray()', 'app.whenReady().then') + '\nupdateTray;', {
    P, state, settings, id: { macName: 'Home' }, t: (...args) => i18n.t(...args),
    CL: require('../../shared/cursorlock'), trayMenu: require('../../shared/traymenu'), appMenu: require('../app-menu'),
    trayKey: '', appMenuKey: '', modulesAtStart: [], app: {}, updates: null,
    tray: { setToolTip() {}, setContextMenu: m => trays.push(m) },
    Menu: { buildFromTemplate: m => m, setApplicationMenu: m => menus.push(m) },
    svc: { kvm: { mode: 'home' }, pcView: { isOpen: false } }, displayMode: () => mode,
    actions: { pairWith: id => paired.push(id), showPcView() {} }, showWindow() {}, sendMenu() {},
  });
  const items = menu => menu.flatMap(item => item.submenu ? items(item.submenu) : [item]);
  for (let i = 0; i < 100; i++) update();
  assert.equal(trays.length, 1);
  assert.equal(menus.length, 1);
  state.found = [{ ...state.found[0], id: 'c' }];
  update();
  for (const menu of [trays.at(-1), menus.at(-1)]) items(menu).find(x => x.label === 'Office (Mac)').click();
  assert.deepEqual(paired, ['c', 'c']);
  state.client.rttMs = 15;
  update();
  assert.match(trays.at(-1)[0].label, /15 ms/);
  mode = 'extend';
  update();
  assert.ok(items(trays.at(-1)).find(x => x.label === 'Extend').checked);
  settings.files.pasteKeys = 'Command+V';
  update();
  assert.ok(items(menus.at(-1)).some(x => x.label?.includes('⌘V')));
  const receive = () => items(trays.at(-1)).find(x => x.label === 'Receive Screen');
  receive().checked = true;
  receive().click(receive()); // opening the viewer is deferred
  update();
  assert.equal(receive().checked, false);
});

test('empty Mesh skips display reads, drops stale delivery state and sends again on reconnect', () => {
  const ids = ['a'], sent = [];
  let reads = 0;
  const ctx = {
    require: require('node:module').createRequire(file), P, sharingBy: 'a', screenStateKey: '', screenStateSockets: new Map(),
    settings: { sharing: { on: true } }, displayMode: () => 'mirror',
    hub: { bus: { connectedIds: () => ids, send: (id, msg) => sent.push(msg) }, sessions: new Map() },
    svc: { displays: { list() { reads++; return []; } }, input: { enabled: () => false },
      stream: { byId: new Map([['a', { peer: { current: { conn: {} } }, _sharing: () => true }]]) } },
  };
  const send = vm.runInNewContext(section('function sendScreenState()', 'function displayPick(') + '\nsendScreenState;', ctx);
  send();
  const connectedReads = reads;
  ids.pop();
  for (let i = 0; i < 100; i++) send();
  assert.equal(reads, connectedReads);
  assert.equal(ctx.screenStateSockets.size, 0);
  ids.push('a');
  send();
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], sent[1]);
  ids.pop();
  ctx.settings.sharing.on = false;
  send();
  assert.equal(ctx.sharingBy, '');
});

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run the Mesh publisher and its layout and matrix callbacks without Electron.
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const vm = require('node:vm');

const file = require.resolve('../mesh/main.js');
const main = readFileSync(file, 'utf8');
function section(start, end) {
  const from = main.indexOf(start);
  const to = main.indexOf(end, from);
  assert.ok(from >= 0 && to > from, start);
  return main.slice(from, to);
}

function fixture() {
  let flush;
  const sent = [], errors = [];
  const f = {
    require: createRequire(file), console: { error: (...args) => errors.push(args) },
    setImmediate(fn) { assert.equal(flush, undefined); flush = fn; },
    run() { const fn = flush; flush = undefined; fn(); },
    sent, errors, reads: 0, peers: [], state: { helper: {} },
    hub: { facade: {}, peers() { f.reads++; return f.peers; } },
    mesh: { known: () => [] }, peer: null, svc: null, links: null, pairing: null, discovery: null,
    win: { isDestroyed: () => false, webContents: { send: (_, s) => sent.push(structuredClone(s)) } },
    settings: { ui: {} }, modulesAtStart: [], Look: { view() {} }, systemPreferences: {},
    interfaces: () => [], displayMode: () => 'mirror', meshSession: () => null,
    applyShelfWatch() {}, sendScreenState() {}, updateTray() {},
    dropRoom: null, sharedFolderSettings: null, padShare: null, mgr: null, unlocker: null,
    dbg: null, localApi: null, rzKey: null, web: null, localsend: null, googleMessages: null,
    chats: null, devctl: null, phoneHub: null, folders: null, updates: null, pairSync: null,
    meshView: null, settingsWin: null, controlWatch: require('../win-watch').createWatch(),
    onWatchEdge() {}, ipcMain: new (require('node:events').EventEmitter)(),
  };
  vm.runInNewContext([
    section('let pushQueued = false;', '// The ping time changes'),
    section("ipcMain.on('control-visible'", 'function createWindow()'),
    section('function noteControlVisible(', 'function dockIcon()'),
    section('const known = (pid)', 'meshLayoutApi = require('),
    'this.layoutSync = {', section('knownIds: () =>', 'myDisplays: () =>'),
    'state() { return this.knownIds().filter(this.online); } };',
    'this.edges = { view: () => known("pc").name, tick() {} };',
  ].join('\n'), f);
  return f;
}

test('a queued burst reads one current roster, including via peers, and the next push sees a reconnect', () => {
  const f = fixture();
  for (let i = 0; i < 1000; i++) {
    f.peers = [{ id: 'pc', name: 'Old', state: i % 2 ? 'waiting' : 'connected' }];
    f.pushState();
  }
  f.peers = [{ id: 'pc', name: 'Away', state: 'waiting' }, { id: 'via', state: 'via' }];
  f.run();
  assert.equal(f.reads, 1);
  assert.deepEqual(f.sent[0].layout, ['via']);
  assert.equal(f.sent[0].matrix, 'Away');
  f.peers = [{ id: 'pc', name: 'New', state: 'connected' }];
  assert.equal(f.layoutSync.online('pc'), true, 'live crossing before the next push');
  f.pushState();
  f.run();
  assert.deepEqual(f.sent[1].layout, ['pc']);
  assert.equal(f.sent[1].matrix, 'New');
  assert.deepEqual(f.errors, []);
});

test('a failed matrix leaves no stale roster for live layout reads or a destroyed window', () => {
  const f = fixture();
  f.peers = [{ id: 'pc', state: 'connected' }];
  f.edges.view = () => { throw Error('matrix failed'); };
  f.pushState();
  f.run();
  assert.match(f.errors[0][1], /matrix failed/);
  f.peers = [];
  assert.equal(f.layoutSync.online('pc'), false);
  assert.deepEqual([...f.layoutSync.knownIds()], []);
  f.edges = null;
  const reads = f.reads;
  f.pushState();
  f.win.isDestroyed = () => true;
  f.run();
  assert.equal(f.errors.length, 1);
  assert.deepEqual(f.sent, []);
  assert.equal(f.reads, reads, 'no snapshot for a destroyed window');
});

test('hidden, minimized and covered pushes keep the tray, shortcuts and mesh live without snapshots', () => {
  const f = fixture();
  const calls = [];
  const count = (name) => () => calls.push(name);
  const connected = ['pc'];
  f.peer = { current: { deviceId: 'pc', name: 'New' } };
  f.discovery = { list: () => [{ id: 'found' }] };
  f.settings = { kvm: { jumps: { pc: 'A' } }, keys: { lockKeys: 'B' }, rezume: { on: true, key: 'C' } };
  f.hub.filesRelay = { refresh: count('relay') };
  f.dropRoom = { state: count('drop') };
  f.googleMessages = { sync: count('messages') };
  f.chats = { sync: count('chats') };
  f.applyShelfWatch = count('shelf');
  f.svc = {
    android: { refresh: count('android') },
    kvm: { hub: { bus: { connectedIds: () => connected } } },
    rzSolo: { id: () => 'pc' }, fileClip: { syncConnected: (on) => calls.push(on) },
    stream: { syncScopedScreens: count('scoped') },
  };
  f.lockKey = { sync: (key) => calls.push(key) };
  f.jumpKeys = { sync: (keys) => calls.push(keys.pc) };
  f.rzKey = { sync: (keys) => calls.push(keys.rezume) };
  f.pairSync = { check: count('pair') };
  f.edges.tick = count('edges');
  f.meshView = { tick: count('mesh') };
  f.mgr = { tick: count('mgr') };
  f.web = { hub: { screen: { video: true }, refreshScreen: count('web') } };
  f.sendScreenState = count('screen');
  f.updateTray = () => calls.push(f.state.client.name, f.state.found[0].id);
  for (const mode of ['hidden', 'minimized', 'covered']) {
    f.win.isVisible = () => mode !== 'hidden';
    f.win.isMinimized = () => mode === 'minimized';
    if (mode === 'covered') f.ipcMain.emit('control-visible', { sender: f.win.webContents }, false);
    f.pushState();
    f.run();
    assert.deepEqual(f.errors, []);
    assert.deepEqual(calls.splice(0).sort(), ['shelf', 'relay', 'android', 'A', 'B', 'C', true,
      'drop', 'messages', 'chats', 'pair', 'edges', 'mesh', 'mgr', 'scoped', 'screen', 'web', 'New', 'found'].sort(), mode);
    assert.equal(f.reads, 0);
    assert.deepEqual(f.sent, []);
  }
});

test('only Settings receives a covered update, then the current control page gets one fresh snapshot', () => {
  const f = fixture();
  const settings = [];
  const report = (visible, sender = f.win.webContents) => f.ipcMain.emit('control-visible', { sender }, visible);
  report(false);
  f.settingsWin = { isOpen: () => true, send: (_, s) => settings.push(structuredClone(s)) };
  f.peers = [{ id: 'pc', name: 'First' }];
  f.pushState();
  f.run();
  assert.equal(settings[0].matrix, 'First');
  assert.deepEqual(f.sent, []);
  f.settingsWin = null;
  f.peers = [{ id: 'pc', name: 'Latest' }];
  report(true, {}); // an unrelated renderer cannot wake the control window
  f.pushState();
  f.run();
  assert.deepEqual(f.sent, []);
  report(true);
  f.run();
  report(true);
  assert.deepEqual(f.sent.map((s) => s.matrix), ['Latest']);
  assert.equal(f.reads, 2);
  assert.deepEqual(f.errors, []);
});

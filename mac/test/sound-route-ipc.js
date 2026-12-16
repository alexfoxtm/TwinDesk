// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The soundRoute IPC handlers (mac/ipc.js, mac/mesh/ipc.js) carry the mixer's device name from the
// control window to the sound class: it is the only identity a delayed edit has after the trip, so
// dropping it would let a stale edit reach whatever device is there then. A stub Electron and a
// recording ctx.audio, no device or sound.
// Run: node mac/test/sound-route-ipc.js
'use strict';

const assert = require('assert');
const Module = require('module');
const { EventEmitter } = require('events');

const handlers = new Map();
const ipcMain = Object.assign(new EventEmitter(), {
  handle(name, fn) { handlers.set(name, fn); },
  removeHandler(name) { handlers.delete(name); },
});
// Only what the Mac's main process touches while registering its handlers; the rest is inert.
const electron = new Proxy({ ipcMain }, {
  get(t, k) {
    if (k in t) return t[k];
    if (k === 'app') return { getPath: () => '/tmp', getName: () => 'TwinDesk', getVersion: () => '0', isReady: () => true, whenReady: () => Promise.resolve(), on() {} };
    if (k === 'screen') return Object.assign(new EventEmitter(), { getPrimaryDisplay: () => ({ id: 1, workArea: { x: 0, y: 0, width: 1, height: 1 }, bounds: { x: 0, y: 0, width: 1, height: 1 } }), getAllDisplays: () => [], getCursorScreenPoint: () => ({ x: 0, y: 0 }) });
    if (k === 'BrowserWindow') return class { static getFocusedWindow() {} static getAllWindows() { return []; } };
    if (k === 'Menu') return { buildFromTemplate: () => ({}), setApplicationMenu() {} };
    if (k === 'systemPreferences') return { getMediaAccessStatus: () => 'granted', askForMediaAccess: async () => true };
    if (k === 'shell') return { openExternal: async () => {} };
    if (k === 'dialog') return { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showMessageBox: async () => ({ response: 0 }) };
    if (k === 'clipboard') return { writeText() {}, readText: () => '' };
    if (k === 'powerMonitor') return new EventEmitter();
    if (k === 'globalShortcut') return { register: () => true, unregister() {}, unregisterAll() {} };
    return new Proxy(function () {}, { get: () => () => {}, apply: () => {} });
  },
});
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return electron;
  return load.call(this, id, ...args);
};

// Fields setupIpc reads while registering; anything else is an inert stub.
const stub = new Proxy(function () {}, {
  get(t, k) { return k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : stub; },
  apply() { return stub; },
});
function ctxWith(calls) {
  return new Proxy({
    settings: {},
    pushState() {},
    server: Object.assign(new EventEmitter(), { current: null }),
    state: { connect: {} },
    getControlWindow: () => null,
    audio: { setRoute(...args) { calls.push(args); } },
  }, {
    get(t, k) { return k in t ? t[k] : stub; },
  });
}

function check(modulePath, run) {
  handlers.clear();
  const calls = [];
  const { setupIpc } = require(modulePath);
  setupIpc(ctxWith(calls));
  const handler = handlers.get('soundRoute');
  assert.strictEqual(typeof handler, 'function', 'the soundRoute handler is registered');
  run(handler, calls);
}

// Direct: setRoute(dir, outs, owner), with a route and with System default (outs null).
check('../ipc.js', (h, calls) => {
  h({}, { id: 'peer', dir: 'out', outs: [{ id: 'spk1', vol: 1 }], owner: 'peer-a' });
  assert.deepStrictEqual(calls.pop(), ['out', [{ id: 'spk1', vol: 1 }], 'peer-a'], 'Direct passes the device name on with a route');
  h({}, { id: 'peer', dir: 'in', outs: null, owner: 'peer-a' });
  assert.deepStrictEqual(calls.pop(), ['in', null, 'peer-a'], 'and with System default');
});

// Multi-device: setRoute(id, dir, outs, owner), the row's device first.
check('../mesh/ipc.js', (h, calls) => {
  h({}, { id: 'dev-a', dir: 'out', outs: [{ id: 'spk1', vol: 1 }], owner: 'peer-a' });
  assert.deepStrictEqual(calls.pop(), ['dev-a', 'out', [{ id: 'spk1', vol: 1 }], 'peer-a'], 'Multi-device passes the device and its name on');
  h({}, { id: 'dev-a', dir: 'out', outs: null, owner: 'peer-a' });
  assert.deepStrictEqual(calls.pop(), ['dev-a', 'out', null, 'peer-a'], 'and with System default');
});

Module._load = load;
console.log('sound-route IPC: the mixer’s device name reaches the sound class');

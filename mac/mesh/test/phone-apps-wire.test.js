// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The wire between the control window and the phone's preinstalled apps (mac/mesh/ipc.js sysApps and
// textBackup, mac/mesh/preload-control.js): the two routes are registered, the preload invokes them by
// name with the argument it was given, and the handler dispatches list/remove/restore to the real
// SysApps over the active phone's bridge and reads that bridge at call time.
// Run with: node mac/mesh/test/phone-apps-wire.test.js
'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const { runTests } = require('./lib/run.js');

const SERIAL = 'R58M123';

// One control window: a fake ipcMain collects the routes, a fake ipcRenderer records and dispatches
// what the preload invokes, and the real ipc.js and preload-control.js are loaded against them.
function harness() {
  const handlers = new Map();
  const invoked = [];
  const ipcMain = new EventEmitter();
  ipcMain.handle = (name, fn) => handlers.set(name, fn);
  const event = {};
  const ipcRenderer = {
    invoke: (name, ...args) => {
      invoked.push([name, ...args]);
      return Promise.resolve(handlers.get(name)(event, ...args));
    },
    send: (name, ...args) => invoked.push([name, ...args]),
    on() {},
  };
  let api;
  const electron = {
    ipcMain,
    ipcRenderer,
    contextBridge: { exposeInMainWorld: (name, value) => { if (name === 'macshare') api = value; } },
    webUtils: { getPathForFile: () => '' },
    shell: {}, app: {}, screen: {}, dialog: {}, clipboard: {}, Menu: {}, systemPreferences: {},
  };

  const runs = [];
  const bridge = {
    state: 'ready',
    serial: SERIAL,
    adb: {
      run: async (args) => {
        runs.push(args);
        const cmd = args[args.length - 1];
        if (cmd === 'pm list packages -s -u --user 0') return { code: 0, out: 'package:android\npackage:com.example.extra\npackage:com.android.systemui\n', err: '' };
        if (cmd === 'pm list packages -s --user 0') return { code: 0, out: 'package:android\npackage:com.android.systemui\n', err: '' };
        if (cmd === 'pm list packages -s -d --user 0') return { code: 0, out: '', err: '' };
        if (cmd.startsWith('pm uninstall')) return { code: 0, out: 'Success', err: '' };
        if (cmd.startsWith('cmd package install-existing')) return { code: 0, out: 'Package com.example.extra installed for user: 0', err: '' };
        return { code: 1, out: '', err: 'fixture: unknown command ' + cmd };
      },
    },
  };
  let backups = 0;
  const ctx = {
    settings: {},
    state: { connect: {}, permissions: {} },
    server: { on() {} },
    getControlWindow: () => null,
    phone: { bridge, assetsView: () => [], retryApps: () => false },
    phoneHub: () => ({ textBackup: () => { backups++; return { ok: true, dir: '/fixture/backup' }; } }),
  };

  const load = Module._load;
  Module._load = function (name, ...args) {
    if (name === 'electron') return electron;
    if (name === './store') return { saveSettings() {} };
    return load.call(this, name, ...args);
  };
  try {
    const ipcPath = require.resolve('../ipc.js');
    const preloadPath = require.resolve('../preload-control.js');
    delete require.cache[ipcPath];
    delete require.cache[preloadPath];
    require(ipcPath).setupIpc(ctx);
    require(preloadPath);
  } finally {
    Module._load = load;
  }
  return { api, handlers, invoked, runs, bridge, backups: () => backups };
}

const tests = [
  ['both routes are registered and the preload exposes them', async () => {
    const h = harness();
    assert.ok(h.handlers.has('sysApps'), 'sysApps route is registered');
    assert.ok(h.handlers.has('textBackup'), 'textBackup route is registered');
    assert.equal(typeof h.api.sysApps, 'function');
    assert.equal(typeof h.api.textBackup, 'function');
  }],

  ['sysApps dispatches list, remove and restore over the phone bridge', async () => {
    const h = harness();
    const listed = await h.api.sysApps();
    assert.deepEqual(listed, {
      ok: true,
      apps: [
        { pkg: 'android', state: 'on', keep: true },
        { pkg: 'com.android.systemui', state: 'on', keep: true },
        { pkg: 'com.example.extra', state: 'removed', keep: false },
      ],
    });
    assert.deepEqual(h.runs.map((a) => a[a.length - 1]), [
      'pm list packages -s -u --user 0', 'pm list packages -s --user 0', 'pm list packages -s -d --user 0',
    ], 'list asks the phone for all, installed and disabled packages');
    assert.ok(h.runs.every((a) => a[0] === '-s' && a[1] === SERIAL), 'every command goes to the active phone serial');

    assert.deepEqual(await h.api.sysApps({ a: 'remove', pkg: 'com.example.extra' }), { ok: true });
    assert.deepEqual(h.runs.at(-1), ['-s', SERIAL, 'shell', 'pm uninstall -k --user 0 com.example.extra']);

    assert.deepEqual(await h.api.sysApps({ a: 'restore', pkg: 'com.example.extra' }), { ok: true });
    assert.deepEqual(h.runs.at(-1), ['-s', SERIAL, 'shell', 'cmd package install-existing --user 0 com.example.extra']);

    const before = h.runs.length;
    assert.deepEqual(await h.api.sysApps({ a: 'remove', pkg: 'com.android.systemui' }),
      { ok: false, error: 'The phone needs this one' });
    assert.equal(h.runs.length, before, 'a package the phone needs never reaches adb');
    assert.deepEqual(h.invoked.at(-1), ['sysApps', { a: 'remove', pkg: 'com.android.systemui' }], 'preload passes the request through unchanged');
  }],

  ['sysApps reads the bridge at call time, not when the route was registered', async () => {
    const h = harness();
    h.bridge.state = 'off';
    assert.deepEqual(await h.api.sysApps(), {
      ok: false, apps: [], error: 'Turn on wireless debugging for the phone first',
    });
    assert.equal(h.runs.length, 0, 'no adb command runs without a ready bridge');
    h.bridge.state = 'ready';
    h.bridge.serial = 'R58M456';
    assert.equal((await h.api.sysApps()).ok, true, 'the same route works once the bridge is ready');
    assert.equal(h.runs[0][1], 'R58M456', 'the serial is read again, not kept from the first call');
  }],

  ['textBackup goes to the active phone and its answer comes back', async () => {
    const h = harness();
    assert.deepEqual(await h.api.textBackup(), { ok: true, dir: '/fixture/backup' });
    assert.equal(h.backups(), 1);
    assert.deepEqual(h.invoked.at(-1), ['textBackup'], 'preload sends no argument');
  }],
];

runTests(tests);

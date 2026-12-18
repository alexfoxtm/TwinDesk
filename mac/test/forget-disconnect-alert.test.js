// TwinDesk — GPL-3.0, see LICENSE.
// Forget takes a phone's Disconnect alert away, in Direct and Multi-device: the notification a
// dropped session shows is closed when that device is forgotten (issue #91). An empty or missing
// id forgets nothing.
// Run with: node --test mac/test/forget-disconnect-alert.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const path = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');

let electron;
const load = Module._load;
Module._load = function (id, ...args) {
  return id === 'electron' ? electron : load.call(this, id, ...args);
};
test.after(() => { Module._load = load; });

function bridge(mode) {
  const root = mode === 'Mesh' ? '../mesh' : '..';
  const handlers = new Map();
  const ipcMain = new EventEmitter();
  ipcMain.handle = (channel, fn) => handlers.set(channel, fn);
  const frame = { url: pathToFileURL(path.resolve(__dirname, root, 'control.html')).href };
  const event = { sender: { mainFrame: frame }, senderFrame: frame };
  let api;
  electron = {
    ipcMain,
    contextBridge: { exposeInMainWorld: (_, methods) => { api = methods; } },
    ipcRenderer: {
      send(channel, arg) { ipcMain.emit(channel, event, arg); },
      async invoke(channel, arg) {
        const handler = handlers.get(channel);
        if (!handler) throw new Error('IPC handler unavailable');
        return handler(event, arg);
      },
    },
  };
  require(root + '/preload-control.js');
  const { setupIpc } = require(root + '/ipc.js');
  return { api, setupIpc };
}

for (const mode of ['Direct', 'Mesh']) {
  test(`${mode} Forget takes the device's Disconnect alert away`, () => {
    const { api, setupIpc } = bridge(mode);
    const forgotten = [];
    const ctx = {
      state: { connect: {} },
      settings: {},
      pushState() {},
      server: new EventEmitter(),
      link: { hosts: [] },
      pairing: { forget() {} },
      terminal: { forget() {} },
      batteryAlerts: { forget() {} },
      disconnectAlerts: { forget: (id) => forgotten.push(id) },
    };
    if (mode === 'Mesh') {
      ctx.hub = { bus: { onPeer() {} }, forgetPeer() {} };
      ctx.kvm = { forgetDevice() {} };
    }
    setupIpc(ctx);

    api.forget('phone-1');
    assert.deepEqual(forgotten, ['phone-1']);
    if (mode === 'Mesh') {
      api.forgetPeer('phone-2');
      assert.deepEqual(forgotten, ['phone-1', 'phone-2'], 'forgetting a peer takes its alert away too');
    }

    forgotten.length = 0;
    api.forget('');
    api.forget(null);
    if (mode === 'Mesh') api.forgetPeer('');
    assert.deepEqual(forgotten, [], 'an empty or missing id forgets nothing');
  });
}

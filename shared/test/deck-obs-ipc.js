// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { test } = require('node:test');

for (const os of ['mac', 'windows', 'linux']) {
  function setup() {
    const mesh = resolve(__dirname, '../..', os, 'mesh');
    const page = pathToFileURL(resolve(mesh, os === 'mac' ? 'control.html' : 'app.html')).href;
    const handlers = new Map();
    const senderFrame = { url: page + '?language=en#deck' };
    const event = { senderFrame, sender: { mainFrame: senderFrame } };
    let current = { webContents: event.sender, isDestroyed: () => false };
    let exposed;
    const electron = {
      ipcMain: { handle: (name, fn) => handlers.set(name, fn), on() {} },
      ipcRenderer: { invoke: (name, ...args) => Promise.resolve(handlers.get(name)(event, ...args)) },
      contextBridge: { exposeInMainWorld: (_name, api) => { exposed = api; } },
    };
    const calls = [];
    const service = {
      obsConfig: () => ({ port: 4455, hasPass: true }),
      setObs: (value) => { calls.push(value); return { on: true }; },
      state: async (obs, mix) => { calls.push([obs, mix]); return {}; },
    };
    const load = Module._load;
    Module._load = function (name, ...args) {
      if (name === 'electron') return electron;
      if (name === './store') return { saveSettings() {} };
      return load.call(this, name, ...args);
    };
    try {
      const ipc = resolve(mesh, 'ipc.js');
      delete require.cache[ipc];
      const registration = require(ipc);
      const setupIpc = os === 'mac' ? registration.setupIpc : registration;
      setupIpc({ settings: {}, state: { connect: {} }, getControlWindow: () => current,
        deck: os === 'mac' ? service : () => service });
      const preload = resolve(mesh, os === 'mac' ? 'preload-control.js' : 'preload-app.js');
      delete require.cache[preload];
      require(preload);
    } finally {
      Module._load = load;
    }
    return { api: exposed, event, calls, handlers, replaceWindow: () => { current = { ...current, webContents: {} }; } };
  }

  test(`${os} Deck preload configures OBS and requests the right state`, async () => {
    const { api, calls } = setup();
    assert.deepEqual(await api.deckObs(), { port: 4455, hasPass: true });
    assert.deepEqual(await api.deckSetObs({ port: 4456, pass: '' }), { on: true });
    await api.deckState(true);
    await api.deckState('mix');
    assert.deepEqual(calls, [{ port: 4456, pass: '' }, [true, false], [false, true]]);
  });

  test(`${os} Deck handlers deny malformed settings and other frames or windows`, async () => {
    const { api, event, calls, handlers, replaceWindow } = setup();
    const settings = { port: 4456, pass: '' };
    assert.deepEqual(await api.deckSetObs({ ...settings, port: 'http://external.invalid' }), { on: false });
    const otherFrame = { ...event, senderFrame: { url: event.senderFrame.url } };
    assert.deepEqual(handlers.get('deckSetObs')(otherFrame, settings), { on: false });
    assert.equal(handlers.get('deckObs')(otherFrame), null);
    replaceWindow();
    assert.deepEqual(await api.deckSetObs(settings), { on: false });
    assert.equal(await api.deckObs(), null);
    assert.deepEqual(await api.deckState(true), {});
    assert.deepEqual(calls, []);
  });
}

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files › Pause, Resume and Remove reach the same IPC actions in Direct and Multi-device:
// each real preload exposes the three functions, and each sends its own channel with the
// batch or entry id unchanged. Electron's transport is stubbed; no transfer runs.
// Run with: node --test mac/test/preload-file-actions.test.js
'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const { test } = require('node:test');

let electron;
const load = Module._load;
Module._load = function (id, ...args) {
  return id === 'electron' ? electron : load.call(this, id, ...args);
};
test.after(() => { Module._load = load; });

function expose(file) {
  const sent = [];
  let api;
  electron = {
    contextBridge: { exposeInMainWorld: (name, methods) => { assert.equal(name, 'macshare'); api = methods; } },
    ipcRenderer: { send: (channel, arg) => sent.push([channel, arg]), invoke: async () => ({}) },
    webUtils: { getPathForFile: () => '' },
  };
  const resolved = require.resolve(file);
  delete require.cache[resolved];
  require(resolved);
  return { api, sent };
}

for (const [mode, file] of [['Direct', '../preload-control.js'], ['Multi-device', '../mesh/preload-control.js']]) {
  test(`${mode} control window sends Files Pause, Resume and Remove to their own actions`, () => {
    const { api, sent } = expose(file);
    for (const name of ['pauseSend', 'resumeSend', 'forgetSend']) {
      assert.equal(typeof api[name], 'function', `${mode} exposes ${name}`);
    }
    api.pauseSend('batch-7');
    api.resumeSend('entry-7');
    api.forgetSend('entry-7');
    assert.deepEqual(sent, [
      ['pauseSend', 'batch-7'],
      ['resumeSend', 'entry-7'],
      ['forgetSend', 'entry-7'],
    ], `${mode} sends each action with its argument unchanged`);
  });
}

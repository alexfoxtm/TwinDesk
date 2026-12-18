// Settings is its own window (#238): Command-comma opens it from the app menu instead of the
// main window, and one window is reused, on the pane last asked for.
// Run: node --test mac/test/settings-window.test.js
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { appMenu } = require('../../shared/traymenu.js');
const { withElectron } = require('./lib/file-shelf-electron.js');

const model = (extra) => ({
  t: (text) => text,
  found: [],
  byAddress() {},
  lookAgain() {},
  status: '',
  ...extra,
});

function settingsItem(menu) {
  return menu[0].submenu.find((item) => item.label === 'Settings…');
}

test('the app menu’s Settings… opens the Settings window, with Command-comma', () => {
  const opened = [];
  const item = settingsItem(appMenu(model({ open: () => opened.push('main'), settings: () => opened.push('settings') })));
  assert.equal(item.accelerator, 'CmdOrCtrl+,');
  item.click();
  assert.deepEqual(opened, ['settings'], 'not the main window');
});

test('without a Settings window the item still opens the main window', () => {
  const opened = [];
  const item = settingsItem(appMenu(model({ open: () => opened.push('main') })));
  item.click();
  assert.deepEqual(opened, ['main']);
});

test('one Settings window, reopened on the pane asked for, in the app’s language', () => withElectron(() => {
  const { createSettingsWindow } = require('../settings-window.js');
  const preload = '/tmp/preload-control.js';
  const settings = { ui: { settingsPane: 'network' } };
  const w = createSettingsWindow({ preload, getSettings: () => settings, getLanguage: () => 'de', t: (text) => text });
  assert.equal(w.isOpen(), false, 'nothing before the first open');

  const first = w.open();
  assert.equal(w.isOpen(), true);
  assert.equal(first.opts.title, 'Settings');
  assert.equal(first.opts.resizable, false, 'a Settings window has one size');
  assert.equal(first.opts.webPreferences.preload, preload);
  assert.deepEqual(first.loaded, [path.join(__dirname, '..', 'settings.html'), { query: { pane: 'network', language: 'de' } }],
    'its own page, on the remembered pane, in the current language (not English by default)');

  const sent = [];
  first.webContents.send = (channel, payload) => sent.push([channel, payload]);
  const second = w.open('devices');
  assert.equal(second, first, 'the same window');
  assert.deepEqual(sent, [['settings-pane', 'devices']], 'it switches to the pane asked for');

  first.close();
  assert.equal(w.isOpen(), false);
  const third = w.open();
  assert.notEqual(third, first, 'a new one after it closed');
  assert.deepEqual(third.loaded, [path.join(__dirname, '..', 'settings.html'), { query: { pane: 'devices', language: 'de' } }],
    'the last pane used in this run, still in the app’s language');
}));

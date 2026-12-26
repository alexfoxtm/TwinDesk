// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const store = require('../store');

const main = fs.readFileSync(require.resolve('../main'), 'utf8');

test.beforeEach(t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'direct-main-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  store.init(dir);
});

test('Direct tray skips idle display reads and follows the live mode and reconnect target', () => {
  const settings = store.loadSettings();
  const state = { client: null, found: [] };
  let mode = 'mirror', reads = 0, views = 0, builds = 0, model, clicked;
  const update = vm.runInNewContext(main.slice(main.indexOf('function updateTray()'), main.indexOf('app.whenReady().then')) + '\nupdateTray', {
    state, settings, trayKey: '', tray: { setToolTip() {}, setContextMenu() { builds++; } },
    svc: { kvm: {}, pcView: {} }, id: { macName: 'Desk' }, updates: null, modulesAtStart: [],
    link: { view() { views++; return { hosts: [{ id: 'a', name: 'A' }], status: { state: 'stopped' } }; } },
    shownHost: () => null, actions: { connectAgain: id => { clicked = id; } },
    displayMode() { reads++; return mode; }, shareAs: value => { clicked = value; },
    P: require('../../shared/protocol'), CL: require('../../shared/cursorlock'), t: require('../../shared/i18n').create('en').t,
    trayMenu: require('../../shared/traymenu'), Menu: { buildFromTemplate: x => x },
    applyAppMenu(m) { model = m; }, rezumeItems: () => [], showWindow() {},
  });
  update();
  mode = 'extend';
  update();
  assert.equal(builds, 1);
  assert.equal(reads, 0);
  model.again.click();
  assert.equal(clicked, 'a');
  state.client = { id: 'b', os: 'mac', name: 'B' };
  update();
  assert.equal(model.again, null);
  assert.equal(reads, 0);
  settings.sharing.on = true;
  update();
  assert.equal(model.screen[1].checked, true);
  model.screen[2].set(true);
  assert.equal(clicked, 'mirror');
  mode = 'mirror';
  update();
  assert.equal(model.screen[1].checked, false);
  assert.equal(model.screen[2].checked, true);
  settings.sharing.on = false;
  update();
  assert.equal(model.screen[2].checked, false);
  const oldLabel = model.shortcuts.label;
  settings.files.pasteKeys = 'Control+Alt+P';
  update();
  assert.notEqual(model.shortcuts.label, oldLabel);
  assert.equal(reads, 2);
  assert.equal(views, 2);
});

test('Direct close and hide share one write, but changed settings and missing files are saved', () => {
  const settings = store.loadSettings();
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, isMinimized: () => false, isFullScreen: () => false,
    getBounds: () => ({ x: 20, y: 30, width: 960, height: 650 }),
  });
  vm.runInNewContext(main.slice(main.indexOf('windowBounds.track(win,'), main.indexOf("win.webContents.on('console-message'")),
    { settings, win, store, windowBounds: require('../window-bounds') });
  const file = store.filePath('settings.json');
  win.emit('close');
  const first = fs.statSync(file).ino;
  win.emit('hide');
  assert.equal(fs.statSync(file).ino, first, 'no second atomic replacement');
  settings.ui.tab = 'files';
  win.emit('hide');
  assert.equal(store.read('settings.json').ui.tab, 'files');
  fs.unlinkSync(file);
  win.emit('close');
  assert.deepEqual(store.read('settings.json').ui.window, win.getBounds());
});

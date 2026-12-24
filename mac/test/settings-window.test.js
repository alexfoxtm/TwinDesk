// Settings is its own window (#238): Command-comma opens it from the app menu instead of the
// main window, and one window is reused, on the pane last asked for.
// A visible Settings window keeps the app in the Dock and ⌘-Tab, in Direct and Multi-device.
// Run: node --test mac/test/settings-window.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const vm = require('node:vm');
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

// A window that emits what Electron emits, and counts the focus it is given.
class Win extends EventEmitter {
  constructor(opts) {
    super();
    Object.assign(this, { opts, visible: false, minimized: false, destroyed: false, focused: 0 });
    this.webContents = Object.assign(new EventEmitter(), { send() {}, setWindowOpenHandler() {} });
  }
  loadFile() { return Promise.resolve(); } // the test says when it is ready to show
  isDestroyed() { return this.destroyed; }
  isVisible() { return this.visible && !this.minimized && !this.destroyed; } // Electron: false when minimized
  isMinimized() { return this.minimized && !this.destroyed; }
  minimize() { this.minimized = true; this.emit('minimize'); this.emit('hide'); }
  show() { this.visible = true; this.minimized = false; this.emit('show'); }
  hide() { this.visible = false; this.emit('hide'); }
  focus() { this.focused++; }
  close() { this.destroy(); }
  destroy() { this.destroyed = true; this.visible = false; this.emit('closed'); }
  setVibrancy() {}
}

// The real mac/settings-window.js over that window.
function settingsWindowModule(BrowserWindow) {
  const file = require.resolve('../settings-window.js');
  const original = Module._load;
  delete require.cache[file];
  Module._load = function (name) {
    return name === 'electron' ? { BrowserWindow } : original.apply(this, arguments);
  };
  try { return require(file); } finally { Module._load = original; delete require.cache[file]; }
}

test('the Settings window reports each show, hide and close once, and only a live one is visible', () => {
  const made = [];
  class Window extends Win { constructor(opts) { super(opts); made.push(this); } }
  const reported = [];
  const w = settingsWindowModule(Window).createSettingsWindow({ preload: 'p', onVisibility: (who) => reported.push(who) });
  assert.equal(w.isVisible(), false);
  w.focus(); // no window: nothing to do, and no throw

  w.open();
  assert.deepEqual(reported, [], 'open() itself reports nothing: the window is not shown yet');
  assert.equal(w.isVisible(), false);
  made[0].emit('ready-to-show');
  assert.deepEqual(reported, ['settings']);
  assert.equal(w.isVisible(), true);

  const focused = made[0].focused;
  w.focus();
  assert.equal(made[0].focused, focused + 1);

  made[0].hide();
  assert.deepEqual(reported, ['settings', undefined]);
  assert.equal(w.isVisible(), false);
  assert.equal(w.isOpen(), true, 'hidden is still open');

  w.open();
  assert.deepEqual(reported, ['settings', undefined, 'settings'], 'reopening reports once');

  made[0].close();
  assert.deepEqual(reported, ['settings', undefined, 'settings', undefined]);
  assert.equal(w.isVisible(), false);
  w.focus();
});

// The window lifecycle cut from the real main process: the main window, the Dock icon, showWindow,
// the Settings opener, activate and before-quit, run together over the windows above.
function lifecycle(variant) {
  const mesh = variant === 'Multi-device';
  const file = path.join(__dirname, '..', mesh ? 'mesh/main.js' : 'main.js');
  const source = fs.readFileSync(file, 'utf8');
  const section = (start, end) => {
    const from = source.indexOf(start);
    const to = end ? source.indexOf(end, from + start.length) : source.length;
    assert.ok(from >= 0 && to > from, `${variant}: ${start} … ${end}`);
    return source.slice(from, to);
  };
  const code = [
    'let win = null;', // Direct declares idleCtl in the quitting section
    section('let quitting =', 'let startHidden'),
    'let startHidden = false;',
    section('function createWindow()', 'function dockIcon()'),
    section('function dockIcon()', mesh ? 'function showWindow()' : '// After dockIcon on purpose'),
    section('function showWindow()', 'function showUpdateWindow()'),
    section('let settingsWin = null;', mesh ? 'function updateTray()' : 'function updateTrayTitle()'),
    section("app.on('activate'", mesh ? "app.on('web-contents-created'" : '// Command-comma opens Settings'),
    mesh ? section('const FORCE_QUIT_MS') : '',
    'this.run = { createWindow, showWindow, openSettingsWindow, get win() { return win; } };',
  ].join('\n');

  const windows = [];
  class Window extends Win { constructor(opts) { super(opts); windows.push(this); } }
  const dock = {
    visible: false,
    shows: 0,
    isVisible() { return this.visible; },
    show() { this.shows++; this.visible = true; return Promise.resolve(); },
    hide() { this.visible = false; },
  };
  const app = Object.assign(new EventEmitter(), { dock, activated: 0, focus() { this.activated++; }, exit() {} });
  const settingsModule = settingsWindowModule(Window);
  const context = vm.createContext({
    app, BrowserWindow: Window, path, console,
    __dirname: path.dirname(file),
    require: (name) => {
      assert.match(name, /settings-window\.js$/);
      return settingsModule;
    },
    settings: { ui: {} }, store: { saveSettings() {} }, i18n: { locale: 'en' }, t: (text) => text,
    nativeTheme: { shouldUseDarkColors: false }, controlChrome: () => ({}), pushState() {}, refreshPermissions() {},
    Look: { style: () => 'glass' }, Mods: { offQuery: () => '' }, modulesAtStart: [], screen: { getAllDisplays: () => [] },
    windowBounds: { restore: () => null, track() {}, MIN: { width: 760, height: 520 } },
    attachIdle: () => ({ hold() {} }), onWatchEdge() {},
    controlWatch: { unsee() {}, reset() {}, note: () => false, watching: () => false },
    setTimeout: () => ({ unref() {} }), clearTimeout() {},
    svc: null, phoneHub: null, proximityLock: null, web: null, fileShelf: null, discovery: null, links: null, server: null,
  });
  vm.runInContext(code, context);
  const { run } = context;
  return {
    app, dock, run, windows,
    openMain() {
      run.createWindow();
      run.win.show();
      return run.win;
    },
    openSettings() {
      const before = windows.length;
      run.openSettingsWindow();
      const made = windows[before];
      made.emit('ready-to-show');
      return made;
    },
  };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

for (const variant of ['Direct', 'Multi-device']) {
  test(`${variant}: the main window alone still shows and hides the Dock icon`, async () => {
    const m = lifecycle(variant);
    const main = m.openMain();
    await settled();
    assert.equal(m.dock.visible, true);
    assert.equal(main.focused, 1, 'focus comes back after the Dock icon appears');
    main.hide();
    assert.equal(m.dock.visible, false);
  });

  test(`${variant}: a visible Settings window keeps the Dock icon until it closes too`, async () => {
    const m = lifecycle(variant);
    const main = m.openMain();
    const settings = m.openSettings();
    await settled();
    main.hide();
    assert.equal(m.dock.visible, true, 'Settings is still on screen');
    settings.close();
    assert.equal(m.dock.visible, false);
  });

  test(`${variant}: Settings opened from the menu bar gets the Dock icon and the focus`, async () => {
    const m = lifecycle(variant);
    const main = m.openMain();
    await settled();
    main.hide();
    const mainFocus = main.focused;
    const activated = m.app.activated;
    const settings = m.openSettings();
    assert.equal(m.app.activated, activated + 1, 'the app comes to the front');
    const atShow = settings.focused;
    await settled();
    assert.equal(m.dock.visible, true);
    assert.equal(settings.focused, atShow + 1, 'the Settings window, once the Dock icon is up');
    assert.equal(main.focused, mainFocus, 'not the hidden main window');
    settings.close();
    assert.equal(m.dock.visible, false, 'the main window is still hidden');
  });

  test(`${variant}: activate focuses a lone Settings window and otherwise shows the main window`, async () => {
    const m = lifecycle(variant);
    const main = m.openMain();
    const settings = m.openSettings();
    await settled();
    main.hide();
    const focused = settings.focused;
    const activated = m.app.activated;
    m.app.emit('activate');
    assert.equal(settings.focused, focused + 1);
    assert.equal(m.app.activated, activated + 1);
    assert.equal(main.isVisible(), false, 'the hidden main window stays hidden');
    settings.close();
    m.app.emit('activate');
    assert.equal(main.isVisible(), true);
  });

  test(`${variant}: quitting opens nothing, brings no Dock icon back and takes no focus`, async () => {
    const m = lifecycle(variant);
    const main = m.openMain();
    main.hide();
    const settings = m.openSettings(); // its dock.show() is still pending
    const focused = settings.focused;
    m.app.emit('before-quit');
    await settled();
    assert.equal(settings.focused, focused, 'a show that resolves during the quit focuses nothing');

    m.dock.visible = false;
    const shows = m.dock.shows;
    settings.show();
    assert.equal(m.dock.shows, shows);
    settings.close();
    const count = m.windows.length;
    const activated = m.app.activated;
    m.run.openSettingsWindow();
    m.app.emit('activate');
    m.run.showWindow();
    main.destroy();
    m.run.createWindow();
    assert.equal(m.windows.length, count);
    assert.equal(m.app.activated, activated);
    assert.equal(m.dock.visible, false);
  });
}

test('a minimized window keeps the Dock icon, and is neither restored nor focused', async () => {
  for (const variant of ['Direct', 'Multi-device']) {
    for (const which of ['main', 'Settings']) {
      const m = lifecycle(variant);
      const main = m.openMain();
      const early = which === 'Settings' ? m.openSettings() : null;
      await settled();
      const small = early || main, focused = small.focused;
      small.minimize();
      if (early) main.hide(); else m.openSettings().close();
      await settled();
      assert.equal(m.dock.visible, true, `${variant}: ${which} is minimized`);
      assert.deepEqual([small.isMinimized(), small.focused], [true, focused], `${variant}: ${which} is left alone`);
    }
  }
});

test('a minimized main window is never focused or revived, and the Dock icon still goes when none is open', async () => {
  for (const variant of ['Direct', 'Multi-device']) {
    const m = lifecycle(variant);
    const main = m.openMain();
    main.minimize(); // before dock.show() resolves
    await settled();
    assert.equal(main.focused, 0, `${variant}: dock.show() leaves it alone`);
    const settings = m.openSettings();
    await settled();
    let focused = settings.focused;
    m.app.emit('activate');
    assert.deepEqual([settings.focused, main.isMinimized(), main.focused], [focused + 1, true, 0], `${variant}: activate`);
    settings.minimize(); [m.dock.visible, focused] = [false, settings.focused];
    settings.emit('show'); // its dock.show() resolves with nothing focusable
    await settled();
    assert.deepEqual([settings.focused, main.focused], [focused, 0], `${variant}: nothing to focus`);
    main.destroy(); settings.close();
    assert.equal(m.dock.visible, false, `${variant}: no window open or minimized`);
    m.app.emit('before-quit'); m.app.emit('activate');
    assert.equal(m.dock.visible, false);
  }
});

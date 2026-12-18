// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/app-menu.js: the Mac's menu bar in both windows (App, File, Edit, View, Device, Window, Help),
// no Reload or Developer Tools in a packaged build, and the main shortcuts.
// Run: node --test mac/test/app-menu.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { build } = require('../app-menu.js');

const sw = (label) => ({ label, checked: false, set() {} });
const model = (over = {}) => ({
  t: (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m)),
  connected: false, status: 'Not connected', home: null,
  shared: sw(), lock: null, keyboard: sw(), drive: sw('Drive'), driven: sw('Driven'), popup: sw(),
  screen: [sw('Share Screen')], clipboard: sw(), sound: sw(), drag: sw(), shortcuts: sw('Shortcuts'),
  found: [], byAddress() {}, lookAgain() {}, again: null, disconnect: null, update: null, rezume: [],
  open() {}, quit() {},
  ...over,
});

const all = (items) => items.flatMap((i) => [i, ...(Array.isArray(i.submenu) ? all(i.submenu) : [])]);
const find = (items, label) => items.find((i) => i.label === label);
const roles = (items) => all(items).map((i) => i.role).filter(Boolean);

test('the menu bar is App, File, Edit, View, Device, Window and Help, in that order', () => {
  assert.deepEqual(build(model()).map((i) => i.label), ['TwinDesk', 'File', 'Edit', 'View', 'Device', 'Window', 'Help']);
});

test('the app menu holds About, Settings…, the hide roles and Quit by role', () => {
  let about = 0, settings = 0;
  const menu = build(model(), { about: () => about++, settings: () => settings++ });
  const app = menu[0].submenu;
  const aboutItem = find(app, 'About TwinDesk');
  assert.equal(typeof aboutItem.click, 'function');
  aboutItem.click();
  assert.equal(about, 1);
  const settingsItem = find(app, 'Settings…');
  assert.equal(settingsItem.accelerator, 'Command+,');
  settingsItem.click();
  assert.equal(settings, 1);
  assert.equal(find(app, 'Hide TwinDesk').role, 'hide');
  assert.equal(find(app, 'Hide Others').role, 'hideOthers');
  assert.equal(find(app, 'Show All').role, 'unhide');
  assert.equal(find(app, 'Quit TwinDesk').role, 'quit');
});

test('a packaged build offers no Reload, Force Reload or Toggle Developer Tools', () => {
  for (const r of ['reload', 'forceReload', 'toggleDevTools']) assert.ok(!roles(build(model(), { isPackaged: true })).includes(r));
});

test('a development run keeps Reload, Force Reload and Toggle Developer Tools', () => {
  const r = roles(build(model(), { isPackaged: false }));
  for (const role of ['reload', 'forceReload', 'toggleDevTools']) assert.ok(r.includes(role), role);
});

test('Edit is the standard visible menu, not hidden items in the app menu', () => {
  const edit = find(build(model()), 'Edit').submenu;
  for (const role of ['undo', 'redo', 'cut', 'copy', 'paste', 'pasteAndMatchStyle', 'delete', 'selectAll']) {
    const item = edit.find((i) => i.role === role);
    assert.ok(item, role);
    assert.notEqual(item.visible, false, `${role} is visible`);
  }
  assert.equal(find(build(model())[0].submenu, 'Cut'), undefined, 'the app menu has no hidden edit roles');
});

test('View has the sidebar, zoom and full screen, and ⌘1…⌘9 go to the sidebar pages', () => {
  const sent = [];
  const view = find(build(model(), { send: (c) => sent.push(c) }), 'View').submenu;
  const sidebar = find(view, 'Show/Hide Sidebar');
  assert.equal(sidebar.accelerator, 'Control+Command+S');
  sidebar.click();
  assert.deepEqual(sent, [{ cmd: 'sidebar' }]);
  for (const role of ['resetZoom', 'zoomIn', 'zoomOut', 'togglefullscreen']) assert.ok(view.some((i) => i.role === role), role);
  const pages = find(view, 'Go to Page').submenu;
  assert.equal(pages.length, 9);
  pages.forEach((item, i) => {
    assert.equal(item.accelerator, `Command+${i + 1}`);
    item.click();
  });
  assert.deepEqual(sent.slice(1), [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ cmd: 'index', n })));
});

test('File sends files with ⌘O and closes the window', () => {
  let sent = 0;
  const file = find(build(model(), { sendFiles: () => sent++ }), 'File').submenu;
  const send = find(file, 'Send Files…');
  assert.equal(send.accelerator, 'Command+O');
  send.click();
  assert.equal(sent, 1);
  assert.equal(file.at(-1).role, 'close');
});

test('Device shows the status, disables what does not apply, and keeps the per-feature menus', () => {
  const off = find(build(model()), 'Device').submenu;
  assert.equal(off[0].label, 'Not connected');
  assert.equal(off[0].enabled, false);
  assert.equal(find(off, 'Connect Again').enabled, false);
  assert.equal(find(off, 'Bring Mouse and Keyboard Back').enabled, false);
  assert.equal(find(off, 'Cursor Sharing'), undefined);
  assert.ok(find(off, 'Connection'), 'Connection stays while nothing is connected');

  let again = 0, home = 0;
  const on = find(build(model({
    connected: true, status: 'Connected to PC', again: { click: () => again++ }, home: () => home++,
    lock: sw('Lock'), disconnect: { label: 'Disconnect PC', click() {} }, rezume: [{ label: 'Continue a note', click() {} }],
  })), 'Device').submenu;
  find(on, 'Connect Again').click();
  find(on, 'Bring Mouse and Keyboard Back').click();
  assert.equal(again, 1);
  assert.equal(home, 1);
  assert.ok(find(on, 'Cursor Sharing'));
  for (const label of ['Mouse & Keyboard', 'Screen', 'Clipboard & Sound', 'Files', 'Connection']) assert.ok(find(on, label), label);
  assert.ok(find(on, 'ReZume'));
});

test('Help opens the guide, the issue tracker and the log folder', () => {
  const calls = [];
  const help = find(build(model(), { help: () => calls.push('help'), reportIssue: () => calls.push('issue'), openLogs: () => calls.push('logs') }), 'Help').submenu;
  for (const item of help.filter((i) => i.click)) item.click();
  assert.deepEqual(calls, ['help', 'issue', 'logs']);
});

test('both Mac windows set this menu and attach the text-field context menu', () => {
  for (const file of ['../main.js', '../mesh/main.js']) {
    const source = fs.readFileSync(path.join(__dirname, file), 'utf8');
    assert.match(source, /appMenu\.build\(/, `${file} builds the app menu`);
    assert.match(source, /Menu\.setApplicationMenu\(/, `${file} sets the application menu`);
    assert.match(source, /contextMenu\.attach\(/, `${file} attaches the context menu`);
  }
});

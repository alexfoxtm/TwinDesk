// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const { ipcMain, handles, revealed, dragged, nativeTheme, withElectron } = require('./lib/file-shelf-electron.js');
const { FileShelf } = withElectron(() => require('../file-shelf.js'));
const event = shelf => ({ sender: shelf.win.webContents, senderFrame: shelf.win.webContents.mainFrame });
const read = shelf => handles.get('file-shelf:read')(event(shelf));
const tmp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'twindesk-shelf-test-'));

// The production class handles this end to end, while Electron effects are captured.
test('shelf presents bounded saved files and native drag or reveal only for its own items', () => {
  const dir = tmp();
  const drop = new EventEmitter();
  drop.recent = [];
  try {
    for (let i = 0; i < 12; i++) { const file = path.join(dir, `file-${i}.txt`); fs.writeFileSync(file, 'fixture'); drop.recent.push({ path: file, ok: true }); }
    const shelf = new FileShelf({ drop });
    assert.equal(drop.listenerCount('change'), 1, 'items follow Recent from construction, open or not');
    shelf.show();
    assert.equal(drop.listenerCount('change'), 1);
    const state = read(shelf);
    assert.equal(state.items.length, 8);
    assert.equal(state.items[0].kind, 'file');
    assert.equal(new Set(state.items.map(x => x.name)).size, 8, 'Recent entries are unique');
    assert.ok(state.items.every(item => !('path' in item)));
    const id = state.items[0].id;
    assert.equal(read(shelf).items[0].id, id, 'ordinary refresh retains focus identity');
    ipcMain.emit('file-shelf:drag', event(shelf), id);
    assert.equal(dragged.at(-1).file, drop.recent[0].path);
    ipcMain.emit('file-shelf:reveal', event(shelf), id);
    assert.equal(revealed.at(-1), drop.recent[0].path);
    shelf.refresh();
    assert.equal(read(shelf).items[0].id, id, 'same authorized local file retains focus across refresh');
    shelf.shutdown();
    assert.equal(drop.listenerCount('change'), 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('shelf refuses foreign frames, removed drops and replaced or symlinked local files', () => {
  const dir = tmp();
  const drop = new EventEmitter();
  const file = path.join(dir, 'file.txt'), link = path.join(dir, 'link.txt');
  fs.writeFileSync(file, 'original'); fs.symlinkSync(file, link);
  drop.recent = [{ path: file, ok: true }, { path: link, ok: true }];
  const shelf = new FileShelf({ drop });
  const oldDrags = dragged.length, oldReveals = revealed.length;
  try {
    shelf.show();
    const state = read(shelf);
    assert.equal(state.items.length, 1, 'symlink is omitted');
    const id = state.items[0].id;
    const ownEvent = event(shelf);
    ipcMain.emit('file-shelf:drag', { ...ownEvent, senderFrame: {} }, id);
    ipcMain.emit('file-shelf:reveal', { ...ownEvent, sender: { id: -1 } }, id);
    fs.renameSync(file, path.join(dir, 'old.txt')); fs.writeFileSync(file, 'replacement');
    ipcMain.emit('file-shelf:drag', ownEvent, id);
    const replacementId = read(shelf).items[0].id;
    drop.recent = [];
    ipcMain.emit('file-shelf:reveal', ownEvent, replacementId);
    assert.equal(dragged.length, oldDrags);
    assert.equal(revealed.length, oldReveals);
    assert.equal(read(shelf).items.length, 0, 'revoked item leaves the shelf');
    shelf.shutdown();
    assert.equal(handles.get('file-shelf:read')(ownEvent), null, 'retired contents cannot read shelf');
  } finally { shelf.shutdown(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the edge mark is shown while the shelf holds a file and gone when it is empty', () => {
  const dir = tmp();
  const drop = new EventEmitter();
  const file = path.join(dir, 'kept.txt');
  fs.writeFileSync(file, 'kept');
  drop.recent = [{ path: file, ok: true }];
  const shelf = new FileShelf({ drop });
  try {
    shelf.refresh();
    assert.ok(shelf.edge, 'a mark exists with a file');
    assert.equal(shelf.edge.isVisible(), true);
    assert.ok(shelf.edge.opts.y >= 25, 'the mark stays below the menu bar');
    assert.equal(shelf.edge.opts.x + shelf.edge.opts.width, 1000, 'the mark sits on the screen edge');
    drop.recent = [];
    shelf.refresh();
    assert.equal(shelf.edge.isVisible(), false, 'the mark leaves with the last file');
  } finally { shelf.shutdown(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the edge mark follows files with the shelf window closed', () => {
  const dir = tmp();
  const drop = new EventEmitter();
  drop.recent = [];
  const file = path.join(dir, 'arrived.txt');
  fs.writeFileSync(file, 'arrived');
  const shelf = new FileShelf({ drop });
  try {
    assert.equal(shelf.edge, null, 'nothing received, no mark');
    drop.recent = [{ path: file, ok: true }];
    drop.emit('change');
    assert.ok(shelf.edge, 'a file received before the window ever opened leaves a mark');
    assert.equal(shelf.edge.isVisible(), true);
    shelf.show();
    shelf.win.close();
    assert.equal(shelf.win, null);
    assert.equal(shelf.edge.isVisible(), true, 'closing the shelf window keeps the mark immediately, before any refresh');
    shelf.refresh(); // a peer disconnect or another unrelated event while closed
    assert.equal(shelf.edge.isVisible(), true, 'closing the shelf window keeps the mark while the file is available');
    drop.recent = [];
    drop.emit('change');
    assert.equal(shelf.edge.isVisible(), false, 'the mark leaves with the last file, without another event');
    shelf.refresh(); // the same unrelated event over an empty shelf
    assert.equal(shelf.edge && shelf.edge.isVisible(), false, 'an unrelated event does not turn the mark on over an empty shelf');
  } finally { shelf.shutdown(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a received drop stops matching when its file birth time changes', (t) => {
  const dir = tmp();
  const file = path.join(dir, 'drop.txt');
  fs.writeFileSync(file, 'a drop');
  const drop = new EventEmitter();
  drop.recent = [{ path: file, ok: true }];
  const shelf = new FileShelf({ drop });
  const counts = [dragged.length, revealed.length];
  const stat = fs.lstatSync;
  try {
    shelf.show();
    const { id } = read(shelf).items[0];
    t.mock.method(fs, 'lstatSync', (p, ...args) => {
      const result = stat(p, ...args);
      if (p === file) result.birthtimeMs += 1000;
      return result;
    });
    ipcMain.emit('file-shelf:drag', event(shelf), id);
    ipcMain.emit('file-shelf:reveal', event(shelf), id);
    assert.deepEqual([dragged.length, revealed.length], counts);
  } finally {
    t.mock.restoreAll();
    shelf.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the shelf window is a system-coloured utility panel that follows appearance changes', () => {
  const drop = new EventEmitter();
  drop.recent = [];
  const shelf = new FileShelf({ drop });
  try {
    shelf.show();
    const { opts, webContents } = shelf.win;
    assert.equal(opts.type, 'panel', 'the shelf is a utility panel');
    assert.ok(!('backgroundColor' in opts), 'the background comes from the system, not chosen once at creation');
    const css = fs.readFileSync(path.join(__dirname, '../file-shelf.css'), 'utf8');
    // The pair measured for WCAG AA on the canvas and on the hover fill, in both appearances.
    assert.match(css, /--accent:\s*light-dark\(#0055c4, #7ab5ff\)/, 'the accent is per scheme, not one fixed value');
    nativeTheme.shouldUseDarkColors = true;
    nativeTheme.emit('updated');
    assert.deepEqual(webContents.sent.at(-1), ['file-shelf:theme', { dark: true }], 'a switch while open reaches the window');
    nativeTheme.shouldUseDarkColors = false;
    nativeTheme.emit('updated');
    assert.deepEqual(webContents.sent.at(-1), ['file-shelf:theme', { dark: false }]);
    assert.equal(nativeTheme.listenerCount('updated'), 1, 'the open shelf listens once');
    shelf.win.close();
    assert.equal(nativeTheme.listenerCount('updated'), 0, 'closing the shelf stops listening');
  } finally {
    nativeTheme.shouldUseDarkColors = false;
    shelf.shutdown();
  }
});

test('the shelf page closes on Esc and takes the forwarded appearance', () => {
  const listened = {};
  const closed = [];
  const themes = [];
  const element = () => ({ textContent: '', hidden: false, replaceChildren() {}, querySelectorAll: () => [] });
  const document = { documentElement: { style: {} }, activeElement: null, title: '', getElementById: () => element(), createElement: () => element() };
  const window = {
    fileShelf: { read: () => new Promise(() => {}), onState() {}, onTheme: callback => themes.push(callback), reveal() {}, drag() {}, close: () => closed.push('close') },
    addEventListener: (name, callback) => { listened[name] = callback; },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../file-shelf-renderer.js'), 'utf8'), { window, document });
  themes[0]({ dark: true });
  assert.equal(document.documentElement.style.colorScheme, 'dark', 'the page takes the appearance the main process forwarded');
  listened.keydown({ key: 'Enter' });
  assert.deepEqual(closed, [], 'another key leaves the shelf open');
  listened.keydown({ key: 'Escape' });
  assert.deepEqual(closed, ['close'], 'Esc closes the shelf');
});

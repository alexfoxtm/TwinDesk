// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Electron as the File Shelf tests see it: windows and IPC that record what the shelf did.
'use strict';
const { EventEmitter } = require('node:events');
const Module = require('node:module');

const ipcMain = new EventEmitter();
const handles = new Map();
ipcMain.handle = (name, fn) => handles.set(name, fn);
const nativeTheme = new EventEmitter();
nativeTheme.shouldUseDarkColors = false;
const revealed = [], dragged = [];
let windowId = 0;
class Window extends EventEmitter {
  constructor(opts) {
    super(); this.opts = opts; this.destroyed = false;
    this.webContents = new EventEmitter();
    Object.assign(this.webContents, { id: ++windowId, mainFrame: {}, sent: [],
      send(channel, ...args) { this.sent.push([channel, ...args]); },
      setWindowOpenHandler() {}, startDrag(item) { dragged.push(item); } });
    this.visible = false;
  }
  loadFile(...args) { this.loaded = args; this.emit('ready-to-show'); return Promise.resolve(); }
  isDestroyed() { return this.destroyed; }
  isVisible() { return this.visible; }
  show() { this.shown = true; this.visible = true; }
  showInactive() { this.visible = true; }
  hide() { this.visible = false; }
  setIgnoreMouseEvents() {}
  setAlwaysOnTop() {}
  setVisibleOnAllWorkspaces() {}
  focus() {}
  close() { this.destroy(); }
  destroy() { this.destroyed = true; this.visible = false; this.emit('closed'); }
}

// Runs load() with require('electron') answered by the doubles above.
function withElectron(load) {
  const original = Module._load;
  Module._load = function(name) {
    if (name === 'electron') return { BrowserWindow: Window, ipcMain, nativeTheme,
      screen: { getCursorScreenPoint: () => ({ x: 1, y: 1 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 25, width: 1000, height: 775 } }) },
      nativeImage: { createFromPath: () => ({ resize() { return this; }, isEmpty: () => false }) },
      shell: { showItemInFolder: p => revealed.push(p) } };
    return original.apply(this, arguments);
  };
  try { return load(); } finally { Module._load = original; }
}

module.exports = { ipcMain, handles, revealed, dragged, nativeTheme, withElectron };

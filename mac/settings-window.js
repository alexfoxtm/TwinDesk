// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Settings window (#238): one window for the whole app, opened with Command-comma, with
// toolbar tabs. It is not a page in the main window. Both main variants (Direct and Multi-device)
// create it through this file with their own preload; its renderer is mac/settings.html.
'use strict';

const path = require('path');
const { BrowserWindow } = require('electron');

const WIDTH = 760;
const HEIGHT = 600;

// One window per app run: opening it again shows the same one, on the pane asked for.
// opts: { preload, getSettings?, getLanguage?(), t?, background?(), onVisibility?(who) }
// onVisibility is called with 'settings' when the window is shown and with nothing when it is
// hidden or closed: the app decides the Dock icon there.
function createSettingsWindow(opts) {
  let win = null;
  let pane = '';
  const saved = () => {
    const ui = opts.getSettings && opts.getSettings() && opts.getSettings().ui;
    return (ui && ui.settingsPane) || 'general';
  };
  const current = () => pane || saved();
  // mac/i18n.js reads ?language=. Without it the window is English whatever the app's language is.
  const language = () => (opts.getLanguage && opts.getLanguage()) || 'en';

  function open(next) {
    if (typeof next === 'string' && next) pane = next;
    if (win && !win.isDestroyed()) {
      win.show();
      win.focus();
      if (next) win.webContents.send('settings-pane', current());
      return win;
    }
    win = new BrowserWindow({
      width: WIDTH,
      height: HEIGHT,
      title: opts.t ? opts.t('Settings') : 'Settings',
      show: false,
      resizable: false, // a Settings window has one size
      maximizable: false,
      fullscreenable: false,
      titleBarStyle: 'hiddenInset', // the toolbar runs up under the traffic lights
      trafficLightPosition: { x: 18, y: 16 },
      backgroundColor: (opts.background && opts.background()) || '#f2f2f5',
      webPreferences: {
        preload: opts.preload,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.once('ready-to-show', () => {
      if (win && !win.isDestroyed()) {
        win.show();
        win.focus();
      }
      if (opts.onReady) opts.onReady(); // a fresh state for the new window
    });
    win.on('show', () => opts.onVisibility?.('settings'));
    win.on('hide', () => opts.onVisibility?.());
    win.on('closed', () => { win = null; opts.onVisibility?.(); });
    win.loadFile(path.join(__dirname, 'settings.html'), { query: { pane: current(), language: language() } })
      .catch(() => { if (win && !win.isDestroyed()) win.close(); });
    return win;
  }

  return {
    open,
    current,
    // Open while the window exists: a minimized or covered one keeps its state, so it is ready
    // when it comes back. Closing it destroys it (win.on('closed')).
    isOpen: () => !!(win && !win.isDestroyed()),
    isVisible: () => !!(win && !win.isDestroyed() && win.isVisible()),
    isMinimized: () => !!(win && !win.isDestroyed() && typeof win.isMinimized === 'function' && win.isMinimized()),
    focus: () => { if (win && !win.isDestroyed()) win.focus(); },
    send(channel, payload) {
      if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
    },
  };
}

module.exports = { createSettingsWindow };

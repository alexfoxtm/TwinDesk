// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's application menu bar, built the same in Direct and Multi-device (mac/main.js and
// mac/mesh/main.js): App, File, Edit, View, Device, Window and Help, in that order (macOS HIG,
// "The menu bar"). Not the menu bar icon's own menu: that is shared/traymenu.js.
//   build(m, o) -> an Electron menu template
//   m: the same model shared/traymenu.js takes (status, connected, shared, screen, found, open…)
//   o: { about(), settings(), sendFiles(), help(), reportIssue(), openLogs(), send(command),
//        isPackaged }  (send: a command for the window, mac/preload-control.js `onMenu`)
// No Reload, Force Reload or Toggle Developer Tools in a packaged build: ⌘R dropped the window's
// state (spec row 2.2). They stay in a development run.
'use strict';

const { kinds } = require('../shared/traymenu.js');

const HELP_URL = 'https://twin-desk.vercel.app';
const ISSUE_URL = 'https://github.com/alexfoxtm/TwinDesk/issues/new';
const sep = { type: 'separator' };

// ⌘1…⌘9: the first nine items the sidebar is showing, in its order (the window picks them).
const GO_PAGES = [1, 2, 3, 4, 5, 6, 7, 8, 9];

function build(m, o = {}) {
  const t = m.t || ((text) => text);
  const send = o.send || (() => {});
  const appName = o.name || 'TwinDesk';
  const packaged = o.isPackaged !== false;

  const app = {
    label: appName,
    submenu: [
      { label: t('About TwinDesk'), click: o.about },
      sep,
      { label: t('Settings…'), accelerator: 'Command+,', click: o.settings },
      sep,
      { role: 'services' },
      sep,
      { role: 'hide', label: t('Hide TwinDesk') },
      { role: 'hideOthers', label: t('Hide Others') },
      { role: 'unhide', label: t('Show All') },
      sep,
      { role: 'quit', label: t('Quit TwinDesk') },
    ],
  };

  const file = {
    label: t('File'),
    submenu: [
      { label: t('Send Files…'), accelerator: 'Command+O', click: o.sendFiles },
      sep,
      { role: 'close', label: t('Close Window') },
    ],
  };

  const edit = {
    label: t('Edit'),
    submenu: [
      { role: 'undo', label: t('Undo') },
      { role: 'redo', label: t('Redo') },
      sep,
      { role: 'cut', label: t('Cut') },
      { role: 'copy', label: t('Copy') },
      { role: 'paste', label: t('Paste') },
      { role: 'pasteAndMatchStyle', label: t('Paste and Match Style') },
      { role: 'delete', label: t('Delete') },
      { role: 'selectAll', label: t('Select All') },
    ],
  };

  const view = {
    label: t('View'),
    submenu: [
      { label: t('Show/Hide Sidebar'), accelerator: 'Control+Command+S', click: () => send({ cmd: 'sidebar' }) },
      sep,
      { role: 'resetZoom', label: t('Actual Size') },
      { role: 'zoomIn', label: t('Zoom In') },
      { role: 'zoomOut', label: t('Zoom Out') },
      sep,
      { role: 'togglefullscreen', label: t('Enter Full Screen') },
      sep,
      {
        label: t('Go to Page'),
        submenu: GO_PAGES.map((n) => ({
          label: t('Page {n}', { n }),
          accelerator: `Command+${n}`,
          click: () => send({ cmd: 'index', n }),
        })),
      },
      // A development run keeps the developer items; a packaged build shows none of them.
      ...(packaged ? [] : [sep, { role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }]),
    ],
  };

  const device = {
    label: t('Device'),
    submenu: [
      ...(m.status ? [{ label: m.status, enabled: false }, sep] : []),
      { label: t('Connect Again'), enabled: !!(m.again && m.again.click), click: () => m.again && m.again.click() },
      { label: t('Bring Mouse and Keyboard Back'), enabled: typeof m.home === 'function', click: () => m.home && m.home() },
      ...(m.connected && m.shared ? [{ type: 'checkbox', label: t('Cursor Sharing'), checked: !!m.shared.checked, click: (i) => m.shared.set(i.checked) }] : []),
      sep,
      ...kinds(m, t, true),
      ...(m.update ? [sep, m.update] : []),
      ...(m.rezume && m.rezume.length ? [sep, { label: 'ReZume', submenu: m.rezume }] : []),
    ],
  };

  const windowMenu = {
    label: t('Window'),
    submenu: [
      { role: 'minimize', label: t('Minimize') },
      { role: 'zoom', label: t('Zoom') },
      sep,
      { role: 'front', label: t('Bring All to Front') },
    ],
  };

  const help = {
    label: t('Help'),
    submenu: [
      { label: t('TwinDesk Help'), click: o.help },
      { label: t('Report an Issue'), click: o.reportIssue },
      sep,
      { label: t('Open Log Folder'), click: o.openLogs },
    ],
  };

  return [app, file, edit, view, device, windowMenu, help];
}

module.exports = { build, HELP_URL, ISSUE_URL };

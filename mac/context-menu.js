// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Right-click menus in the Mac's windows: the standard text-field menu on an editable field or a
// selection (Electron shows none by itself; spec row 2.6). Item menus for device, clipboard and
// transfer rows belong to their pages.
//   attach(webContents, { Menu })  every window, through app.on('web-contents-created')
//   items(params) -> a menu template (Electron's context-menu params)
'use strict';

const sep = { type: 'separator' };

function items(params = {}) {
  const flags = params.editFlags || {};
  const may = (name, fallback) => (typeof flags[name] === 'boolean' ? flags[name] : fallback);
  if (params.isEditable) {
    return [
      { role: 'undo', enabled: may('canUndo', false) },
      { role: 'redo', enabled: may('canRedo', false) },
      sep,
      { role: 'cut', enabled: may('canCut', false) },
      { role: 'copy', enabled: may('canCopy', false) },
      { role: 'paste', enabled: may('canPaste', false) },
      { role: 'pasteAndMatchStyle', enabled: may('canPaste', false) },
      { role: 'delete', enabled: may('canDelete', false) },
      sep,
      { role: 'selectAll', enabled: may('canSelectAll', false) },
    ];
  }
  // Read-only text can still be copied.
  if (typeof params.selectionText === 'string' && params.selectionText.trim()) {
    return [{ role: 'copy', enabled: may('canCopy', true) }];
  }
  return [];
}

function attach(webContents, { Menu } = {}) {
  if (!webContents || typeof webContents.on !== 'function') return;
  const menu = Menu || require('electron').Menu;
  webContents.on('context-menu', (_event, params) => {
    const template = items(params);
    if (template.length) menu.buildFromTemplate(template).popup();
  });
}

module.exports = { attach, items };

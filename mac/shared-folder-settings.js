// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { OS } = require('../shared/protocol.js');

const MAX_FOLDERS = 10;
const ID = /^[A-Za-z0-9._:-]{1,80}$/;
const validId = (id) => typeof id === 'string' && ID.test(id);

function shares(value) {
  const out = [];
  for (const entry of Array.isArray(value) ? value.slice(0, MAX_FOLDERS) : []) {
    if (!validId(entry?.id) || typeof entry.folder !== 'string' || entry.folder.length > 4096
      || !path.isAbsolute(entry.folder) || entry.folder.includes('\0')
      || out.some(s => s.id === entry.id || s.folder === entry.folder)) continue;
    const devices = Array.isArray(entry.devices) ? [...new Set(entry.devices.slice(0, 64).filter(validId))].sort() : [];
    out.push({ id: entry.id, folder: entry.folder, devices });
  }
  return out;
}

function createSharedFolders({ getSettings, pairing, choose, save, changed }) {
  const entries = () => shares(getSettings().hub.sharedFolders);
  const devices = () => pairing.list()
    .filter(p => p.os === OS.ANDROID && validId(p.id))
    .map(({ id, name }) => ({ id, name: String(name || id).slice(0, 100) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

  const update = (next) => {
    getSettings().hub.sharedFolders = next;
    save();
    changed();
    return { ok: true };
  };

  // Forget revokes an existing assignment. Do not discard grants belonging to another app mode
  // just because they are absent from this mode's paired list.
  let known = new Set(devices().map(d => d.id));
  pairing.on('change', () => {
    const next = new Set(devices().map(d => d.id));
    const removed = new Set([...known].filter(id => !next.has(id)));
    known = next;
    if (!removed.size) return;
    const list = entries();
    if (list.some(s => s.devices.some(id => removed.has(id)))) {
      update(list.map(s => ({ ...s, devices: s.devices.filter(id => !removed.has(id)) })));
    }
  });

  async function act(request, current = () => true) {
    const refuse = (why = 'invalid') => ({ ok: false, why });
    if (!request || typeof request !== 'object' || !current()) return refuse();
    if (request.do === 'add') {
      if (entries().length >= MAX_FOLDERS) return refuse('limit');
      const selected = await choose();
      if (!selected || !current()) return refuse('cancelled');
      if (typeof selected !== 'string' || !path.isAbsolute(selected) || selected.length > 4096) return refuse();
      const folder = await fs.realpath(selected).catch(() => null);
      const dir = folder && await fs.stat(folder).catch(() => null);
      if (!dir?.isDirectory()) return refuse();
      if (!current()) return refuse('cancelled');
      const list = entries();
      if (list.length >= MAX_FOLDERS) return refuse('limit');
      if (list.some(e => e.folder === folder)) return refuse('duplicate');
      return update([...list, { id: randomUUID(), folder, devices: [] }]);
    }

    const list = entries();
    const i = list.findIndex(e => e.id === request.id);
    if (i < 0) return refuse();
    if (request.do === 'remove') {
      list.splice(i, 1);
      return update(list);
    }
    if (request.do !== 'setDevices' || !Array.isArray(request.devices) || request.devices.length > 64) return refuse();
    const allowed = new Set(devices().map(d => d.id));
    if (request.devices.some(id => !validId(id) || !allowed.has(id))) return refuse();
    list[i].devices = [...new Set(request.devices)].sort();
    return update(list);
  }

  return {
    act,
    snapshot: () => ({ sharedFolderShares: entries(), sharedFolderDevices: devices() }),
  };
}

function installSharedFolders({ ipcMain, dialog, getWindow, controlFile, ...options }) {
  const controlURL = pathToFileURL(controlFile).href;
  const api = createSharedFolders({
    ...options,
    choose: async () => {
      const window = getWindow();
      if (!window || window.isDestroyed()) return '';
      const selection = await dialog.showOpenDialog(window, { properties: ['openDirectory', 'createDirectory'] });
      return selection.canceled ? '' : selection.filePaths[0];
    },
  });
  ipcMain.handle('manageSharedFolders', ({ sender, senderFrame }, request) => {
    const current = () => {
      const window = getWindow();
      return window && !window.isDestroyed() && window.webContents === sender
        && senderFrame && senderFrame === sender.mainFrame && senderFrame.url.split(/[?#]/, 1)[0] === controlURL;
    };
    return api.act(request, current).catch(() => ({ ok: false, why: 'invalid' }));
  });
  return api;
}

module.exports = { createSharedFolders, installSharedFolders };

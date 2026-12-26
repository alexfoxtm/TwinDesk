// TwinDesk — GPL-3.0, see LICENSE.
// Run with node mac/test/mac-backend2-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { T } = require('../../shared/protocol.js');

class Window extends EventEmitter {
  webContents = new EventEmitter();
  checks = 0;
  isDestroyed() { this.checks++; return !!this.destroyed; }
  isFocused() { return true; }
  getContentBounds() { return { x: 0, y: 0 }; }
  loadFile() {}
  close() {} // delay 'closed' until after the replacement opens
}

const ipcMain = new EventEmitter();
const electron = {
  app: Object.assign(new EventEmitter(), { getLocale: () => 'en' }),
  BrowserWindow: Window, ipcMain,
  screen: { getPrimaryDisplay: () => ({ workArea: { width: 1280, height: 800 } }) },
};
const load = Module._load;
let PcApps;
try {
  Module._load = function (name) {
    if (name === 'electron') return electron;
    if (name === './viewer-keys') return { attachKeys: () => ({ release() {} }) };
    if (name === './dockstub') return { DockStub: class { menu() {} stop() {} } };
    return load.apply(this, arguments);
  };
  ({ PcApps } = require('../pcapps.js'));
} finally {
  Module._load = load;
}

function fixture() {
  const sent = [];
  const server = Object.assign(new EventEmitter(), { current: { ws: {} }, sendToClient: m => sent.push(m) });
  const pc = new PcApps({ server, getSettings: () => ({ papps: { on: true } }) });
  pc._limit = () => {};
  return { pc, server, sent };
}

test('app titles use the first normalized match until the live catalog changes', () => {
  const { pc, server } = fixture();
  const id = 'x'.repeat(1024);
  const list = apps => server.emit('t:' + T.PAPPS_RESULT, { apps }, server.current);
  list([{ id: id + '1', name: 'First' }, { id: id + '2', name: 'Second' }]);
  assert.deepEqual(pc.view.apps.map(a => a.name), ['First', 'Second']);
  const info = { id, title: 'Document' };
  assert.equal(pc._title(info), 'Document · First');
  server.emit('t:' + T.PAPPS_RESULT, { apps: [] }, server.current, {});
  assert.equal(pc._title(info), 'Document · First');
  list([{ id, name: 'New' }]);
  assert.equal(pc._title(info), 'Document · New');
  server.emit('client');
  assert.equal(pc._title(info), 'Document');
});

test('pointer IPC checks only its own window and rejects closed, replaced or foreign senders', () => {
  const { pc, sent } = fixture();
  const other = fixture();
  const windows = [{ wid: 1, id: 'a' }, { wid: 2, id: 'a', popup: true, owner: 1 }];
  pc._sync(windows);
  other.pc._sync(windows);
  const main = pc.wins.get(1).win, popup = pc.wins.get(2).win;
  const move = { t: T.IN_MOVE, x: 0.2, y: 0.4 };
  const send = win => ipcMain.emit('pcview:out', { sender: win.webContents }, move);
  send(popup);
  assert.equal(main.checks, 0);
  send(main);
  pc._sync([]);
  pc._sync(windows);
  send(main);
  send(popup);
  main.emit('closed');
  const replacement = pc.wins.get(1).win;
  send(replacement);
  replacement.destroyed = true;
  send(replacement);
  assert.deepEqual(sent, [2, 1, 1].map(wid => ({ ...move, wid })));
  assert.deepEqual(other.sent, []);
});

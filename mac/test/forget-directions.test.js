// TwinDesk — GPL-3.0, see LICENSE.
// The Paired list's Forget, through the real Mac handler (mac/ipc.js): one device can be both a
// saved host (we dial it) and a paired client (it dials us), and Forget revokes both directions.
// With only one direction saved, only that one goes. Nothing else is touched.
// Run with: node mac/test/forget-directions.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-forget-directions-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));

// electron is the app's shell; this test only needs the IPC registry it is given.
const ipcMain = Object.assign(new EventEmitter(), { handle() {} });
const load = require('node:module')._load;
require('node:module')._load = function (id, ...args) {
  if (id === 'electron') {
    return {
      ipcMain,
      shell: { openExternal() {} },
      app: { getVersion: () => '0.0.0' },
      screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
      dialog: {},
      clipboard: { writeText() {} },
      Menu: { buildFromTemplate: () => ({ popup() {} }) },
      systemPreferences: {},
    };
  }
  return load.call(this, id, ...args);
};
const store = require('../store.js');
const { Pairing } = require('../pairing.js');
const { setupIpc } = require('../ipc.js');
require('node:module')._load = load;

store.init(path.join(root, 'profile'));
const HEX = (c) => c.repeat(64);

// The host side of the app, as much as Forget touches: Pairing writes paired.json, and records
// every device it closes.
function host() {
  const server = new EventEmitter();
  server.closed = [];
  server.failed = [];
  server.send = () => {};
  server.closeDevice = (id, code) => { server.closed.push([id, code]); server.emit('forget', id); };
  server.fail = (ctx, code) => server.failed.push([ctx, code]);
  const pairing = new Pairing(server, { macId: 'mac', macName: 'Mac', fp: 'f'.repeat(64) });
  pairing.paired = [];
  pairing._save();
  return { server, pairing };
}

function world({ paired = [], hosts = [] } = {}) {
  const { server, pairing } = host();
  pairing.paired = paired.map((id) => ({ id, name: id, os: 'mac', tokenHash: HEX(id[0]), pairedAt: 1, lastSeen: 1 }));
  pairing._save();
  const link = {
    hosts: hosts.map((id) => ({ id, name: id })),
    forgotten: [],
    forget(id) { this.forgotten.push(id); this.hosts = this.hosts.filter((h) => h.id !== id); },
  };
  const terminal = { forgotten: [], forget(id) { this.forgotten.push(id); } };
  const pairSync = { forgotten: [], forget(id, opts) { this.forgotten.push([id, opts]); } };
  const settings = { net: { hotspots: {} } };
  const actions = setupIpc({ state: { connect: {}, permissions: {} }, settings, server, pairing, link, terminal, pairSync, pushState() {} });
  return { actions, server, pairing, link, terminal, pairSync, settings };
}

// Both directions for one device: the Paired list's Forget removes each of them.
{
  const w = world({ paired: ['peer', 'keep'], hosts: ['peer', 'other'] });
  w.settings.net.hotspots = { peer: { ssid: 'Old phone', pass: 'sealed' }, keep: { ssid: 'Kept', pass: 'sealed' } };
  w.actions.forget('peer');
  assert.deepEqual(Object.keys(w.settings.net.hotspots), ['keep'], 'its hotspot secret goes, another device’s stays');
  assert.deepEqual(w.pairing.list().map((p) => p.id), ['keep'], 'the inbound pairing is gone');
  assert.deepEqual(w.link.hosts.map((h) => h.id), ['other'], 'the outbound host is gone');
  assert.ok(w.server.closed.some(([id]) => id === 'peer'), 'its live session was closed');
  assert.deepEqual(w.terminal.forgotten, ['peer']);
  assert.deepEqual(w.pairSync.forgotten, [['peer', undefined]], 'the two-way switches kept for it go too');
  assert.deepEqual(w.pairing.list().map((p) => p.id), ['keep'], 'another device stays paired');
  assert.deepEqual(w.link.hosts.map((h) => h.id), ['other'], 'another host stays saved');
}

// Forgetting a saved host alone also drops the pair kept for it, and its phone hotspot secret.
{
  const w = world({ hosts: ['peer'] });
  w.settings.net.hotspots = { peer: { ssid: 'Old phone', pass: 'sealed' }, other: { ssid: 'Other', pass: 'sealed' } };
  w.actions.forgetHost('peer');
  assert.deepEqual(w.pairSync.forgotten, [['peer', { drop: true }]]);
  assert.deepEqual(w.link.hosts, []);
  assert.deepEqual(Object.keys(w.settings.net.hotspots), ['other'], 'only that device’s hotspot goes');
}

// A host Forget that leaves the same device paired keeps its pair (but still drops the hotspot).
{
  const w = world({ paired: ['peer'], hosts: ['peer'] });
  w.actions.forgetHost('peer');
  assert.deepEqual(w.pairSync.forgotten, [['peer', { drop: false }]]);
  assert.deepEqual(w.link.hosts, []);
  assert.deepEqual(w.pairing.list().map((p) => p.id), ['peer']);
}

// Only the outbound direction: it goes, and the pairing store is not asked to close anything.
{
  const w = world({ hosts: ['peer'] });
  w.actions.forget('peer');
  assert.deepEqual(w.link.hosts, []);
  assert.deepEqual(w.pairing.list(), []);
  assert.deepEqual(w.server.closed, [], 'no inbound pairing to close');
}

// Only the inbound direction: it goes, and no host is touched.
{
  const w = world({ paired: ['peer'] });
  w.actions.forget('peer');
  assert.deepEqual(w.pairing.list(), []);
  assert.deepEqual(w.link.hosts, []);
  assert.deepEqual(w.link.forgotten, [], 'no saved host to forget');
}

console.log('forget-directions: ok');

// TwinDesk — GPL-3.0, see LICENSE.
// The Paired list's Forget in Multi-device, through the real handler (mac/mesh/ipc.js) and a real
// Hub, Pairing and LinkManager: one device can be both a saved host (we dial it) and a paired
// client (it dials us), and Forget revokes both directions. With only one saved, only that one goes.
// Run with: node mac/mesh/test/forget-directions.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mesh-forget-directions-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));

// electron is the app's shell; this test only needs the IPC registry it is given.
const ipcMain = Object.assign(new EventEmitter(), { handle() {} });
const load = require('node:module')._load;
require('node:module')._load = function (id, ...args) {
  if (id === 'electron') {
    return {
      ipcMain,
      shell: { openExternal() {} },
      app: { getPath: () => root, getVersion: () => '0.0.0' },
      screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
      dialog: {},
      clipboard: { writeText() {} },
      Menu: { buildFromTemplate: () => ({ popup() {} }) },
      systemPreferences: {},
      nativeImage: {},
      globalShortcut: {},
    };
  }
  return load.call(this, id, ...args);
};
const store = require('../store.js');
const { Pairing } = require('../pairing.js');
const { LinkManager } = require('../links.js');
const { Hub } = require('../hub.js');
const { setupIpc } = require('../ipc.js');
const { Mesh } = require('../../../shared/mesh.js');
const { pairSyncMesh } = require('../../../shared/pairsync-mesh.js');
require('node:module')._load = load;

store.init(path.join(root, 'profile'));
const HEX = (c) => c.repeat(64);
const entry = (id) => ({ macId: id, macName: id, os: 'mac', address: '10.0.0.2', port: 47800, fp: 'f'.repeat(64), token: HEX(id[0]), lastSeen: 1 });

function world({ paired = [], hosts = [] } = {}) {
  const server = new EventEmitter();
  server.clients = new Map();
  server.port = 47800;
  server.closed = [];
  server.send = () => {};
  server.setPrimary = () => {};
  server.closeDevice = (id, code) => { server.closed.push([id, code]); server.emit('forget', id); };
  server.fail = () => {};
  const pairing = new Pairing(server, { macId: 'mac', macName: 'Mac', fp: 'f'.repeat(64) });
  pairing.paired = paired.map((id) => ({ id, name: id, os: 'mac', tokenHash: HEX(id[0]), pairedAt: 1, lastSeen: 1 }));
  pairing._save();
  const disk = { 'hosts.json': hosts.map(entry) };
  const storage = { read: (n, d) => (n in disk ? JSON.parse(JSON.stringify(disk[n])) : d), write: (n, v) => { disk[n] = JSON.parse(JSON.stringify(v)); } };
  const links = new LinkManager({ device: { id: 'mac', name: 'Mac' }, storage, hostPairing: pairing });
  // No server attached to the hub: this test only needs its Forget, which reads the pairing it
  // was given and the links it holds.
  const hub = new Hub({ device: { id: 'mac', name: 'Mac' }, links, mesh: new Mesh({ selfId: 'mac' }) });
  hub.pairing = pairing;
  const terminal = { forgotten: [], forget(id) { this.forgotten.push(id); } };
  const kvm = { forgotten: [], forgetDevice(id) { this.forgotten.push(id); } };
  // The real pair store, on the hub's bus: Forget's 'forgotten' is what clears it.
  const settings = { mesh: {}, pairSync: { peer: { clipboard: { out: true, in: false } } }, pairAsk: { peer: { terminal: 1 } }, clipboard: { send: true, receive: true } };
  const pairSync = pairSyncMesh({
    bus: hub.bus, hub, features: {}, values: {}, settings: () => settings, save() {},
    setFeature() {}, setValue() {}, peerRole: () => 'guest', peerOs: () => 'mac', onPair() {},
  });
  const actions = setupIpc({
    state: { connect: {}, permissions: {} }, settings, pushState() {}, t: (s) => s,
    server, pairing, link: links, hub, terminal, kvm, pairSync: () => pairSync,
  });
  return { actions, server, pairing, links, terminal, settings };
}

// Both directions for one device: the Paired list's Forget removes each of them.
{
  const w = world({ paired: ['peer', 'keep'], hosts: ['peer', 'other'] });
  w.actions.forget('peer');
  assert.deepEqual(w.pairing.list().map((p) => p.id), ['keep'], 'the inbound pairing is gone');
  assert.deepEqual(w.links.list().map((l) => l.pairing.macId), ['other'], 'the outbound host is gone');
  assert.ok(w.server.closed.some(([id]) => id === 'peer'), 'its live session was closed');
  assert.deepEqual(w.terminal.forgotten, ['peer']);
  assert.strictEqual(w.settings.pairSync.peer, undefined, 'the two-way switches kept for it go too');
  assert.strictEqual(w.settings.pairAsk.peer, undefined, 'and its pending ask');
}

// Only the outbound direction: it goes, and the pairing store is not asked to close anything.
{
  const w = world({ hosts: ['peer'] });
  w.actions.forget('peer');
  assert.deepEqual(w.links.list(), []);
  assert.deepEqual(w.pairing.list(), []);
  assert.deepEqual(w.server.closed, [], 'no inbound pairing to close');
}

// Only the inbound direction: it goes, and no host is touched.
{
  const w = world({ paired: ['peer'] });
  w.actions.forget('peer');
  assert.deepEqual(w.pairing.list(), []);
  assert.deepEqual(w.links.list(), []);
}

console.log('mesh-forget-directions: ok');

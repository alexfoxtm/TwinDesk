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
const { Outbox } = require('../../../shared/outbox.js');
const { Mesh } = require('../../../shared/mesh.js');
const { pairSyncMesh } = require('../../../shared/pairsync-mesh.js');
const { FEATURES } = require('../../../mac/pairsync.js');
require('node:module')._load = load;

store.init(path.join(root, 'profile'));
const HEX = (c) => c.repeat(64);
const entry = (id) => ({ macId: id, macName: id, os: 'mac', address: '10.0.0.2', port: 47800, fp: 'f'.repeat(64), token: HEX(id[0]), lastSeen: 1 });

function world({ paired = [], hosts = [], fileSend = null } = {}) {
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
  const settings = {
    mesh: {}, pairSync: { peer: { clipboard: { out: true, in: false }, terminal: { out: true, in: false } } }, pairAsk: { peer: { terminal: 1 } },
    clipboard: { send: true, receive: true }, terminal: { allowPc: true, connectPc: true },
  };
  const pairSync = pairSyncMesh({
    bus: hub.bus, hub, features: { terminal: FEATURES.terminal }, values: {}, settings: () => settings, save() {},
    setFeature: (f, dir, on) => { settings[f][dir === 'out' ? 'allowPc' : 'connectPc'] = on; }, setValue() {},
    peerRole: () => 'guest', peerOs: () => 'mac', onPair() {},
  });
  const actions = setupIpc({
    state: { connect: {}, permissions: {} }, settings, pushState() {}, t: (s) => s,
    server, pairing, link: links, hub, terminal, kvm, pairSync: () => pairSync, fileSend,
  });
  return { actions, server, pairing, links, terminal, kvm, settings, hub, pairSync };
}

// Both directions for one device: the Paired list's Forget removes each of them.
{
  const w = world({ paired: ['peer', 'keep'], hosts: ['peer', 'other'] });
  w.actions.forget('peer');
  assert.deepEqual(w.pairing.list().map((p) => p.id), ['keep'], 'the inbound pairing is gone');
  assert.deepEqual(w.links.list().map((l) => l.pairing.macId), ['other'], 'the outbound host is gone');
  assert.ok(w.server.closed.some(([id]) => id === 'peer'), 'its live session was closed');
  assert.deepEqual(w.terminal.forgotten, ['peer']);
  assert.deepEqual(w.kvm.forgotten, ['peer'], 'it leaves the shared layout');
  assert.strictEqual(w.settings.pairSync.peer, undefined, 'the two-way switches kept for it go too');
  assert.strictEqual(w.settings.pairAsk.peer, undefined, 'and its pending ask');
}

// Forgetting a host alone keeps the pair while the same device is still paired the other way.
{
  const w = world({ paired: ['peer'], hosts: ['peer'] });
  w.actions.forgetHost('peer');
  assert.deepEqual(w.links.list(), []);
  assert.deepEqual(w.pairing.list().map((p) => p.id), ['peer'], 'the inbound pairing stays');
  assert.ok(w.settings.pairSync.peer, 'and so does its pair');
  const sync = (id, m) => { for (const fn of w.hub._busHandlers.get('pair.sync') || []) fn(m, id); };
  sync('peer', { feature: 'terminal', dir: 'out', on: true }); // its live session
  assert.deepEqual(w.settings.pairSync.peer.terminal, { out: true, in: true }, 'goes on syncing');
}

// With no other direction left, the host's Forget drops the pair.
{
  const w = world({ hosts: ['peer'] });
  w.actions.forgetHost('peer');
  assert.strictEqual(w.settings.pairSync.peer, undefined);
}

// hub.forgetGuest keeps the pair while this Mac still dials it as a guest, and drops it otherwise.
{
  const w = world({ paired: ['peer'], hosts: ['peer'] });
  w.hub.forgetGuest('peer');
  assert.deepEqual(w.pairing.list(), []);
  assert.ok(w.settings.pairSync.peer, 'the guest link is still there');
  const sync = (id, m) => { for (const fn of w.hub._busHandlers.get('pair.sync') || []) fn(m, id); };
  sync('peer', { feature: 'terminal', dir: 'out', on: true });
  assert.deepEqual(w.settings.pairSync.peer.terminal, { out: true, in: true }, 'the link’s live session goes on syncing');
}
{
  const w = world({ paired: ['peer'] });
  w.hub.forgetGuest('peer');
  assert.strictEqual(w.settings.pairSync.peer, undefined, 'no direction left');
}

// A forgotten device that is still shown and pairs again starts with the guarded switches off.
{
  const w = world({ paired: ['peer'] });
  w.hub.selectedId = 'peer';
  w.hub.emit('selected', 'peer');
  w.settings.pairSync.peer = { terminal: { out: true, in: true }, values: {} }; // what the old pairing left
  w.hub._peerEvent('forgotten', 'peer');
  w.hub._peerEvent('welcome', 'peer'); // the new pairing
  assert.deepEqual(w.settings.pairSync.peer.terminal, { out: false, in: false }, 'not the old pairing’s switches');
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

// The lifetime travels with the event: a one-direction Forget of the host pairing names it, so the
// waiting files of the direction that stays are not taken too.
{
  const w = world({ paired: ['peer'], hosts: ['peer'] });
  const rec = w.pairing.paired.find((x) => x.id === 'peer');
  rec.lifetime = 'pair-host';
  w.pairing._save();
  const heard = [];
  w.hub.bus.onPeer('forgotten', (id, info) => heard.push([id, info]));
  w.hub.forgetGuest('peer');
  assert.deepStrictEqual(heard, [['peer', { dropPair: false, pair: 'pair-host' }]], 'the forgotten direction’s lifetime is named');
}

// Forgetting only the guest direction drops that direction's waiting files and keeps the
// host direction's, even though the hosts view has no lifetime on it.
{
  const box = new Outbox({ send: () => false, peer: () => null });
  const seen = [];
  const fileSend = { forgetDevice(id, pair) { seen.push([id, pair]); box.forgetDevice(id, pair); } };
  const w = world({ paired: ['peer'], hosts: ['peer'], fileSend });
  const life = w.links.get('peer').pairing.lifetime;
  assert.equal(typeof life, 'string');
  assert.ok(life, 'the saved host has a guest lifetime');
  assert.equal(w.links.hosts.find((h) => h.id === 'peer').lifetime, undefined, 'the UI host list does not carry it');
  box.entries = [
    { id: 'guest-file', peer: 'peer', pair: life, state: 'waiting', paths: ['/tmp/guest-file'] },
    { id: 'host-file', peer: 'peer', pair: 'host-life', state: 'waiting', paths: ['/tmp/host-file'] },
  ];
  w.actions.forgetHost('peer');
  assert.deepStrictEqual(seen, [['peer', life]], 'Forget names the guest lifetime, not an empty one');
  assert.deepStrictEqual(box.entries.map((e) => e.id), ['host-file'], 'the other direction’s waiting file stays');
}

// A link removed (the host forgot us: BAD_TOKEN, or forgotten here) names its lifetime too.
{
  const w = world({ hosts: ['peer'] });
  const seen = [];
  w.links.on('remove', (id, pair) => seen.push([id, pair]));
  const life = w.links.get('peer').pairing.lifetime;
  w.links.forget('peer');
  assert.deepStrictEqual(seen, [['peer', life]], 'the removed link’s lifetime');
}

console.log('mesh-forget-directions: ok');

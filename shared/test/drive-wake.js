// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A shared folder offered to a computer with Drive off and no folder of its own (shared/drive-wake.js,
// shared/drive-host.js heard): the offer loads the engine, shows on the page to Add, and the engine
// doesn't start until it's added. Found live between a Mac and Linux in Multi-device (2026-11-30).
// Run with: node shared/test/drive-wake.js
'use strict';
const assert = require('assert');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const host = require('../drive-host.js');
const { driveWake } = require('../drive-wake.js');

const bus = new EventEmitter();
const mesh = {
  on: (t, fn) => bus.on(t, fn),
  onPeer: () => {},
  send: () => {},
  session: () => null,
  peerName: (id) => (id === 'mac' ? 'Inukas-MBA' : id),
  isComputer: (id) => id !== 'phone',
  connectedIds: () => ['mac'],
  setRequest: () => {},
};
const settings = { drive: { on: false, folders: [] } };
let drive = null, loads = 0, changes = 0;
const load = () => drive || (loads++, drive = host.createMesh({
  settings, save() {}, me: 'linux', meName: 'ubuntu', userData: fs.mkdtempSync(path.join(os.tmpdir(), 'dw-')),
  trash: async () => {}, mesh, onChange: () => { changes++; },
}));
driveWake((t, fn) => bus.on(t, fn), () => drive, load);

// An empty list (the other computer shares nothing with us) loads nothing.
bus.emit('drive.folders', { list: [] }, 'mac');
assert.strictEqual(loads, 0);
// A phone never offers a computer's folder.
bus.emit('drive.folders', { list: [{ f: 'abcdef0123456789', name: 'x' }] }, 'phone');
assert.strictEqual(loads, 1, 'loaded on a non-empty list');
assert.deepStrictEqual(drive.view().offers, [], 'a phone’s list is ignored');

// The Mac's offer: loaded once, shown to Add, nothing started.
bus.emit('drive.folders', { list: [{ f: '3f64a1ab6114f3bf', name: 'share-test' }] }, 'mac');
assert.strictEqual(loads, 1);
assert.deepStrictEqual(drive.view().offers, [{ f: '3f64a1ab6114f3bf', name: 'share-test', from: ['Inukas-MBA'] }]);
assert.ok(changes > 0, 'the page is told');
assert.deepStrictEqual(settings.drive.folders, []);

// Taken back: the offer goes.
bus.emit('drive.folders', { list: [] }, 'mac');
assert.deepStrictEqual(drive.view().offers, []);

// One to one: no fromId, the session's device.
const d2 = host.createMesh({ settings: { drive: { on: false, folders: [] } }, save() {}, me: 'l', meName: 'l', userData: os.tmpdir(), trash: async () => {}, mesh: { ...mesh, on: () => {} }, onChange() {} });
d2.heard({ list: [{ f: '0123456789abcdef', name: 'Docs' }] });
assert.deepStrictEqual(d2.view().offers.map((o) => o.name), ['Docs']);

// Accept while Drive stays off: the stopped engine shows the offer, and Add starts that folder only.
// Callers wake only for an authenticated computer. A phone, or an empty list, does not load the engine.
(async () => {
  const settings3 = { drive: { on: false, folders: [] } };
  const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-'));
  const drive3 = host.createMesh({ settings: settings3, save() {}, me: 'linux', meName: 'ubuntu', userData: dir3, trash: async () => {}, mesh: { ...mesh, on: () => {} }, onChange() {} });
  drive3.heard({ list: [{ f: '3f64a1ab6114f3bf', name: 'share-test' }] }, 'mac');
  assert.deepStrictEqual(settings3.drive.folders, []);
  const accepted = await drive3.addFolder({ id: '3f64a1ab6114f3bf', path: path.join(dir3, 'share-test') });
  assert.strictEqual(accepted, '3f64a1ab6114f3bf');
  assert.strictEqual(settings3.drive.on, false, 'Accept leaves Drive off');
  assert.deepStrictEqual(drive3.view().offers, []);
  await drive3.stop();

  const bus4 = new EventEmitter();
  let loads4 = 0;
  const computer = (id) => id === 'mac';
  driveWake((t, fn) => bus4.on(t, (m, from) => { if (!computer(from)) return; fn(m, from); }), () => null, () => { loads4++; return { heard() {} }; });
  bus4.emit('drive.folders', { list: [{ f: 'abcdef0123456789', name: 'x' }] }, 'phone');
  bus4.emit('drive.folders', { list: [] }, 'mac');
  assert.strictEqual(loads4, 0, 'a phone or an empty list does not wake Drive');
  bus4.emit('drive.folders', { list: [{ f: 'abcdef0123456789', name: 'x' }] }, 'mac');
  assert.strictEqual(loads4, 1, 'an authenticated computer wakes Drive');

  // Waking Drive must track peer changes even before a folder starts the engine.
  const direct = new EventEmitter();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-direct-'));
  const folder = 'aaaabbbbccccdddd';
  let peer = 'A';
  let request;
  const connect = (id) => { peer = id; direct.emit('welcome'); };
  const disconnect = () => { peer = null; direct.emit('closed'); };
  const offer = (f) => direct.emit('drive.folders', { list: [{ f, name: 'Docs' }] });
  const solo = host.create({
    settings: { drive: { on: false, folders: [] } }, save() {},
    me: 'B', meName: 'B', userData: dir, trash: async () => {},
    adapter: {
      on: (t, fn) => direct.on(t, fn),
      onUp: (fn) => direct.on('welcome', fn),
      onDown: (fn) => direct.on('closed', fn),
      onMoved: (fn) => direct.on('transport', fn),
      send() {},
      session: () => peer ? { host: true, token: 'token-' + peer, transport: 'ip' } : null,
      peerId: () => peer,
      peerName: () => peer,
      setRequest: (fn) => { request = fn; },
    },
  });
  try {
    offer('1111222233334444');
    assert.strictEqual(solo.view().offers.length, 1);
    disconnect();
    connect('C');
    const oldOffers = solo.view().offers;
    offer(folder);
    await solo.addFolder({ id: folder, path: path.join(dir, 'docs'), devices: ['C'] });
    direct.emit('drive.hello', { t: 'drive.hello', v: 1, f: folder });
    assert.strictEqual(solo.view().folders[0].peer, 'C');
    disconnect();
    connect('D');
    const { HEADER, PATH } = require('../drive-link.js');
    const status = await new Promise((resolve) => {
      let code;
      assert.strictEqual(request({
        url: `${PATH}f?p=missing.txt&f=${folder}`, method: 'GET', headers: { [HEADER]: 'token-D' },
      }, { writeHead: (value) => { code = value; }, end: () => resolve(code) }), true);
    });
    assert.deepStrictEqual({ oldOffers, peer: solo.view().folders[0].peer, status },
      { oldOffers: [], peer: '', status: 403 }, 'a replacement peer inherits neither an offer nor its folder link');
  } finally {
    await solo.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('drive-wake: ok');
})().catch((e) => { console.error(e); process.exit(1); });

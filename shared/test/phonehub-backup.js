// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// PhoneHub keeps what the phone says about Photo backup: media.backup in its state, and hub.policy
// backup while this phone's backup wants its library watched. Off, it is not asked to watch.
// node shared/test/phonehub-backup.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../protocol.js');
const { PhoneHub } = require('../phonehub.js');
const { PhotoBackup } = require('../photo-backup.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-phonehub-backup-'));
const file = path.join(tmp, 'photo-backup.json');
fs.writeFileSync(file, JSON.stringify({ phones: { 'phone-1': { on: true, albums: { 10: 'Camera' } } } }));

const sent = [];
const ws = { readyState: 1 };
// Bluetooth, so the capability check keeps the pass from starting (this fixture is about state and policy).
const phone = { deviceId: 'phone-1', os: P.OS.ANDROID, name: 'Pixel', authed: true, ws, transport: 'ble' };
const server = Object.assign(new EventEmitter(), { current: phone, sendToClient: (m) => sent.push(m) });
const settings = { hub: { media: true, calls: false, messages: false, files: false } };
const hub = new PhoneHub({ server, getSettings: () => settings, save() {}, backup: { file, pictures: tmp } });
const policy = () => sent.filter((m) => m.t === P.T.HUB_POLICY).at(-1);
const deliverState = (media) => server.emit(`t:${P.T.HUB_STATE}`, { t: P.T.HUB_STATE, media }, phone, ws);
const until = async (fn, ms = 3000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 2));
  }
};
const settle = (b) => new Promise((resolve) => {
  const check = () => (b.running ? setTimeout(check, 5) : resolve());
  setTimeout(check, 5);
});

(async () => {
  hub.started();
  assert.strictEqual(policy().backup, true, 'backup on for this phone: the phone is told to watch its library');

  deliverState({ perm: 'ok', remove: true, backup: true });
  assert.strictEqual(hub.view.perm.media.backup, true, 'the phone can back up is kept in the hub state');

  deliverState({ perm: 'ok', remove: true });
  assert.strictEqual(hub.view.perm.media.backup, false, 'a phone that cannot back up says so');

  await hub.act({ do: 'backup', a: 'set', on: false });
  assert.strictEqual(policy().backup, false, 'backup off: the library is not watched');

  // A real PhotoBackup with one batch pending: each narrowing path withdraws it.
  const pendingBackup = async () => {
    fs.rmSync(file, { force: true });
    const receiver = {
      expected: new Map(), withdrawn: [], routes: [],
      expectBackup(batch, dir, route) { this.routes.push(route); this.expected.set(batch, dir); return true; },
      withdrawBackup(batch) { this.withdrawn.push(batch); this.expected.delete(batch); },
      busy: () => false,
    };
    const batches = [];
    const send = server.sendToClient;
    server.sendToClient = (m) => {
      if (m.t === P.T.MEDIA_BACKUP) { batches.push(m.batch); return; }
      if (m.t === P.T.MEDIA_INDEX) {
        setImmediate(() => backup.onAnswer({ t: P.T.MEDIA_INDEX, album: m.album, before: m.before, items: [{ key: 'i1', id: 'i1', name: 'IMG_1.jpg', size: 3, video: false }], more: false, next: '' }));
        return;
      }
      return send(m);
    };
    const backup = new PhotoBackup(hub, { file, pictures: tmp, receiver: () => receiver });
    hub.backup = backup;
    hub.state = { media: { backup: true, perm: 'ok' } };
    settings.hub.media = true;
    await backup.act({ a: 'set', albums: { 10: 'Camera' }, on: true });
    await until(() => batches.length);
    return { receiver, batch: batches[0], backup };
  };

  server.current = { ...phone, transport: 'wifi' };
  // The phone switches Photos off (hub.set).
  let pending = await pendingBackup();
  server.emit(`t:${P.T.HUB_SET}`, { t: P.T.HUB_SET, what: 'media', on: false }, server.current, ws);
  assert.deepStrictEqual(pending.receiver.withdrawn, [pending.batch], 'hub.set media off withdraws the pending batch');
  await settle(pending.backup);

  // The Mac's own Photos switch.
  pending = await pendingBackup();
  hub.act({ do: 'set', what: 'media', on: false });
  assert.deepStrictEqual(pending.receiver.withdrawn, [pending.batch], 'the Mac’s media off withdraws the pending batch');
  await settle(pending.backup);

  // A hub.state that no longer advertises media.backup.
  pending = await pendingBackup();
  deliverState({ perm: 'ok', remove: true });
  assert.deepStrictEqual(pending.receiver.withdrawn, [pending.batch], 'a state without media.backup withdraws the pending batch');
  await settle(pending.backup);

  console.log('phonehub-backup: ok');
  fs.rmSync(tmp, { recursive: true, force: true });
})().catch((e) => {
  console.error(e);
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(1);
});

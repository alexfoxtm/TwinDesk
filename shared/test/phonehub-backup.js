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

(async () => {
  hub.started();
  assert.strictEqual(policy().backup, true, 'backup on for this phone: the phone is told to watch its library');

  deliverState({ perm: 'ok', remove: true, backup: true });
  assert.strictEqual(hub.view.perm.media.backup, true, 'the phone can back up is kept in the hub state');

  deliverState({ perm: 'ok', remove: true });
  assert.strictEqual(hub.view.perm.media.backup, false, 'a phone that cannot back up says so');

  await hub.act({ do: 'backup', a: 'set', on: false });
  assert.strictEqual(policy().backup, false, 'backup off: the library is not watched');

  console.log('phonehub-backup: ok');
  fs.rmSync(tmp, { recursive: true, force: true });
})().catch((e) => {
  console.error(e);
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(1);
});

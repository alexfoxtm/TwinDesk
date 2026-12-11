// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Mac Touch ID client with a simulated older paired host. No device or biometric API is used.
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { unlockClient } = require('../unlock-client.js');

test('the Mac client enrolls and signs for its paired legacy host only after opt-in', async () => {
  const settings = {};
  const link = Object.assign(new EventEmitter(), { current: { deviceId: 'desk', os: 'win' } });
  const sent = [];
  link.send = m => sent.push(m);
  const keys = new Map();
  const signer = {
    kind: 'mac',
    can: async () => true,
    create: async key => {
      const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      keys.set(key, pair);
      return pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    },
    sign: async (key, data) => ({ sig: crypto.sign('sha256', data, keys.get(key).privateKey).toString('base64') }),
    remove: async key => { keys.delete(key); },
  };
  const client = unlockClient({ link, signer, settings: () => settings, save() {}, name: id => id ? 'Desk' : 'Mac' });
  const nonce = 'N'.repeat(43);
  const user = 'alice';
  const hear = async (t, m) => {
    link.emit(t, m);
    await new Promise(resolve => setImmediate(resolve));
  };

  await hear('unlock.state', { on: false, set: false, off: 'Peer has not allowed computers' });
  assert.equal(client.state().targets[0].on, false);
  await hear('unlock.enroll', { rid: 'add', nonce, user });
  assert.equal(sent.at(-1).t, 'unlock.no');
  assert.equal(keys.size, 0);

  client.setOn(true);
  assert.deepEqual(sent.at(-1), { t: 'unlock.hi', key: '' });
  await hear('unlock.enroll', { rid: 'add', nonce, user });
  const enrolled = sent.at(-1);
  assert.equal(enrolled.t, 'unlock.key');
  assert.equal(enrolled.kind, 'mac');
  assert.match(enrolled.key, /^[A-Za-z0-9_-]{8,64}$/);
  assert.equal(settings.unlocker.keys.desk, undefined);
  await hear('unlock.saved', { ok: true, key: enrolled.key });
  assert.equal(settings.unlocker.keys.desk, enrolled.key);

  await hear('unlock.state', { on: true, set: true, locked: true, key: enrolled.key });
  client.want('desk');
  assert.deepEqual(sent.at(-1), { t: 'unlock.want', key: enrolled.key });
  await hear('unlock.ask', { nonce, user });
  const signed = sent.at(-1);
  assert.equal(signed.t, 'unlock.sign');
  assert.equal(signed.key, enrolled.key);
  const payload = Buffer.from(`twindesk-unlock-v1\n${user}\n${nonce}`);
  assert.ok(crypto.verify('sha256', payload, keys.get(enrolled.key).publicKey, Buffer.from(signed.sig, 'base64')));
  await hear('unlock.done', { ok: true });
  assert.match(client.state().note, /Unlocked Desk/);

  client.setOn(false);
  await hear('unlock.ask', { nonce, user });
  assert.deepEqual(sent.at(-1), { t: 'unlock.no', nonce, why: 'off' });
});

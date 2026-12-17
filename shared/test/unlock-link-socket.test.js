// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The non-mesh unlock link takes a message only from the live socket, and only while a computer
// is current. No Electron, no device, no biometric API.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { unlockClient } = require('../unlock-client.js');

const LIVE = { id: 'live' };
const OLD = { id: 'old' };
const MSG = { on: true, set: false, locked: false, name: 'Desk' };

function make() {
  const link = Object.assign(new EventEmitter(), { current: { deviceId: 'desk', os: 'win', ws: LIVE }, sent: [] });
  link.send = (m) => link.sent.push(m);
  const signer = {
    kind: 'mac',
    can: async () => true,
    create: async () => '',
    wrap: async () => '',
    sign: async () => ({ sig: '' }),
    remove: async () => {},
  };
  const client = unlockClient({ link, signer, settings: () => ({}), save() {}, name: (id) => (id ? 'Desk' : 'Mac') });
  return { link, client };
}

const hear = (link, ws) => link.emit('unlock.state', MSG, {}, ws);
const heard = (client) => client.state().targets[0].on;

test('a message without a socket still runs the old id check', () => {
  const { link, client } = make();
  hear(link, undefined);
  assert.equal(heard(client), true);
});

test('a message from the live socket is heard', () => {
  const { link, client } = make();
  hear(link, LIVE);
  assert.equal(heard(client), true);
});

test('a message carried from another socket is dropped', () => {
  const { link, client } = make();
  hear(link, OLD);
  assert.equal(heard(client), false);
});

test('a carried socket is dropped when no link is current', () => {
  const { link, client } = make();
  link.current = null;
  hear(link, LIVE);
  assert.deepEqual(client.state().targets, []);
});

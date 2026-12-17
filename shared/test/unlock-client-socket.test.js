// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The mesh unlock listener accepts a message only on the session's outbound socket (or with no
// socket named). No device, biometric API or Electron is used.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { unlockClient } = require('../unlock-client.js');

const open = () => ({ readyState: 1 });

function make() {
  const bus = new EventEmitter();
  bus.onPeer = () => {};
  const session = { id: 'desk', connected: true, peerOs: 'mac', outbound: () => null };
  const hub = {
    bus,
    sessions: new Map([['desk', session]]),
    peers: () => [{ id: 'desk', connected: true, os: 'mac' }],
  };
  const settings = {};
  const signer = {
    kind: 'mac',
    can: async () => false,
    create: async () => '',
    wrap: async () => '',
    sign: async () => ({ sig: '' }),
    remove: async () => {},
  };
  const client = unlockClient({ hub, signer, settings: () => settings, save() {}, name: (id) => (id ? 'Desk' : 'Mac') });
  return { bus, session, client };
}

test('the mesh listener hears its outbound socket and a socketless message, and drops another socket', () => {
  const live = open();

  {
    const { bus, session, client } = make();
    session.outbound = () => live;
    bus.emit('unlock.state', { on: true, set: true }, 'desk', null, live);
    assert.equal(client.state().targets[0].on, true, 'the outbound socket reaches heard');
  }

  {
    const { bus, client } = make();
    bus.emit('unlock.state', { on: true, set: true }, 'desk', null, undefined);
    assert.equal(client.state().targets[0].on, true, 'a missing ws still reaches heard');
  }

  {
    const { bus, session, client } = make();
    session.outbound = () => live;
    bus.emit('unlock.state', { on: true, set: true }, 'desk', null, open());
    assert.equal(client.state().targets[0].on, false, 'a different carried ws does not reach heard');
  }
});

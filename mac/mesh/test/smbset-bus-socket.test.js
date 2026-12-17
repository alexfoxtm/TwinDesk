// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/mesh/smbset.js bus guard: a device's t: message reaches its Smb only when the socket it
// arrived on is that device's live outbound one, or when no socket was carried (inject, a test).
// Run with: node mac/mesh/test/smbset-bus-socket.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../../../shared/protocol.js');
const { SmbSet } = require('../smbset.js');

const T = P.T;

class FakeSmb extends EventEmitter {
  constructor({ server }) {
    super();
    this.offer = null;
    server.on(`t:${T.SMB_OFFER}`, (m) => { this.offer = m.share; });
  }
  get cfg() { return {}; }
  get onBle() { return false; }
  mountPc() {}
  unmountPc() {}
  openPc() {}
  password() { return ''; }
  async startSharing() {}
  async stopSharing() {}
  get view() { return {}; }
}

const live = { readyState: 1 }; // WebSocket.OPEN: this device's outbound socket
const other = { readyState: 1 }; // a replaced link's socket

function fakeHub() {
  const handlers = new Map();
  const peerFns = [];
  const sessions = new Map([['B', {
    id: 'B', connected: true, hostUp: true, ctx: { address: '10.0.0.2' }, role: 'host',
    transport: 'ip', peerOs: 'win', status: {}, lastRx: 0,
    displayName: () => 'B', outbound: () => live,
  }]]);
  return {
    selectedId: 'B',
    bus: {
      on: (t, fn) => { if (!handlers.has(t)) handlers.set(t, []); handlers.get(t).push(fn); },
      onPeer: (ev, fn) => { if (ev === 'welcome') peerFns.push(fn); },
      send: () => true,
      connectedIds: () => [...sessions.keys()],
    },
    sessions,
    from(id, m, source, ws) { for (const fn of handlers.get(m.t) || []) fn(m, id, source, ws); },
  };
}

const hub = fakeHub();
const set = new SmbSet({ Smb: FakeSmb, hub, helper: null, getSettings: () => ({}), saveSettings() {} });
const smb = set.byId.get('B').smb;

// No ws (inject, or a test): the message is taken.
hub.from('B', { t: T.SMB_OFFER, share: 'no-ws' });
assert.strictEqual(smb.offer, 'no-ws', 'a message with no carried socket still reaches the Smb');

// The device's live outbound socket: taken.
hub.from('B', { t: T.SMB_OFFER, share: 'outbound' }, live, live);
assert.strictEqual(smb.offer, 'outbound', "a message on the device's live outbound socket reaches the Smb");

// A different socket (a replaced or released link): dropped.
hub.from('B', { t: T.SMB_OFFER, share: 'other-socket' }, other, other);
assert.strictEqual(smb.offer, 'outbound', 'a message on another socket does not reach the Smb');

// Another device's id, even with no socket: dropped.
hub.from('C', { t: T.SMB_OFFER, share: 'other-device' });
assert.strictEqual(smb.offer, 'outbound', "another device's message does not reach the Smb");

console.log('passed: smbset bus socket');

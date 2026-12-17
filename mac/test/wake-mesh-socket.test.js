// TwinDesk — GPL-3.0, see LICENSE.
// A mesh device's wol.info is learned only from its live socket.
// Run: node mac/test/wake-mesh-socket.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const P = require('../../shared/protocol.js');
const { Wake } = require('../wake.js');

const PEER = 'fixture-phone';
const MAC = 'aa:bb:cc:dd:ee:ff';

// A fake mesh bus: no Electron, no hub, no sessions map.
function setup({ replySocket } = {}) {
  const bus = Object.assign(new EventEmitter(), {
    onPeer() {},
    send() { return true; },
  });
  if (replySocket !== undefined) bus.replySocket = replySocket;
  const settings = { wake: {} };
  const wake = new Wake({
    server: new EventEmitter(),
    getSettings: () => settings,
    saveSettings: () => {},
    bus,
    peer: (id) => (id === PEER ? { name: 'Phone', os: P.OS.ANDROID, address: '10.0.0.5' } : null),
  });
  return { bus, wake };
}

function info() {
  return { t: P.T.WOL_INFO, macs: [MAC], address: '10.0.0.5' };
}

test('wol.info from the live socket is learned', () => {
  const socket = {};
  const { bus, wake } = setup({ replySocket: () => socket });
  bus.emit(P.T.WOL_INFO, info(), PEER, socket, socket);
  assert.deepEqual(wake.peers[PEER].macs, [MAC]);
});

test('wol.info with no socket is learned', () => {
  const socket = {};
  const { bus, wake } = setup({ replySocket: () => socket });
  bus.emit(P.T.WOL_INFO, info(), PEER);
  assert.deepEqual(wake.peers[PEER].macs, [MAC]);
});

test('wol.info carried on a replaced socket is not learned', () => {
  const socket = {};
  const replaced = {};
  const { bus, wake } = setup({ replySocket: () => socket });
  bus.emit(P.T.WOL_INFO, info(), PEER, replaced, replaced);
  assert.equal(wake.peers[PEER], undefined);
});

test('wol.info carried on a socket is dropped when replySocket returns null', () => {
  const socket = {};
  const { bus, wake } = setup({ replySocket: () => null });
  bus.emit(P.T.WOL_INFO, info(), PEER, socket, socket);
  assert.equal(wake.peers[PEER], undefined);
});

test('wol.info carried on a socket is dropped when there is no replySocket', () => {
  const socket = {};
  const { bus, wake } = setup();
  bus.emit(P.T.WOL_INFO, info(), PEER, socket, socket);
  assert.equal(wake.peers[PEER], undefined);
});

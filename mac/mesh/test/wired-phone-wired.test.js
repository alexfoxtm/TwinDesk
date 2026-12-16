// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// phone.wired over the mesh: the nonce must match a cable we asked AND the message must come from
// the connection this peer has for that phone now. A mesh view is a new object per message, so
// the listener compares the connection (conn/ws), never the view itself.
// Run with: node mac/mesh/test/wired-phone-wired.test.js  (NODE_PATH as in CI)
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { Wired } = require('../wired.js');
const { cable } = require('../../../shared/cableonly.js');

function make() {
  const peer = Object.assign(new EventEmitter(), { all: () => [], ctxOf: () => null });
  const adb = { available: true, devices: async () => [] };
  const w = new Wired({ adb, raw: { current: null, port: 47800 }, peer, getId: () => 'pc', getName: () => 'PC' });
  w.plugged.set('USB1', { nonce: 'cable-nonce', at: Date.now(), linked: true });
  return { w, peer };
}

function main() {
  cable.clear();
  // The live connection sends the nonce: the phone is recorded for its USB device.
  {
    const { w, peer } = make();
    try {
      const live = { deviceId: 'phone', name: 'Phone', conn: 'sock-A', ws: 'sock-A' };
      peer.ctxOf = (id) => (id === 'phone' ? live : null);
      peer.all = () => [live];
      let changes = 0;
      w.on('change', () => changes++);
      peer.emit('t:phone.wired', { nonce: 'cable-nonce', cable: 1 }, { deviceId: 'phone', name: 'Phone', conn: 'sock-A', ws: 'sock-A' });
      assert.strictEqual(w.byDevice.get('phone'), 'USB1', 'the live connection is recorded');
      assert.strictEqual(w.plugged.get('USB1').confirmed, true);
      assert.strictEqual(cable.on('phone'), true, 'cable.note still runs');
      assert.strictEqual(changes, 1, 'change is still emitted');
    } finally {
      w.stop();
      cable.clear();
    }
  }
  // conn or ws: a view that only carries ws still matches the same socket.
  {
    const { w, peer } = make();
    try {
      peer.ctxOf = () => ({ deviceId: 'phone', name: 'Phone', conn: null, ws: 'sock-A' });
      peer.emit('t:phone.wired', { nonce: 'cable-nonce' }, { deviceId: 'phone', name: 'Phone', ws: 'sock-A' });
      assert.strictEqual(w.byDevice.get('phone'), 'USB1', 'ws is compared when conn is absent');
    } finally {
      w.stop();
      cable.clear();
    }
  }
  // A second connection for the same deviceId is not the phone this peer has now.
  {
    const { w, peer } = make();
    try {
      const live = { deviceId: 'phone', name: 'Phone', conn: 'sock-A', ws: 'sock-A' };
      peer.ctxOf = (id) => (id === 'phone' ? live : null);
      peer.all = () => [live];
      peer.emit('t:phone.wired', { nonce: 'cable-nonce' }, { deviceId: 'phone', name: 'Phone', conn: 'sock-B', ws: 'sock-B' });
      assert.strictEqual(w.byDevice.has('phone'), false, 'a replaced connection is not recorded');
    } finally {
      w.stop();
      cable.clear();
    }
  }
  // When ctxOf has no current connection for the deviceId, nothing is recorded.
  {
    const { w, peer } = make();
    try {
      const idle = { deviceId: 'phone', name: 'Phone', conn: null, ws: null };
      peer.ctxOf = () => idle;
      peer.all = () => [idle];
      peer.emit('t:phone.wired', { nonce: 'cable-nonce' }, { deviceId: 'phone', name: 'Phone', conn: 'sock-A', ws: 'sock-A' });
      assert.strictEqual(w.byDevice.has('phone'), false, 'no current connection: not recorded');
    } finally {
      w.stop();
      cable.clear();
    }
  }
  // No session at all for the deviceId.
  {
    const { w, peer } = make();
    try {
      peer.ctxOf = () => null;
      peer.emit('t:phone.wired', { nonce: 'cable-nonce' }, { deviceId: 'phone', name: 'Phone', conn: 'sock-A', ws: 'sock-A' });
      assert.strictEqual(w.byDevice.has('phone'), false, 'an unknown device is not recorded');
    } finally {
      w.stop();
      cable.clear();
    }
  }
  // A wrong nonce is still ignored, even from the live connection.
  {
    const { w, peer } = make();
    try {
      peer.ctxOf = () => ({ deviceId: 'phone', name: 'Phone', conn: 'sock-A', ws: 'sock-A' });
      peer.emit('t:phone.wired', { nonce: 'wrong' }, { deviceId: 'phone', name: 'Phone', conn: 'sock-A', ws: 'sock-A' });
      assert.strictEqual(w.byDevice.has('phone'), false, 'a wrong nonce is ignored');
    } finally {
      w.stop();
      cable.clear();
    }
  }
  console.log('mesh wired phone.wired: passed');
}

main();

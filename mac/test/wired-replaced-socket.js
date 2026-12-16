// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Only the live session's primary socket may confirm a wired phone: a replaced context or a
// resumed session's fallback socket must not write byDevice, while the live primary with the
// matching nonce does (even when the message carries no ws).
// Stubs adb, the turn relay and cable.note: no Electron, no adb, no device.
// Run: node mac/test/wired-replaced-socket.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Wired } = require('../wired.js');
const { cable } = require('../../shared/cableonly.js');

const socket = () => ({ readyState: 1, OPEN: 1 });

function fixture() {
  const peer = Object.assign(new EventEmitter(), { current: null });
  const raw = { https: { once() {} }, current: null, port: 47801 };
  const adb = { available: false, devices: async () => [], track: null };
  const w = new Wired({ adb, raw, peer, getId: () => 'mac', getName: () => 'Mac' });
  w.timer.unref();
  w.turn = { start: async () => {}, stop() {}, ice: () => ({ iceServers: [] }) };
  w.plugged.set('USB1', { nonce: 'cable-nonce' });
  return { w, peer };
}

const notes = [];
const realNote = cable.note;
cable.note = (deviceId, serial, m) => notes.push({ deviceId, serial, m });
const realLog = console.log;
console.log = () => {};

try {
  const msg = { t: 'phone.wired', nonce: 'cable-nonce', cable: 1 };
  const post = (peer, m, ctx, ws) => peer.emit('t:phone.wired', m, ctx, ws);

  // A replaced context: its socket is no longer the live session's.
  {
    notes.length = 0;
    const { w, peer } = fixture();
    const primary = socket();
    const replaced = socket();
    peer.current = { ws: primary };
    post(peer, msg, { deviceId: 'phone-1', name: 'Phone', ws: replaced }, replaced);
    assert.equal(w.byDevice.size, 0, 'a replaced socket confirms nothing');
    assert.deepEqual(notes, [], 'a replaced socket writes nothing');
    w.stop();
  }

  // The live primary with the matching nonce; the injected message carries no ws.
  {
    notes.length = 0;
    const { w, peer } = fixture();
    const primary = socket();
    peer.current = { ws: primary };
    post(peer, msg, { deviceId: 'phone-2', name: 'Phone', ws: primary });
    assert.equal(w.byDevice.get('phone-2'), 'USB1', 'the live primary confirms');
    assert.deepEqual(notes.map((n) => n.deviceId), ['phone-2'], 'the live primary writes the note');
    w.stop();
  }

  // A fallback socket: the session's other path, not its primary.
  {
    notes.length = 0;
    const { w, peer } = fixture();
    const primary = socket();
    const fallback = socket();
    peer.current = { ws: primary };
    post(peer, msg, { deviceId: 'phone-3', name: 'Phone', ws: primary }, fallback);
    assert.equal(w.byDevice.size, 0, 'a fallback socket confirms nothing');
    assert.deepEqual(notes, [], 'a fallback socket writes nothing');
    w.stop();
  }
} finally {
  cable.note = realNote;
  console.log = realLog;
}

console.log('wired replaced socket: ok');

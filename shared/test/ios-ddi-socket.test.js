// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Apple's developer disk image (shared/ios-ddi.js): the ask, the parts and the end are taken only
// from the device's live outbound socket. A message carried by another socket (a replaced or
// released connection) reaches none of the three, and its part writes no bytes; a message with no
// socket (injected) still reaches them.
// Run with: node --test shared/test/ios-ddi-socket.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test } = require('node:test');

const P = require('../protocol.js');
const { IosDdi } = require('../ios-ddi.js');

const T = P.T;

// A hub whose one device `id` carries `socket` as its live outbound connection.
function hubWith(id, socket) {
  const handlers = new Map();
  const bus = {
    on: (t, fn) => handlers.set(t, fn),
    send: () => true,
  };
  const session = { id, connected: true, peerOs: P.OS.MAC, transport: 'ip', outbound: () => socket };
  const sessions = { get: (x) => (String(x) === id ? session : null), list: () => [session] };
  return { hub: { bus, sessions }, handlers };
}

const openSocket = () => ({ readyState: 1 }); // WebSocket.OPEN, not released or detached

test('only the live outbound socket reaches the ask, part and done handlers', () => {
  const socket = openSocket();
  const other = openSocket();
  const { hub, handlers } = hubWith('mac', socket);
  const ddi = new IosDdi({ hub, dir: path.join(os.tmpdir(), 'td-ddi-socket'), xcode: () => '' });
  const calls = [];
  ddi._serve = () => calls.push('serve');
  ddi._part = () => calls.push('part');
  ddi._done = () => calls.push('done');
  const m = { id: 'abcdef0123456789' };
  for (const type of [T.IOS_DDI_WANT, T.IOS_DDI_PART, T.IOS_DDI_DONE]) {
    const heard = handlers.get(type);
    heard(m, 'mac', {}, socket); // the live one
    heard(m, 'mac', {}, undefined); // injected: no socket
    heard(m, 'mac', {}, other); // carried by another socket
  }
  assert.deepStrictEqual(calls, ['serve', 'serve', 'part', 'part', 'done', 'done']);
});

test('a part from another carried socket writes no bytes', () => {
  const socket = openSocket();
  const other = openSocket();
  const { hub, handlers } = hubWith('mac', socket);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-ddi-socket-'));
  const ddi = new IosDdi({ hub, dir, xcode: () => '' });
  const tmp = path.join(dir, 'incoming');
  fs.mkdirSync(tmp);
  ddi.incoming.set('id1', { tmp, resolve() {}, timer: null, got: 0, from: 'mac' });
  const part = { id: 'id1', path: 'f.bin', off: 0, data: Buffer.from('hello').toString('base64') };
  handlers.get(T.IOS_DDI_PART)(part, 'mac', {}, other);
  assert.ok(!fs.existsSync(path.join(tmp, 'f.bin')), 'the other socket wrote nothing');
  handlers.get(T.IOS_DDI_PART)(part, 'mac', {}, socket);
  assert.strictEqual(fs.readFileSync(path.join(tmp, 'f.bin'), 'utf8'), 'hello');
});

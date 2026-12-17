// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Apple's developer disk image (shared/ios-ddi.js): a "none" is taken only from the device's live
// outbound socket. A message carried by another socket (a replaced or released connection) leaves
// the incoming copy and its temp directory alone; the live socket, and a message with no socket
// (injected), still end it.
// Run with: node --test shared/test/ios-ddi-none-socket.test.js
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

// A fresh incoming record for `id`, with a temp directory holding one file.
function incoming(ddi, dir, id) {
  const tmp = fs.mkdtempSync(path.join(dir, `in-${id}-`));
  fs.writeFileSync(path.join(tmp, 'f.bin'), 'partial');
  ddi.incoming.set(id, { tmp, resolve() {}, timer: null, got: 6, from: 'mac' });
  return tmp;
}

test('only the live outbound socket ends an incoming copy', () => {
  const socket = openSocket();
  const other = openSocket();
  const { hub, handlers } = hubWith('mac', socket);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-ddi-none-'));
  const ddi = new IosDdi({ hub, dir, xcode: () => '' });
  const none = handlers.get(T.IOS_DDI_NONE);

  // Carried by another socket: the record and its temp directory stay.
  let tmp = incoming(ddi, dir, 'id1');
  none({ id: 'id1' }, 'mac', {}, other);
  assert.ok(ddi.incoming.has('id1'), 'the other socket kept the record');
  assert.ok(fs.existsSync(tmp), 'the other socket kept the temp directory');

  // No socket (injected): it ends the copy.
  none({ id: 'id1' }, 'mac', {}, undefined);
  assert.ok(!ddi.incoming.has('id1'), 'no socket ended the record');
  assert.ok(!fs.existsSync(tmp), 'no socket removed the temp directory');

  // The live socket: it ends the copy.
  tmp = incoming(ddi, dir, 'id2');
  none({ id: 'id2' }, 'mac', {}, socket);
  assert.ok(!ddi.incoming.has('id2'), 'the live socket ended the record');
  assert.ok(!fs.existsSync(tmp), 'the live socket removed the temp directory');
});

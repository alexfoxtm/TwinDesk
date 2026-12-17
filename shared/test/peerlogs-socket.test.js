// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/peerlogs.js: a log message carried on a socket that is not the session's live one is dropped
// (mac/mesh/hub.js _makeBus replySocket). A message with no socket, or from the live socket, is handled.
// Run: node shared/test/peerlogs-socket.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PeerLogs } = require('../peerlogs.js');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'peerlogs-socket-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));

const live = { name: 'live' };
const other = { name: 'other' };

// One PeerLogs on a bus that keeps its handlers. reply is the bus's replySocket, or 'none' for a bus
// without one. send only records; connectedIds is empty, so no tick is needed.
function start(dir, reply) {
  const handlers = {};
  const sent = [];
  const bus = {
    on: (type, fn) => { handlers[type] = fn; },
    send: (to, m) => { sent.push(m); return true; },
    connectedIds: () => [],
  };
  if (reply !== 'none') bus.replySocket = reply;
  const x = new PeerLogs({ bus, nameOf: () => 'peer', dir: () => dir, log: () => {}, tickMs: 1e9 }).start();
  return { x, handlers, sent };
}

// [name, replySocket, carried ws, handled]
const CASES = [
  ['the live socket', () => live, live, true],
  ['no socket', () => live, undefined, true],
  ['another socket', () => live, other, false],
  ['replySocket null', () => null, other, false],
  ['no replySocket, another socket', 'none', other, false],
  ['no replySocket, no socket', 'none', undefined, true],
];

for (const [name, reply, ws, handled] of CASES) {
  // log.get: a reply is sent only when the message is handled.
  {
    const dir = fs.mkdtempSync(path.join(root, 'get-'));
    fs.writeFileSync(path.join(dir, 'TwinDesk.log'), 'hello\n');
    const { x, handlers, sent } = start(dir, reply);
    handlers['log.get']({ req: 1, file: 'TwinDesk.log', from: 0 }, 'A', undefined, ws);
    assert.strictEqual(sent.length > 0, handled, `log.get from ${name}`);
    x.stop();
  }
  // log.data: a piece is kept only when the message is handled.
  {
    const dir = fs.mkdtempSync(path.join(root, 'data-'));
    const { x, handlers } = start(dir, reply);
    x._peer('A').pending = { req: 1, file: 'TwinDesk.log', at: 0 };
    handlers['log.data']({ req: 1, file: 'TwinDesk.log', from: 0, size: 3, data: Buffer.from('hi\n').toString('base64'), more: false }, 'A', undefined, ws);
    const kept = fs.existsSync(path.join(dir, 'peers', 'peer-A', 'TwinDesk.log'));
    assert.strictEqual(kept, handled, `log.data from ${name}`);
    x.stop();
  }
}

console.log('peerlogs socket: all passed');

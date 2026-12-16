// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A kept incoming Send batch is bound to the pairing lifetime that sent it (ctx.pairId), not just
// the device id. A Mesh token renewal keeps the lifetime, so the continuation keeps its resume and
// destination; a Direct guest after Forget and a new pairing under the same id has a new lifetime,
// so the old batch and destination are not given to it. The real mac/drop.js over a fake transport.
// Run with: node --test mac/test/drop-pairing.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const P = require('../../shared/protocol.js');

const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { shell: { showItemInFolder() {} }, screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) } };
  return load.call(this, id, ...args);
};
const { Drop } = require('../drop.js');
Module._load = load;

const until = async (fn, what, ms = 5000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 2));
  }
};

async function harness(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-drop-pair-'));
  const dir2 = path.join(dir, 'second');
  fs.mkdirSync(dir2);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sent = [];
  const server = Object.assign(new EventEmitter(), {
    current: { deviceId: 'sender', authed: true, pairId: 'life-1', ws: { readyState: 1 } },
    sendToClient: (m) => sent.push(m),
  });
  const settings = { files: { acceptDrops: true, folder: dir } };
  const drop = new Drop({
    server,
    helper: Object.assign(new EventEmitter(), { request: async () => ({}), send() {} }),
    displays: { target: () => null },
    getSettings: () => settings,
  });
  const send = (m) => server.emit(`t:${m.t}`, m, server.current, server.current.ws);
  // A partial Send batch, then pause: it is kept with its destination.
  send({ t: P.T.FILE_OFFER, id: 'f1', name: 'one.bin', size: 4, drop: 'send', batch: 'b1', count: 1 });
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'f1'), 'the accept');
  send({ t: P.T.FILE_CHUNK, id: 'f1', seq: 0, data: Buffer.from('ab') });
  send({ t: P.T.FILE_CANCEL, batch: 'b1', pause: true });
  await until(() => drop.kept.has('b1'), 'the kept batch');
  const kept = drop.kept.get('b1');
  assert.strictEqual(kept.dir, dir, 'the first batch went to the first folder');
  settings.files.folder = dir2; // what a later session would use
  return { drop, server, sent, send, dir, dir2, kept };
}

test('a Mesh renewal keeps the resume and its destination', async (t) => {
  const h = await harness(t);
  h.server.current = { deviceId: 'sender', authed: true, pairId: 'life-1', ws: { readyState: 1 } }; // new token, same lifetime
  h.send({ t: P.T.FILE_OFFER, id: 'f2', name: 'one.bin', size: 4, drop: 'send', batch: 'b2', cont: 'b1', count: 1 });
  await until(() => h.drop.batches.get('b2'), 'the continuation');
  const b = h.drop.batches.get('b2');
  assert.strictEqual(b.cont, 'b1', 'the continuation is claimed');
  assert.strictEqual(b.previous, h.kept, 'the kept batch is its resume');
  assert.strictEqual(b.dir, h.dir, 'the destination is the kept one, not the new folder');
});

test('a Direct guest after Forget and a new pairing gets none of the old batch', async (t) => {
  const h = await harness(t);
  h.server.current = { deviceId: 'sender', authed: true, pairId: 'life-2', ws: { readyState: 1 } }; // Forget, then a new pairing
  h.send({ t: P.T.FILE_OFFER, id: 'f2', name: 'one.bin', size: 4, drop: 'send', batch: 'b2', cont: 'b1', count: 1 });
  await until(() => h.drop.batches.get('b2'), 'the offer');
  const b = h.drop.batches.get('b2');
  assert.strictEqual(b.cont, '', 'no resume from the old pairing');
  assert.strictEqual(b.previous, null, 'the kept batch is not reused');
  assert.strictEqual(b.dir, h.dir2, 'the new pairing gets the current destination');
});

test('an old kept record with no pairing id is not resumed', async (t) => {
  const h = await harness(t);
  h.kept.pair = ''; // a record kept by an older version
  h.server.current = { deviceId: 'sender', authed: true, pairId: 'life-1', ws: { readyState: 1 } };
  h.send({ t: P.T.FILE_OFFER, id: 'f2', name: 'one.bin', size: 4, drop: 'send', batch: 'b2', cont: 'b1', count: 1 });
  await until(() => h.drop.batches.get('b2'), 'the offer');
  const b = h.drop.batches.get('b2');
  assert.strictEqual(b.cont, '', 'no resume without a pairing id to prove it');
  assert.strictEqual(b.dir, h.dir2, 'the current destination');
});

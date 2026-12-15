// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Direct sender keeps a batch with the session that made it: a replacement on the same
// server never receives its offers, cancels or bytes, and Pause keeps the rest for that session.
// Synthetic contexts, a stub server and one small temp file: no real transport or device.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { FileSend } = require('../filesend.js');
const P = require('../../shared/protocol.js');

const T = P.T;
const tick = () => new Promise((resolve) => setImmediate(resolve));

function context(name, deviceId) {
  return { name, deviceId, authed: true, ws: { readyState: 1, OPEN: 1, bufferedAmount: 0 } };
}

// A stub server that records whom each message went to at the moment it was sent.
function senderFor(t, { hours = 24 } = {}) {
  const sent = [];
  const server = Object.assign(new EventEmitter(), {
    current: null,
    sendToClient(m) { sent.push({ m, to: server.current }); return true; },
  });
  const settings = { files: { outboxHours: hours, dragEdge: true } };
  const sender = new FileSend(server, () => settings);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-filesend-owner-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'one.txt');
  fs.writeFileSync(file, 'synthetic bytes');
  return { server, sender, sent, settings, file };
}

const to = (sent, ctx, type) => sent.filter((x) => x.to === ctx && (!type || x.m.t === type)).map((x) => x.m);
const offersTo = (sent, ctx) => to(sent, ctx, T.FILE_OFFER);

// A send from A, then B replaces A on the same server.
function replaced(t, opts) {
  const h = senderFor(t, opts);
  const A = context('A', 'device-a');
  const B = context('B', 'device-b');
  h.server.current = A;
  const { batch } = h.sender.sendBatch([h.file], 'send');
  const offer = offersTo(h.sent, A).at(-1);
  h.server.current = B;
  h.server.emit('client', B);
  return { ...h, A, B, batch, offer };
}

test('an active Send to A survives B replacing A and stays silent toward B', async (t) => {
  const { server, sender, sent, A, B, batch, offer } = replaced(t);
  assert.ok(sender.batches.has(batch), 'the active send survives the replacement');

  // B cannot accept A's offer, and no byte goes to B.
  server.emit(`t:${T.FILE_ACCEPT}`, { id: offer.id }, B);
  await tick();
  assert.equal(sender.ready.length, 0, 'B’s accept is ignored');
  assert.deepEqual(to(sent, B, T.FILE_CHUNK), [], 'no chunk goes to B');
  assert.deepEqual(to(sent, B, T.FILE_END), [], 'no file.end goes to B');
  assert.equal(sender.outgoing.get(offer.id).state, 'offered', 'the file is still offered after B’s accept');
  assert.equal(sender.batches.get(batch).admitted, false, 'B’s accept does not admit the batch');

  // A late accept from the owner is kept, but its file still does not go to B.
  server.emit(`t:${T.FILE_ACCEPT}`, { id: offer.id }, A);
  await tick();
  assert.deepEqual(to(sent, B, T.FILE_CHUNK), [], 'the owner’s late accept sends nothing to B');
});

test('Pause after a replacement keeps the rest for A, and Resume offers it only to A', async (t) => {
  const { server, sender, sent, A, B, batch } = replaced(t, { hours: 24 });
  assert.equal(sender.pause(batch), true);
  assert.deepEqual(to(sent, B, T.FILE_CANCEL), [], 'no cancel goes through the replacement');
  const entry = sender.outbox.view[0];
  assert.equal(entry.peerName, 'A', 'the kept batch names its original recipient');

  // Resume at 24 h while B is connected: it waits, and B gets no offer.
  assert.equal(sender.resume(entry.id), true);
  await tick();
  assert.deepEqual(offersTo(sent, B), [], 'resume does not offer A’s file to B');
  assert.equal(sender.outbox.view.length, 1, 'the entry waits for A');

  // A comes back: the kept batch goes to A.
  server.current = A;
  server.emit('client', A);
  await tick();
  assert.equal(offersTo(sent, A).length, 2, 'A gets the continued offer');
});

test('Resume with Keep files off offers nothing to the replacement', async (t) => {
  const { server, sender, sent, A, B, batch } = replaced(t, { hours: 0 });
  assert.equal(sender.pause(batch), true);
  const entry = sender.outbox.view[0];
  assert.equal(sender.resume(entry.id), false, 'nothing is delivered to B');
  assert.deepEqual(offersTo(sent, B), [], 'no offer goes to B');
  assert.equal(sender.outbox.view[0].state, 'paused', 'the entry stays paused for A');

  server.current = A;
  assert.equal(sender.resume(entry.id), true, 'Resume goes when A is back');
  assert.equal(offersTo(sent, A).length, 2);
});

test('Pause with no session at all keeps the batch for A', (t) => {
  const { server, sender, batch } = replaced(t);
  server.current = null;
  assert.equal(sender.pause(batch), true);
  assert.equal(sender.outbox.view[0].peerName, 'A', 'the original recipient is respected without a session');
});

test('a replaced session cannot settle or cancel another session’s batch', (t) => {
  const { server, sender, A, B, batch, offer } = replaced(t);
  server.emit(`t:${T.FILES_DONE}`, { batch, ok: true }, B);
  assert.ok(sender.batches.has(batch), 'B cannot finish A’s batch');
  for (const [type, m] of [
    [T.FILE_DONE, { id: offer.id, ok: true, path: '/tmp/one.txt' }],
    [T.FILE_REFUSE, { id: offer.id, why: 'no' }],
    [T.FILE_CANCEL, { id: offer.id }],
  ]) {
    server.emit(`t:${type}`, m, B);
    assert.ok(sender.outgoing.has(offer.id), `B’s ${type} is ignored`);
  }
  // The owner still settles it.
  server.emit(`t:${T.FILES_DONE}`, { batch, ok: false }, A);
  assert.equal(sender.batches.has(batch), false);
});

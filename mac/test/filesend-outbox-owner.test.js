// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Send files waiting (shared/outbox.js) belongs to the device AND the pairing that queued it: a
// phone B that takes A's device id in the session slot (a new pairing, a restored install) is
// offered, sent, resumed and settled nothing of A's queue, a Forget drops it, and A's own pairing
// reconnecting still gets it. Synthetic BLE contexts, a stub server and one small temp file: no
// real transport, device or Bluetooth.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { FileSend } = require('../filesend.js');
// A scratch copy can stand in for shared/outbox.js when a gate is removed on purpose (never a
// symlink into a checkout): OUTBOX_SRC=/tmp/mutated-outbox.js node --test …
const { Outbox } = require(process.env.OUTBOX_SRC || '../../shared/outbox.js');
const P = require('../../shared/protocol.js');

const tick = () => new Promise((resolve) => setImmediate(resolve));

// A phone over Bluetooth: its device id is what the session slot holds, its pairing lifetime is
// what a welcome carries (ctx.pairId, from the stored token hash: the same on a reconnect, a new
// one after Forget and a fresh pairing).
function context(name, deviceId, pairId) {
  return { name, deviceId, pairId, os: P.OS.ANDROID, transport: 'ble', authed: true, ws: { readyState: 1, OPEN: 1, bufferedAmount: 0 } };
}

function fixture(t, { hours = 24 } = {}) {
  const sent = [];
  const server = Object.assign(new EventEmitter(), {
    current: null,
    refuseOffers: false, // the transport can't take a file.offer right now
    sendToClient(m) {
      if (server.refuseOffers && m.t === P.T.FILE_OFFER) return false;
      sent.push({ m, to: server.current });
      return true;
    },
  });
  const settings = { files: { outboxHours: hours, dragEdge: true } };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-filesend-outbox-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'one.txt');
  fs.writeFileSync(file, 'synthetic bytes');
  const outboxFile = path.join(dir, 'outbox.json');
  const sender = new FileSend(server, () => settings, { outboxFile });
  return { server, sender, sent, settings, file, outboxFile };
}

const offersTo = (sent, ctx) => sent.filter((x) => x.to === ctx && x.m.t === P.T.FILE_OFFER).map((x) => x.m);

// A connects, a Send starts and is paused (its rest kept for A), then B takes the slot with the
// same device id under a new pairing.
async function pausedThenReplaced(t, opts) {
  const h = fixture(t, opts);
  const A = context('A', 'device-a', 'pair-a');
  const B = context('B', 'device-a', 'pair-b');
  h.server.current = A;
  h.server.emit('client', A);
  const { batch } = h.sender.sendBatch([h.file], 'send');
  assert.equal(h.sender.pause(batch), true, 'the batch is paused');
  const entry = h.sender.outbox.view[0];
  assert.equal(entry.state, 'paused');
  h.server.current = B;
  h.server.emit('client', B);
  await tick();
  return { ...h, A, B, entry };
}

test('a Bluetooth Send paused for A is not offered or resumed to B on A’s slot', async (t) => {
  const { sender, sent, B, entry } = await pausedThenReplaced(t);
  sent.length = 0;
  assert.equal(sender.resume(entry.id), false, 'Resume reports no success for another pairing');
  await tick();
  assert.deepEqual(offersTo(sent, B), [], 'Resume offers nothing to B');
  assert.equal(sender.outbox.view.length, 1, 'and the entry is not settled away');
});

test('a file queued while away for the last device is not offered to a new pairing on its id', async (t) => {
  const h = fixture(t);
  const A = context('A', 'device-a', 'pair-a');
  const B = context('B', 'device-a', 'pair-b');
  h.server.current = A;
  h.server.emit('client', A);
  await tick();
  // A goes: what is sent now waits for it (shared/outbox.js last).
  h.server.current = null;
  h.server.emit('closed', A);
  assert.equal(h.sender.send([h.file]), 'queued');
  assert.equal(h.sender.outbox.view[0].peerName, 'A');

  h.server.current = B;
  h.server.emit('client', B);
  await tick();
  assert.deepEqual(offersTo(h.sent, B), [], 'B gets no offer of A’s file');
  assert.equal(h.sender.outbox.view.length, 1, 'the entry waits for A’s pairing');
});

test('A reconnecting under the same pairing still gets its queued file', async (t) => {
  const h = fixture(t);
  const A = context('A', 'device-a', 'pair-a');
  const A2 = context('A', 'device-a', 'pair-a'); // a new socket, the same pairing
  h.server.current = A;
  h.server.emit('client', A);
  h.server.refuseOffers = true;
  assert.equal(h.sender.send([h.file]), 'queued');
  h.server.refuseOffers = false;

  h.server.current = A2;
  h.server.emit('client', A2);
  await tick();
  assert.equal(offersTo(h.sent, A2).length, 1, 'the same pairing is offered the file');
  assert.equal(h.sender.outbox.view.length, 0, 'and the entry is settled');
});

test('forgetting A drops its queued Bluetooth files and its last device', async (t) => {
  const h = fixture(t);
  const A = context('A', 'device-a', 'pair-a');
  h.server.current = A;
  h.server.emit('client', A);
  await tick();
  h.server.refuseOffers = true;
  assert.equal(h.sender.send([h.file]), 'queued');
  h.server.refuseOffers = false;

  assert.equal(typeof h.sender.forgetDevice, 'function', 'Forget reaches the outbox');
  h.sender.forgetDevice('device-a');
  assert.equal(h.sender.outbox.view.length, 0, 'A’s entry is dropped');
  assert.equal(h.sender.outbox.last, null, 'and nothing is queued for A again');
  assert.equal(fs.existsSync(h.outboxFile), false, 'the saved queue holds none of A’s paths');
});

test('Forget during a transfer retires the active batch: the closing socket keeps no remainder', async (t) => {
  const h = fixture(t);
  const A = context('A', 'device-a', 'pair-a');
  h.server.current = A;
  h.server.emit('client', A);
  await tick();
  const paused = h.sender.sendBatch([h.file], 'send');
  assert.equal(h.sender.pause(paused.batch), true, 'one batch is paused');
  const active = h.sender.sendBatch([h.file], 'send');
  assert.ok(h.sender.batches.has(active.batch), 'and one is on its way');

  h.sender.forgetDevice('device-a'); // Forget empties the queue first
  h.server.current = null;
  h.server.emit('closed', A); // then the closing socket runs its keep-the-rest handler

  assert.equal(h.sender.outbox.view.length, 0, 'nothing of A comes back after Forget');
  assert.equal(fs.existsSync(h.outboxFile), false, 'and none of its paths stay in the saved queue');
});

test('Forget of one device leaves a batch whose device is unknown alone', async (t) => {
  const h = fixture(t);
  // No session at all: nothing says whose this batch is.
  const made = h.sender.sendBatch([h.file], 'send');
  assert.ok(made && h.sender.batches.has(made.batch), 'a batch is on its way');
  h.sender.forgetDevice('device-a');
  assert.equal(h.sender.batches.has(made.batch), true, 'forgetting A does not end an unattributed batch');
});

test('an entry from before pairing was recorded waits for a proven pairing, not a re-paired id', async (t) => {
  const h = fixture(t);
  const A = context('A', 'device-a', 'pair-a');
  // What an older version saved: the device id, no pairing lifetime.
  h.sender.outbox.entries.push({ id: 'legacy', state: 'waiting', paths: [h.file], name: 'one.txt', peer: 'device-a', peerName: 'A', at: Date.now() });
  h.server.current = A;
  h.server.emit('client', A);
  await tick();
  assert.deepEqual(offersTo(h.sent, A), [], 'no proof it is the same device: nothing goes');
  assert.equal(h.sender.outbox.view.length, 1, 'the entry is kept for a Remove or a proven session');
});

// The two gates are pinned on their own, with a sender that takes everything: a FileSend would
// repeat the check, so only a raw Outbox shows that flush and Resume refuse by themselves.
const waiting = (pair) => ({ id: 'entry', state: 'waiting', paths: [__filename], name: 'x', peer: 'device-a', peerName: 'A', ...(pair ? { pair } : {}), at: Date.now() });

test('flush itself refuses another pairing on the same id, even when the sender would take it', () => {
  const sent = [];
  const o = new Outbox({ hours: () => 24, peer: () => ({ id: 'device-a', name: 'B', pair: 'pair-b' }), send: (e) => { sent.push(e); return true; } });
  o.entries.push(waiting('pair-a'));
  o.flush();
  assert.deepEqual(sent, [], 'the pairing equality, not the sender, is what refuses B');
});

test('the same pairing still takes its entry', () => {
  const sent = [];
  const o = new Outbox({ hours: () => 24, peer: () => ({ id: 'device-a', name: 'A', pair: 'pair-a' }), send: (e) => { sent.push(e); return true; } });
  o.entries.push(waiting('pair-a'));
  o.flush();
  assert.equal(sent.length, 1, 'the equality matches its own pairing');
});

test('Resume itself refuses another pairing on the same id, even when the sender would take it', () => {
  const sent = [];
  const o = new Outbox({ hours: () => 0, peer: () => ({ id: 'device-a', name: 'B', pair: 'pair-b' }), send: (e) => { sent.push(e); return true; } });
  o.entries.push({ ...waiting('pair-a'), state: 'paused' });
  assert.equal(o.resume('entry'), false);
  assert.deepEqual(sent, [], 'the Resume gate, not the sender, is what refuses B');
  assert.equal(o.entries.length, 1, 'and the entry is untouched');
});

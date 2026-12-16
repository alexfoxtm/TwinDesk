// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// As a guest (this Mac dials another Mac), the session's pairing lifetime comes from the stored
// credential in the same one-way form the host records, and every Forget route retires the active
// Send batch before the socket closes, so nothing of that device is kept again or given to a new
// pairing that takes its device id. Real Link and FileSend, a stub peer and one temp file: no
// transport, device or Bluetooth.
// Run with: node --test mac/test/filesend-guest-forget.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { Link } = require('../link.js');
const { FileSend } = require('../filesend.js');
const store = require('../store.js');
const P = require('../../shared/protocol.js');

const TOKEN_A = 'a'.repeat(64);
const TOKEN_B = 'b'.repeat(64);
const HOST_ID = 'host-a';
const tick = () => new Promise((resolve) => setImmediate(resolve));
const pairOf = (token) => P.sha256Hex('notif pair:' + P.sha256Hex(token));

function harness(t) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'td-guest-forget-'));
  store.init(profile);
  const guest = new Link({ macId: 'guest-mac', macName: 'Guest Mac' });
  const sent = [];
  const peer = Object.assign(new EventEmitter(), {
    current: null,
    sendToClient(m) { sent.push({ m, to: peer.current }); return true; },
  });
  const settings = { files: { outboxHours: 24, dragEdge: true } };
  const file = path.join(profile, 'one.txt');
  fs.writeFileSync(file, 'synthetic bytes');
  const outboxFile = path.join(profile, 'outbox.json');
  const sender = new FileSend(peer, () => settings, { outboxFile });
  // What the app wires: the link's Forget reaches the sender before its socket closes, with the
  // lifetime of the direction forgotten.
  guest.on('forget', (id, lifetime) => sender.forgetDevice(id, lifetime || ''));
  guest.on('closed', (ctx) => { peer.current = null; peer.emit('closed', ctx); });

  const connect = (name, token, lifetime = pairOf(token)) => {
    const host = { id: HOST_ID, name, token, lifetime, address: '127.0.0.1', port: 1, lastSeen: Date.now() };
    guest.hosts = [host, ...guest.hosts.filter((h) => h.id !== HOST_ID)];
    guest.host = host;
    guest.mode = 'session';
    guest.authed = false;
    guest.ws = { readyState: 1, OPEN: 1, send() {}, close() {} };
    guest._onWelcome({ macName: name });
    clearInterval(guest.timers.ping);
    peer.current = guest.ctx;
    peer.emit('client', guest.ctx);
    return guest.ctx;
  };
  t.after(() => {
    clearInterval(guest.timers.ping);
    guest.ws = null;
    fs.rmSync(profile, { recursive: true, force: true });
  });
  return { guest, peer, sender, sent, file, connect };
}

const offersTo = (sent, ctx) => sent.filter((x) => x.to === ctx && x.m.t === P.T.FILE_OFFER).map((x) => x.m);

test('the guest reads the saved pairing lifetime of its host record', (t) => {
  const h = harness(t);
  const A = h.connect('A', TOKEN_A, 'life-a');
  assert.strictEqual(A.pairId, 'life-a', 'the saved lifetime, not a hash of the token');
});

test('Forget on the guest retires the active batch, so a new pairing on the same id gets nothing', async (t) => {
  const h = harness(t);
  const A = h.connect('A', TOKEN_A);
  assert.ok(h.sender.sendBatch([h.file], 'send'), 'a Send is in progress to A');
  assert.ok(h.sender.batches.size > 0);

  h.guest.forget(HOST_ID); // forgetHost, and the IPC action’s link.forget

  const B = h.connect('B', TOKEN_B); // a new pairing that takes A’s device id
  await tick();
  assert.deepStrictEqual(offersTo(h.sent, B), [], 'B is offered nothing of A’s');
  assert.strictEqual(h.sender.batches.size, 0, 'its active batch is retired before the close');
  assert.strictEqual(h.sender.outbox.view.length, 0, 'the closing socket keeps none of it');
});

test('Forget of one direction keeps the other direction’s waiting files', (t) => {
  const h = harness(t);
  h.connect('A', TOKEN_A, 'life-a');
  h.sender.outbox.entries.push(
    { id: 'w-host', state: 'waiting', paths: [h.file], peer: HOST_ID, pair: 'life-a', at: Date.now() },
    { id: 'w-other', state: 'waiting', paths: [h.file], peer: HOST_ID, pair: 'life-other', at: Date.now() },
  );
  h.guest.forget(HOST_ID);
  assert.deepStrictEqual(h.sender.outbox.entries.map((e) => e.id), ['w-other'],
    'only the forgotten direction’s waiting file goes');
});

test('a Forget of one lifetime retires only that lifetime’s batch', (t) => {
  const h = harness(t);
  h.connect('A', TOKEN_A, 'life-a');
  h.sender.batches.set('b-a', { kind: 'send', device: HOST_ID, pair: 'life-a', files: 1, arrived: new Set(), list: [] });
  h.sender.batches.set('b-b', { kind: 'send', device: HOST_ID, pair: 'life-b', files: 1, arrived: new Set(), list: [] });
  h.sender.retireDevice(HOST_ID, 'life-a');
  assert.deepStrictEqual([...h.sender.batches.keys()], ['b-b'], 'the other direction’s batch stays');
});

test('the IPC Forget action retires the active batch too', async (t) => {
  const h = harness(t);
  h.connect('A', TOKEN_A);
  assert.ok(h.sender.sendBatch([h.file], 'send'));
  h.sender.forgetDevice(HOST_ID); // what mac/ipc.js forget does before the host/paired split
  h.guest.forget(HOST_ID);
  assert.strictEqual(h.sender.outbox.view.length, 0, 'no remainder is kept after the close');
  assert.strictEqual(fs.existsSync(h.sender.outbox.file), false, 'and the saved queue holds none of it');
});

test('the BAD_TOKEN path retires the device’s batch', (t) => {
  const h = harness(t);
  h.connect('A', TOKEN_A);
  assert.ok(h.sender.sendBatch([h.file], 'send'));
  h.guest._onError({ code: P.E.BAD_TOKEN });
  assert.strictEqual(h.guest.hosts.some((x) => x.id === HOST_ID), false, 'the host is forgotten');
  assert.strictEqual(h.sender.batches.size, 0, 'its batch is retired');
  assert.strictEqual(h.sender.outbox.view.length, 0, 'and nothing waits to go back to it');
});

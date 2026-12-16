// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/mesh/sendset.js on a real hub: the Mac sends One a folder, and the selection moves to Two mid-send
// (a crossing). Before, the facade's 'closed' aborted it; now One's own FileSend goes on to the end.
// Run with: node mac/mesh/test/sendset.test.js
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const P = require('../../../shared/protocol.js');
const { node, close, waitFor, pair, pairPhone, helloPhone, rawConnect } = require('./lib/mesh.js');
const { runTests } = require('./lib/run.js');

const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { app: { getPath: () => os.tmpdir() }, powerSaveBlocker: { start: () => 1, stop() {} } };
  return load.call(this, id, ...args);
};
const { FileSend } = require('../../filesend.js');
const { SendSet } = require('../sendset.js');
Module._load = load;

const T = P.T;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// A device that takes every file: accept, done when it ends whole, files.done once the batch is in.
function receiver(client) {
  const got = new Map(); // id -> {batch, size, bytes, done}
  const count = new Map(); // batch -> files in it
  client.ws.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.t === T.FILE_OFFER) {
      got.set(m.id, { batch: m.batch, size: m.size, bytes: [], done: false });
      count.set(m.batch, m.count);
      client.send({ t: T.FILE_ACCEPT, id: m.id });
    } else if (m.t === T.FILE_CHUNK && got.has(m.id)) {
      got.get(m.id).bytes.push(Buffer.from(m.data, 'base64'));
    } else if (m.t === T.FILE_END && got.has(m.id)) {
      const f = got.get(m.id);
      f.done = Buffer.concat(f.bytes).length === f.size;
      client.send({ t: T.FILE_DONE, id: m.id, ok: f.done });
      const all = [...got.values()].filter((x) => x.batch === f.batch);
      if (all.length === count.get(f.batch) && all.every((x) => x.done)) client.send({ t: T.FILES_DONE, batch: f.batch, ok: true, files: all.length });
    }
  });
  return got;
}

test('a send goes on when the selection moves to another device mid-send', async () => {
  const A = await node('A');
  const clients = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sendset-'));
  try {
    const settings = { files: { dragEdge: true, outboxHours: 24 } };
    const set = new SendSet({ hub: A.hub, server: A.server, FileSend, getSettings: () => settings });
    const p1 = await pairPhone(A, { name: 'One' });
    const p2 = await pairPhone(A, { name: 'Two' });
    clients.push(p1.client, p2.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await helloPhone(p2.client, { id: p2.id, name: 'Two', token: p2.token });
    await waitFor(() => set.byId.has(p1.id) && set.byId.has(p2.id), 'a FileSend for each');
    const got = receiver(p1.client);
    const done = [];
    set.on('batchDone', (b) => done.push(b));

    const src = path.join(dir, 'photos');
    fs.mkdirSync(src);
    for (let i = 0; i < 5; i++) fs.writeFileSync(path.join(src, `p${i}.bin`), crypto.randomBytes(200000));
    assert.ok(A.hub.select(p1.id));
    assert.ok(set.sendBatch([src], 'send'), 'five files on their way to One');
    assert.ok(A.hub.select(p2.id), 'the selection moves to Two');
    await waitFor(() => done.length === 1, 'One has the batch', 20000);
    assert.strictEqual(done[0].ok, true);
    assert.strictEqual(done[0].to, p1.id, 'the batch says where it went');
    assert.strictEqual([...got.values()].filter((f) => f.done).length, 5, 'every file arrived whole');
    assert.ok(!p2.client.inbox.some((m) => m.t === T.FILE_OFFER), 'nothing went to Two');
    assert.deepStrictEqual(set.outbox.view, [], 'nothing kept as cut off');
    assert.strictEqual(set.view.sent[0].ok, true, 'Recent: sent');
    assert.strictEqual(set.selected, set.byId.get(p2.id), 'Send files now goes to Two');
  } finally {
    for (const c of clients) c.close();
    close(A);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('each device’s drag.policy is its own, and the selection’s is the Files tab’s', async () => {
  const A = await node('A');
  const clients = [];
  try {
    const settings = { files: { dragEdge: true, outboxHours: 24 } };
    const set = new SendSet({ hub: A.hub, server: A.server, FileSend, getSettings: () => settings });
    const p1 = await pairPhone(A, { name: 'One' });
    const p2 = await pairPhone(A, { name: 'Two' });
    clients.push(p1.client, p2.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await helloPhone(p2.client, { id: p2.id, name: 'Two', token: p2.token });
    await waitFor(() => set.byId.has(p1.id) && set.byId.has(p2.id), 'a FileSend for each');
    const policies = [];
    set.on('policy', (id) => policies.push(id));
    assert.ok(A.hub.select(p1.id));

    p2.client.send({ t: T.DRAG_POLICY, accept: false }); // Two doesn't take drags; One, selected, does
    await waitFor(() => !set.peerDragOf(p2.id), 'Two’s policy heard');
    assert.deepStrictEqual(policies, [p2.id], 'the event says whose');
    assert.strictEqual(set.peerDragOf(p1.id), true);
    assert.strictEqual(set.peerDrag, true, 'the selected device’s (One)');
    assert.strictEqual(set.anyPeerDrag, true, 'the helper still picks drags up: One takes them');
    assert.ok(A.hub.select(p2.id));
    assert.strictEqual(set.peerDrag, false, 'now Two’s');

    p1.client.send({ t: T.DRAG_POLICY, accept: false });
    await waitFor(() => !set.peerDragOf(p1.id), 'One’s policy heard');
    assert.strictEqual(set.anyPeerDrag, false, 'no device takes drags');
    assert.strictEqual(set.peerDragOf('nobody'), true, 'a device not heard yet: assumed to');
  } finally {
    for (const c of clients) c.close();
    close(A);
  }
});

test('the outbox pairing identity is one value for the same pairing, whichever side dialled', async () => {
  const A = await node('A');
  const B = await node('B');
  try {
    const settings = { files: { dragEdge: true, outboxHours: 24 } };
    const setA = new SendSet({ hub: A.hub, server: A.server, FileSend, getSettings: () => settings });
    const setB = new SendSet({ hub: B.hub, server: B.server, FileSend, getSettings: () => settings });
    await pair(A, B); // A dials B: A is the guest of this pairing, B its host
    assert.ok(A.hub.sessions.get(B.id).connected && B.hub.sessions.get(A.id).connected, 'both directions are up');
    // The host derives it from the stored token hash, the guest from the token it dials with:
    // the outbox must see the same value on both sides or a queued file would never follow.
    assert.strictEqual(setA._pairOf(B.id), setB._pairOf(A.id), 'the guest and the host agree');
  } finally {
    close(A, B);
  }
});

test('a grant on the host moves its waiting files to the new token, and they are delivered', async () => {
  const A = await node('A');
  const clients = [];
  try {
    const settings = { files: { dragEdge: true, outboxHours: 24 } };
    const set = new SendSet({ hub: A.hub, server: A.server, FileSend, getSettings: () => settings });
    const p1 = await pairPhone(A, { name: 'One' });
    clients.push(p1.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await waitFor(() => set.byId.has(p1.id), 'a FileSend for One');
    const oldPair = set._pairOf(p1.id);
    set.box.viewFor(p1.id).keep([{ path: __filename, rel: 'g.js', size: 1 }], { why: 'cut', cont: 'g1' });
    const entryId = set.outbox.view[0].id;
    const pairOfEntry = () => set.outbox.entries.find((e) => e.id === entryId).pair;
    assert.strictEqual(pairOfEntry(), oldPair, 'queued under the pairing it has now');

    const granted = A.pairing.grantFor({ id: p1.id, name: 'One', os: P.OS.ANDROID });
    assert.ok(granted && granted.token);
    const newPair = P.pairIdOfToken(granted.token);
    assert.notStrictEqual(newPair, oldPair);
    assert.strictEqual(pairOfEntry(), newPair, 'the grant moves it, not strands it');

    // The new token connects: what waited is offered, once.
    p1.client.close();
    const c2 = await rawConnect(A.port);
    clients.push(c2);
    await helloPhone(c2, { id: p1.id, name: 'One', token: granted.token });
    await waitFor(() => c2.inbox.some((m) => m.t === T.FILE_OFFER), 'the waiting file is offered');
    assert.deepStrictEqual(set.outbox.view, [], 'and the entry is settled');
  } finally {
    for (const c of clients) c.close();
    close(A);
  }
});

test('a grant on the guest moves its waiting files too', async () => {
  const A = await node('A');
  const B = await node('B');
  try {
    const settings = { files: { dragEdge: true, outboxHours: 24 } };
    const setA = new SendSet({ hub: A.hub, server: A.server, FileSend, getSettings: () => settings });
    await pair(A, B); // A dials B: A is the guest, B the host
    const oldPair = setA._pairOf(B.id);
    setA.box.viewFor(B.id).keep([{ path: __filename, rel: 'h.js', size: 1 }], { why: 'cut', cont: 'h1' });
    const entryId = setA.outbox.view[0].id;
    const pairOfEntry = () => setA.outbox.entries.find((e) => e.id === entryId).pair;
    assert.strictEqual(pairOfEntry(), oldPair);

    const granted = B.pairing.grantFor({ id: A.id, name: 'A', os: P.OS.MAC });
    assert.ok(granted && granted.token);
    assert.strictEqual(pairOfEntry(), oldPair, 'the guest has not heard the grant yet');

    assert.strictEqual(A.links.addGrant({ macId: B.id, macName: B.name, os: P.OS.MAC, address: '127.0.0.1', port: B.port, fp: B.fp, token: granted.token }), false, 'already a link');
    assert.strictEqual(pairOfEntry(), P.pairIdOfToken(granted.token), 'the guest link’s grant moves it');
  } finally {
    close(A, B);
  }
});

test('forgetting a device drops the files waiting for it', async () => {
  const A = await node('A');
  const clients = [];
  try {
    const settings = { files: { dragEdge: true, outboxHours: 24 } };
    const set = new SendSet({ hub: A.hub, server: A.server, FileSend, getSettings: () => settings });
    const p1 = await pairPhone(A, { name: 'One' });
    clients.push(p1.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await waitFor(() => set.byId.has(p1.id), 'a FileSend for One');
    set.box.viewFor(p1.id).keep([{ path: __filename, rel: 'f.js', size: 1 }], { why: 'cut', cont: 'b1' });
    assert.strictEqual(set.outbox.view.length, 1, 'a file waits for One');
    A.hub.forgetPeer(p1.id);
    assert.deepStrictEqual(set.outbox.view, [], 'Forget drops it');
    assert.strictEqual(set.outbox.last, null, 'and nothing is queued for that id again');
  } finally {
    for (const c of clients) c.close();
    close(A);
  }
});

test('Pause then Resume goes back to the same connected device', async () => {
  const A = await node('A');
  const clients = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sendset-pause-'));
  try {
    const settings = { files: { dragEdge: true, outboxHours: 24 } };
    const set = new SendSet({ hub: A.hub, server: A.server, FileSend, getSettings: () => settings });
    const p1 = await pairPhone(A, { name: 'One' });
    clients.push(p1.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await waitFor(() => set.byId.has(p1.id), 'a FileSend for One');
    assert.ok(A.hub.select(p1.id));
    const src = path.join(dir, 'two');
    fs.mkdirSync(src);
    fs.writeFileSync(path.join(src, 'a.bin'), crypto.randomBytes(1000));
    fs.writeFileSync(path.join(src, 'b.bin'), crypto.randomBytes(1000));
    const sent = set.sendBatch([src], 'send');
    assert.ok(sent && sent.batch);

    // Paused at once, before the receiver answered: the rest of the batch is kept for One.
    assert.ok(set.pause(sent.batch), 'the batch pauses');
    const entry = set.outbox.view[0];
    assert.strictEqual(entry.state, 'paused');

    assert.strictEqual(set.resume(entry.id), true);
    assert.deepStrictEqual(set.outbox.view, [], 'Resume goes back to the same pairing, not just the id');
  } finally {
    for (const c of clients) c.close();
    close(A);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

runTests(tests);

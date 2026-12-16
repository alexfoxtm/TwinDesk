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

test('each direction reads its own saved lifetime, and a grant keeps it', async () => {
  const A = await node('A');
  const B = await node('B');
  try {
    const settings = { files: { dragEdge: true, outboxHours: 24 } };
    const setA = new SendSet({ hub: A.hub, server: A.server, FileSend, getSettings: () => settings });
    const setB = new SendSet({ hub: B.hub, server: B.server, FileSend, getSettings: () => settings });
    await pair(A, B); // A dials B: A is the guest of this pairing, B its host
    const lifeA = A.links.get(B.id).pairing.lifetime; // the guest's saved record
    const lifeB = B.pairing.paired.find((x) => x.id === A.id).lifetime; // the host's saved record
    assert.ok(lifeA && lifeB, 'each saved record has a lifetime id');
    // One credential seen from both sides (the host made the token, the guest saved it): both
    // records derive the same lifetime from it, so a grant's proof has a value to join.
    assert.strictEqual(lifeA, lifeB, 'the same credential, so the same lifetime on both sides');
    assert.strictEqual(lifeA, P.pairIdOfToken(A.links.get(B.id).pairing.token), 'derived from the token, never random');
    assert.strictEqual(A.hub.sessions.get(B.id).pairId, lifeA, 'the guest session reads the saved link lifetime');
    assert.strictEqual(B.hub.sessions.get(A.id).pairId, lifeB, 'the host session reads the saved paired lifetime');
    assert.strictEqual(setA._pairOf(B.id), lifeA);
    assert.strictEqual(setB._pairOf(A.id), lifeB);

    const granted = B.pairing.grantFor({ id: A.id, name: 'A', os: P.OS.MAC });
    assert.ok(granted && granted.token);
    const rec = B.pairing.paired.find((x) => x.id === A.id);
    assert.notStrictEqual(rec.lifetime, lifeB, 'the new credential has its own lifetime');
    assert.ok(rec.oldLifetimes.includes(lifeB), 'the old credential keeps the old one');
    assert.strictEqual(B.pairing.pairIdOf(A.id), rec.lifetime, 'several lifetimes: the live credential decides which one a wait belongs to');
    assert.strictEqual(B.hub.sessions.get(A.id).pairId, lifeB, 'the live session keeps its snapshot, not the record');
    assert.strictEqual(setB._pairOf(A.id), lifeB, 'the live session decides while it is up');
  } finally {
    close(A, B);
  }
});

test('a grant while paused keeps the entry, and Resume sends it on the same connection', async () => {
  const A = await node('A');
  const clients = [];
  try {
    const settings = { files: { dragEdge: true, outboxHours: 24 } };
    const set = new SendSet({ hub: A.hub, server: A.server, FileSend, getSettings: () => settings });
    const p1 = await pairPhone(A, { name: 'One' });
    clients.push(p1.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await waitFor(() => set.byId.has(p1.id), 'a FileSend for One');
    const life = A.pairing.pairIdOf(p1.id);
    set.box.viewFor(p1.id).keep([{ path: __filename, rel: 'g.js', size: 1 }], { why: 'paused', cont: 'g1' });
    const entryId = set.outbox.view[0].id;
    assert.strictEqual(set.outbox.entries.find((e) => e.id === entryId).pair, life);

    const granted = A.pairing.grantFor({ id: p1.id, name: 'One', os: P.OS.ANDROID });
    assert.ok(granted && granted.token);
    assert.strictEqual(A.hub.sessions.get(p1.id).pairId, life, 'the live session keeps its snapshot');
    assert.strictEqual(set._pairOf(p1.id), life, 'and this connection still proves it');
    assert.strictEqual(set.resume(entryId), true);
    await waitFor(() => p1.client.inbox.some((m) => m.t === T.FILE_OFFER), 'the waiting file is offered on the same connection');
    assert.deepStrictEqual(set.outbox.view, [], 'and the entry is settled');
  } finally {
    for (const c of clients) c.close();
    close(A);
  }
});

test('two grants then Pause and reconnect still deliver', async () => {
  const A = await node('A');
  const clients = [];
  try {
    const settings = { files: { dragEdge: true, outboxHours: 24 } };
    const set = new SendSet({ hub: A.hub, server: A.server, FileSend, getSettings: () => settings });
    const p1 = await pairPhone(A, { name: 'One' });
    clients.push(p1.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await waitFor(() => set.byId.has(p1.id), 'a FileSend for One');
    const life = A.pairing.pairIdOf(p1.id);
    const lastIn = P.sha256Hex(p1.token); // the credential this welcome let in
    assert.strictEqual(A.pairing.paired.find((x) => x.id === p1.id).lastIn[life], lastIn);
    A.pairing.grantFor({ id: p1.id, name: 'One', os: P.OS.ANDROID });
    const second = A.pairing.grantFor({ id: p1.id, name: 'One', os: P.OS.ANDROID });
    set.box.viewFor(p1.id).keep([{ path: __filename, rel: 'h.js', size: 1 }], { why: 'paused', cont: 'h1' });
    const entryId = set.outbox.view[0].id;
    // The grant was lost twice; the guest still holds the lifetime and the last credential it used.
    const pl = { v: 1, of: life, h: P.pairProof(lastIn, A.id, p1.id, second.token) };

    p1.client.close();
    const c2 = await rawConnect(A.port);
    clients.push(c2);
    await helloPhone(c2, { id: p1.id, name: 'One', token: second.token, pl });
    await waitFor(() => A.hub.sessions.get(p1.id)?.connected, 'the new connection');
    assert.strictEqual(set.resume(entryId), true);
    await waitFor(() => c2.inbox.some((m) => m.t === T.FILE_OFFER), 'the waiting file is offered after the reconnect');
    assert.deepStrictEqual(set.outbox.view, [], 'and the entry is settled');
  } finally {
    for (const c of clients) c.close();
    close(A);
  }
});

test('a grant with no live session starts a new lifetime, and the old files do not go to it', async () => {
  const A = await node('A');
  const clients = [];
  try {
    const settings = { files: { dragEdge: true, outboxHours: 24 } };
    const set = new SendSet({ hub: A.hub, server: A.server, FileSend, getSettings: () => settings });
    const p1 = await pairPhone(A, { name: 'One' });
    clients.push(p1.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await waitFor(() => set.byId.has(p1.id), 'a FileSend for One');
    const life = A.pairing.pairIdOf(p1.id);
    set.box.viewFor(p1.id).keep([{ path: __filename, rel: 'i.js', size: 1 }], { why: 'cut', cont: 'i1' });
    p1.client.close();
    await waitFor(() => !A.hub.sessions.get(p1.id)?.connected, 'One gone');

    const granted = A.pairing.grantFor({ id: p1.id, name: 'One', os: P.OS.ANDROID });
    assert.ok(granted && granted.token);
    assert.notStrictEqual(A.pairing.pairIdOf(p1.id), life, 'no session proves continuity: a new lifetime');
    const c2 = await rawConnect(A.port);
    clients.push(c2);
    await helloPhone(c2, { id: p1.id, name: 'One', token: granted.token });
    await waitFor(() => A.hub.sessions.get(p1.id)?.connected, 'the new connection');
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(!c2.inbox.some((m) => m.t === T.FILE_OFFER), 'the old file is not offered');
    assert.strictEqual(set.outbox.view.length, 1, 'it stays visibly waiting');
  } finally {
    for (const c of clients) c.close();
    close(A);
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

test('Forget during a send retires the sender before the teardown writes a row back', async () => {
  const A = await node('A');
  const clients = [];
  try {
    const settings = { files: { dragEdge: true, outboxHours: 24 } };
    const set = new SendSet({ hub: A.hub, server: A.server, FileSend, getSettings: () => settings });
    const p1 = await pairPhone(A, { name: 'One' });
    clients.push(p1.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await waitFor(() => set.byId.has(p1.id), 'a FileSend for One');
    assert.ok(A.hub.select(p1.id));
    assert.ok(set.sendBatch([__filename], 'send'), 'a send is in progress');
    A.hub.forgetPeer(p1.id);
    assert.strictEqual(set.byId.get(p1.id).batches.size, 0, 'its sender is retired with the Forget');
    await waitFor(() => !A.hub.sessions.get(p1.id)?.connected, 'One gone');
    // The closing peer's own handler, as it runs when the socket is gone.
    const f = set.byId.get(p1.id);
    if (f) f.server.emit('closed');
    await new Promise((r) => setTimeout(r, 50));
    assert.deepStrictEqual(set.outbox.view, [], 'no row is recreated by the closing socket');
  } finally {
    for (const c of clients) c.close();
    close(A);
  }
});

test('a refused token clears the last device, so no more files are queued for it', async () => {
  const A = await node('A');
  const B = await node('B');
  try {
    const settings = { files: { dragEdge: true, outboxHours: 24 } };
    const setA = new SendSet({ hub: A.hub, server: A.server, FileSend, getSettings: () => settings });
    await pair(A, B); // A dials B
    assert.ok(setA.outbox.last && setA.outbox.last.id === B.id, 'B is where away files wait');
    A.links.get(B.id)._onError({ code: P.E.BAD_TOKEN });
    await waitFor(() => !A.links.get(B.id), 'the host is forgotten');
    assert.strictEqual(setA.outbox.last, null, 'nothing waits for it any more');
    assert.strictEqual(setA.send([__filename]), null, 'and no more files are queued for it');
  } finally {
    close(A, B);
  }
});

test('a late BAD_TOKEN for an older credential does not forget the newer one', async () => {
  const A = await node('A');
  const B = await node('B');
  try {
    await pair(A, B); // A dials B
    const link = A.links.get(B.id);
    const old = link.pairing.token;
    const grant = B.pairing.grantFor({ id: A.id, name: 'A', os: P.OS.MAC });
    A.links.addGrant({ ...grant, macId: B.id, macName: 'B', address: '127.0.0.1', port: B.port, fp: B.fp });
    assert.notStrictEqual(A.links.get(B.id).pairing.token, old, 'the newer credential is saved');
    link.helloToken = old; // the refusal answers the hello that carried the older one
    link._onError({ code: P.E.BAD_TOKEN });
    assert.ok(A.links.get(B.id), 'the saved, newer credential stays');
  } finally {
    close(A, B);
  }
});

test('a manual re-pair under the same id does not take the old batch’s remainder', async () => {
  const A = await node('A');
  const clients = [];
  try {
    const settings = { files: { dragEdge: true, outboxHours: 24 } };
    const set = new SendSet({ hub: A.hub, server: A.server, FileSend, getSettings: () => settings });
    const p1 = await pairPhone(A, { name: 'One' });
    clients.push(p1.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await waitFor(() => set.byId.has(p1.id), 'a FileSend for One');
    assert.ok(A.hub.select(p1.id));
    const oldLife = A.pairing.pairIdOf(p1.id);
    const sent = set.sendBatch([__filename], 'send');
    assert.ok(sent && sent.batch);
    const made = [...set.units.find((f) => f.batches.has(sent.batch)).batches.values()][0];
    assert.strictEqual(made.pair, oldLife, 'the batch captured its lifetime at creation');
    assert.ok(set.pause(sent.batch), 'the batch is paused under the old lifetime');
    const entry = set.outbox.view[0];

    const p2 = await pairPhone(A, { id: p1.id, name: 'One' }); // a manual pairing again, same id
    clients.push(p2.client);
    await helloPhone(p2.client, { id: p1.id, name: 'One', token: p2.token });
    await waitFor(() => A.hub.sessions.get(p1.id)?.pairId === A.pairing.pairIdOf(p1.id), 'the new pairing’s session');
    assert.notStrictEqual(A.pairing.pairIdOf(p1.id), oldLife);

    assert.strictEqual(set.outbox.entries.find((e) => e.id === entry.id).pair, oldLife, 'the row keeps its lifetime, not the new pairing');
    assert.strictEqual(set.resume(entry.id), false, 'Resume does not report success for another lifetime');
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(!p2.client.inbox.some((m) => m.t === T.FILE_OFFER), 'the new pairing is offered none of it');
    assert.strictEqual(set.outbox.view.length, 1, 'and the row stays visibly waiting');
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

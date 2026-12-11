// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/mesh/dropset.js on a real hub: a Drop per device, each hearing only its device and answering it,
// while another one is selected; the single `drop` API routes the pointer to the device driving us.
// Run with: node mac/mesh/test/dropset.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const P = require('../../../shared/protocol.js');
const { DropSet } = require('../dropset.js');
const { viewOf } = require('../hub.js');
const { connectionOf } = require('../../../shared/asked-send.js');
const { node, close, waitFor, pairPhone, helloPhone, rawConnect } = require('./lib/mesh.js');
const { runTests } = require('../../../windows/mesh/test/lib/run.js');

const T = P.T;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// A Drop as ../drop.js is to the set: it takes an offer and answers on its own peer.
function fakeDrop(peer) {
  const d = new EventEmitter();
  Object.assign(d, { peer, server: peer, recent: [], calls: [], offers: [] }); // server: the peer, as ../drop.js has it
  d.dragIn = { onDriven: () => d.calls.push('driven'), cancel: () => d.calls.push('drag cancel'), dragging: false };
  d.armDrag = () => d.calls.push('arm');
  d.release = async () => d.calls.push('release');
  d.cancelDrag = () => d.calls.push('cancel');
  d.expectBatch = (b) => d.calls.push('expect ' + b);
  d.backupRoutes = [];
  d.refuseBackup = false;
  d.expectBackup = (batch, dir, route) => { d.calls.push('expectBackup ' + batch + ' ' + dir); d.backupRoutes.push({ batch, dir, route }); return !d.refuseBackup; };
  d.withdrawBackup = (batch) => d.calls.push('withdrawBackup ' + batch);
  d.reveal = (i) => d.calls.push('reveal ' + d.recent[i].name);
  d.view = { receiving: [], receivingMore: 0, inBatches: [], recent: d.recent, defaultFolder: '/Downloads' };
  peer.on(`t:${T.FILE_OFFER}`, (m) => {
    d.offers.push(m.id);
    d.recent.unshift({ name: m.name, at: Date.now() });
    peer.sendToClient({ t: T.FILE_ACCEPT, id: m.id });
    d.emit('batch', { kind: 'send', files: 1 });
  });
  return d;
}

test('a file from the device that isn’t selected reaches its own Drop, and the answer goes to it', async () => {
  const A = await node('A');
  const clients = [];
  try {
    let partner = null;
    const set = new DropSet({ hub: A.hub, server: A.server, make: fakeDrop, partner: () => partner });
    const p1 = await pairPhone(A, { name: 'One' });
    const p2 = await pairPhone(A, { name: 'Two' });
    clients.push(p1.client, p2.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await helloPhone(p2.client, { id: p2.id, name: 'Two', token: p2.token });
    await waitFor(() => set.byId.has(p1.id) && set.byId.has(p2.id), 'a Drop for each');
    assert.ok(A.hub.select(p1.id));
    const batches = [];
    set.on('batch', (b) => batches.push(b));

    p2.client.send({ t: T.FILE_OFFER, id: 'f2', name: 'two.txt', size: 3, drop: 'send', batch: 'b2', count: 1 });
    const ok = await p2.client.until((m) => m.t === T.FILE_ACCEPT && m.id === 'f2');
    assert.ok(ok, 'Two hears its file taken');
    assert.deepStrictEqual(set.byId.get(p2.id).offers, ['f2']);
    assert.deepStrictEqual(set.byId.get(p1.id).offers, [], 'One’s Drop heard nothing');
    assert.ok(!p1.client.inbox.some((m) => m.t === T.FILE_ACCEPT), 'nothing went to the selected device');
    assert.deepStrictEqual(batches.map((b) => b.from), [p2.id], 'the batch says where it came from');

    // Recent is one list for every device; reveal finds the item through any Drop.
    assert.deepStrictEqual(set.view.recent.map((r) => r.name), ['two.txt']);
    set.reveal(0);
    assert.ok(set.units.some((d) => d.calls.includes('reveal two.txt')));
    set.clearRecent();
    assert.deepStrictEqual(set.byId.get(p2.id).recent, [], 'cleared for every Drop');

    // The pointer: the device driving us; a paste we asked for: the selected device.
    partner = p2.id;
    set.armDrag();
    await set.release();
    set.dragIn.onDriven();
    assert.deepStrictEqual(set.byId.get(p2.id).calls.filter((c) => !c.startsWith('reveal')), ['arm', 'release', 'driven']);
    assert.deepStrictEqual(set.byId.get(p1.id).calls.filter((c) => !c.startsWith('reveal')), []);
    set.expectBatch('paste-1');
    assert.ok(set.byId.get(p1.id).calls.includes('expect paste-1'));

    // Photo backup: registered only on the phone that asked, on its own connection. Its
    // completion is passed on exactly, once; another Drop's is not passed on at all.
    const route = (id) => { const c = connectionOf(viewOf(A.hub.sessions.get(id))); return { deviceId: id, conn: c.conn }; };
    assert.strictEqual(set.expectBackup('bk1', '/Pictures/One/Camera', route(p1.id)), true);
    assert.ok(set.byId.get(p1.id).calls.includes('expectBackup bk1 /Pictures/One/Camera'));
    assert.ok(!set.byId.get(p2.id).calls.some((c) => c.startsWith('expectBackup bk1')), 'only the asking phone registered');
    assert.strictEqual(set.expectBackup('bk2', '/Pictures/Two/Camera', { deviceId: p2.id, conn: route(p1.id).conn }), false, 'another phone’s connection is not the owner');
    assert.strictEqual(set.expectBackup('bk3', '/Pictures/One/Camera'), false, 'no unowned fallback');
    assert.ok(!set.byId.get(p2.id).calls.some((c) => c.startsWith('expectBackup bk')), 'nothing reached the other Drop');
    const backups = [];
    set.on('backup', (b) => backups.push(b));
    const done = { batch: 'bk1', ok: true, placed: ['/Pictures/One/Camera/IMG_1.jpg'] };
    set.byId.get(p2.id).emit('backup', { ...done, batch: 'bk1' });
    assert.deepStrictEqual(backups, [], 'another Drop’s completion is not passed on');
    set.byId.get(p1.id).emit('backup', done);
    assert.deepStrictEqual(backups, [done], 'the completion is passed on as it was, from its own Drop');
    set.byId.get(p1.id).emit('backup', done);
    assert.deepStrictEqual(backups, [done], 'and only once');
    set.dragIn.isDriven = () => true;
    assert.strictEqual(set.isDriven(), true, 'kvm.js sets it on the set, every Drop asks it');
  } finally {
    for (const c of clients) c.close();
    close(A);
  }
});

test('a backup registration retires on its batch stop, the phone leaving, or a new connection', async () => {
  const A = await node('A');
  const clients = [];
  try {
    const set = new DropSet({ hub: A.hub, server: A.server, make: fakeDrop });
    const p1 = await pairPhone(A, { name: 'One' });
    clients.push(p1.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await waitFor(() => set.byId.has(p1.id), 'a Drop for the phone');
    const route = () => { const c = connectionOf(viewOf(A.hub.sessions.get(p1.id))); return { deviceId: p1.id, conn: c.conn }; };
    const drop = set.byId.get(p1.id);
    const backups = [];
    set.on('backup', (b) => backups.push(b));

    // The batch stopped (whole-batch cancel or route loss): its wait retires, and the stop still goes on.
    const stops = [];
    set.on('batchStopped', (b) => stops.push(b));
    assert.strictEqual(set.expectBackup('bk1', '/Pictures/One/Camera', route()), true);
    drop.emit('batchStopped', { batch: 'bk1', kind: 'backup' });
    assert.deepStrictEqual(stops.map((b) => [b.batch, b.from]), [['bk1', p1.id]], 'the stop is passed on with its device');
    drop.emit('backup', { batch: 'bk1', ok: true, placed: ['/Pictures/One/Camera/IMG_1.jpg'] });
    assert.deepStrictEqual(backups, [], 'a stopped batch is not passed on');

    // The phone leaves: its registration retires.
    const old = route();
    assert.strictEqual(set.expectBackup('bk2', '/Pictures/One/Camera', old), true);
    p1.client.close();
    await waitFor(() => !A.hub.sessions.get(p1.id)?.connected, 'the phone to leave');
    drop.emit('backup', { batch: 'bk2', ok: true, placed: ['/Pictures/One/Camera/IMG_2.jpg'] });
    assert.deepStrictEqual(backups, [], 'a registration is not passed on after its phone left');

    // The same phone comes back on a new connection: the old one is no longer the owner.
    const c = await rawConnect(A.port);
    clients.push(c);
    await helloPhone(c, { id: p1.id, name: 'One', token: p1.token });
    await waitFor(() => A.hub.sessions.get(p1.id)?.connected, 'the phone back');
    assert.strictEqual(set.expectBackup('bk3', '/Pictures/One/Camera', old), false, 'an old connection is not the owner');
    assert.strictEqual(set.expectBackup('bk4', '/Pictures/One/Camera', route()), true);
    drop.emit('backup', { batch: 'bk4', ok: true, placed: ['/Pictures/One/Camera/IMG_4.jpg'] });
    assert.deepStrictEqual(backups.map((b) => b.batch), ['bk4'], 'the live connection’s batch is passed on');
  } finally {
    for (const c of clients) c.close();
    close(A);
  }
});

test('a child that refuses the batch leaves no registration in the facade', async () => {
  const A = await node('A');
  const clients = [];
  try {
    const set = new DropSet({ hub: A.hub, server: A.server, make: fakeDrop });
    const p1 = await pairPhone(A, { name: 'One' });
    clients.push(p1.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await waitFor(() => set.byId.has(p1.id), 'a Drop for the phone');
    const conn = connectionOf(viewOf(A.hub.sessions.get(p1.id)));
    const route = { deviceId: p1.id, conn: conn.conn };
    const drop = set.byId.get(p1.id);
    drop.refuseBackup = true;
    assert.strictEqual(set.expectBackup('bk1', '/Pictures/One/Camera', route), false, 'the child’s refusal is honoured');
    assert.strictEqual(set.backups.has('bk1'), false, 'nothing is registered in the facade');
    assert.deepStrictEqual(drop.backupRoutes.map((r) => [r.batch, r.route]), [['bk1', { deviceId: p1.id, conn: route.conn }]], 'the child receives the route');
  } finally {
    for (const c of clients) c.close();
    close(A);
  }
});

test('withdrawing a batch retires it in the facade and in its Drop', async () => {
  const A = await node('A');
  const clients = [];
  try {
    const set = new DropSet({ hub: A.hub, server: A.server, make: fakeDrop });
    const p1 = await pairPhone(A, { name: 'One' });
    clients.push(p1.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await waitFor(() => set.byId.has(p1.id), 'a Drop for the phone');
    const conn = connectionOf(viewOf(A.hub.sessions.get(p1.id)));
    const route = { deviceId: p1.id, conn: conn.conn };
    const drop = set.byId.get(p1.id);
    const backups = [];
    set.on('backup', (b) => backups.push(b));
    assert.strictEqual(set.expectBackup('bk1', '/Pictures/One/Camera', route), true);
    set.withdrawBackup('bk1');
    assert.strictEqual(set.backups.has('bk1'), false, 'the facade registration is gone');
    assert.ok(drop.calls.includes('withdrawBackup bk1'), 'the Drop is told too');
    drop.emit('backup', { batch: 'bk1', ok: true, placed: ['/Pictures/One/Camera/IMG_1.jpg'] });
    assert.deepStrictEqual(backups, [], 'a late completion is not passed on');
  } finally {
    for (const c of clients) c.close();
    close(A);
  }
});

test('the no-argument form retires only the facade’s own registrations, each on its own Drop', async () => {
  const A = await node('A');
  const clients = [];
  try {
    const set = new DropSet({ hub: A.hub, server: A.server, make: fakeDrop });
    const p1 = await pairPhone(A, { name: 'One' });
    const p2 = await pairPhone(A, { name: 'Two' });
    clients.push(p1.client, p2.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await helloPhone(p2.client, { id: p2.id, name: 'Two', token: p2.token });
    await waitFor(() => set.byId.has(p1.id) && set.byId.has(p2.id), 'a Drop for each');
    const route = (id) => { const c = connectionOf(viewOf(A.hub.sessions.get(id))); return { deviceId: id, conn: c.conn }; };
    const d1 = set.byId.get(p1.id);
    const d2 = set.byId.get(p2.id);
    assert.strictEqual(set.expectBackup('bk1', '/Pictures/One/Camera', route(p1.id)), true);
    assert.strictEqual(set.expectBackup('bk2', '/Pictures/Two/Camera', route(p2.id)), true);
    d2.expectBackup('child-only', '/Pictures/Two/Camera'); // made by the child, not the facade
    set.withdrawBackup();
    assert.strictEqual(set.backups.size, 0, 'every facade registration is retired');
    assert.ok(d1.calls.includes('withdrawBackup bk1'), 'the first Drop is told for its own batch');
    assert.ok(d2.calls.includes('withdrawBackup bk2'), 'the second Drop for its own');
    assert.ok(!d2.calls.includes('withdrawBackup child-only'), 'a child’s own registration is left alone');
  } finally {
    for (const c of clients) c.close();
    close(A);
  }
});

test('a phone leaving withdraws its Drop’s registration', async () => {
  const A = await node('A');
  const clients = [];
  try {
    const set = new DropSet({ hub: A.hub, server: A.server, make: fakeDrop });
    const p1 = await pairPhone(A, { name: 'One' });
    clients.push(p1.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await waitFor(() => set.byId.has(p1.id), 'a Drop for the phone');
    const conn = connectionOf(viewOf(A.hub.sessions.get(p1.id)));
    const route = { deviceId: p1.id, conn: conn.conn };
    const drop = set.byId.get(p1.id);
    assert.strictEqual(set.expectBackup('bk1', '/Pictures/One/Camera', route), true);
    p1.client.close();
    await waitFor(() => !set.backups.has('bk1'), 'the registration retires');
    assert.ok(drop.calls.includes('withdrawBackup bk1'), 'and its Drop is withdrawn');
  } finally {
    for (const c of clients) c.close();
    close(A);
  }
});

test('a real Drop behind the facade takes the batch and loses it on withdrawal', async () => {
  const A = await node('A');
  const clients = [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dropset-real-'));
  try {
    const load = Module._load;
    Module._load = function (id, ...args) {
      if (id === 'electron') return { shell: { showItemInFolder() {} }, screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) } };
      return load.call(this, id, ...args);
    };
    const { Drop } = require('../../drop.js');
    Module._load = load;
    const set = new DropSet({
      hub: A.hub, server: A.server,
      make: (peer) => new Drop({
        server: peer,
        helper: Object.assign(new EventEmitter(), { request: async () => ({}), send() {} }),
        displays: { target: () => null },
        getSettings: () => ({ files: { acceptDrops: true, folder: tmp } }),
      }),
    });
    const p1 = await pairPhone(A, { name: 'One' });
    clients.push(p1.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await waitFor(() => set.byId.has(p1.id), 'a Drop for the phone');
    const conn = connectionOf(viewOf(A.hub.sessions.get(p1.id)));
    const route = { deviceId: p1.id, conn: conn.conn };
    const drop = set.byId.get(p1.id);
    const album = path.join(tmp, 'Pictures', 'One', 'Camera');
    const done = [];
    set.on('backup', (b) => done.push(b));

    // Positive: the file lands through the real Drop, and one completion comes back.
    assert.strictEqual(set.expectBackup('bk1', album, route), true);
    const data = Buffer.from('mesh backup');
    p1.client.send({ t: T.FILE_OFFER, id: 'bk1', name: 'IMG_1.jpg', size: data.length, drop: 'backup', batch: 'bk1', count: 1 });
    await p1.client.until((m) => m.t === T.FILE_ACCEPT && m.id === 'bk1');
    p1.client.send({ t: T.FILE_CHUNK, id: 'bk1', seq: 0, data: data.toString('base64') });
    p1.client.send({ t: T.FILE_END, id: 'bk1', sha256: require('crypto').createHash('sha256').update(data).digest('hex') });
    await waitFor(() => done.length, 'the completion');
    assert.strictEqual(done[0].batch, 'bk1');
    assert.deepStrictEqual(done[0].placed, [path.join(album, 'IMG_1.jpg')]);
    assert.ok(fs.readFileSync(done[0].placed[0]).equals(data), 'the bytes landed');

    // Withdrawn: the facade and the child both let it go, and a late offer is refused.
    assert.strictEqual(set.expectBackup('bk2', album, route), true);
    assert.ok(drop.expected.has('bk2'), 'the child holds it');
    set.withdrawBackup('bk2');
    assert.strictEqual(set.backups.has('bk2'), false, 'the facade entry is gone');
    assert.strictEqual(drop.expected.has('bk2'), false, 'the child’s is gone too');
    p1.client.send({ t: T.FILE_OFFER, id: 'bk2', name: 'IMG_2.jpg', size: 4, drop: 'backup', batch: 'bk2', count: 1 });
    const refused = await p1.client.until((m) => m.t === T.FILE_REFUSE && m.id === 'bk2');
    assert.ok(refused, 'the late offer is refused');
    assert.strictEqual(refused.why, 'not_allowed');
    assert.deepStrictEqual(done.map((b) => b.batch), ['bk1'], 'no second completion');
  } finally {
    for (const c of clients) c.close();
    close(A);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

runTests(tests);

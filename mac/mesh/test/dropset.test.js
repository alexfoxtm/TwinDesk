// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/mesh/dropset.js on a real hub: a Drop per device, each hearing only its device and answering it,
// while another one is selected; the single `drop` API routes the pointer to the device driving us.
// Run with: node mac/mesh/test/dropset.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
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
  d.expectBackup = (batch, dir) => d.calls.push('expectBackup ' + batch + ' ' + dir);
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

runTests(tests);

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/filedrop-mesh.js: a FileDrop per device, one outbox for them all (each entry for its own
// device), and the single fileDrop API: Send files to the selected device, a drag to the one crossed to.
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { FileDropSet, MeshOutbox } = require('../filedrop-mesh.js');

function fakeHub(ids) {
  const hub = new EventEmitter();
  const connected = new Set(ids);
  hub.selectedId = ids[0];
  hub.sessions = { get: (id) => (['A', 'B', 'C'].includes(id) ? { connected: connected.has(id), displayName: () => 'PC-' + id } : null) };
  hub._connectedIds = () => [...connected];
  hub.scoped = (id) => ({ id });
  hub.connect = (id) => { connected.add(id); hub.emit('peerAdded', id); };
  hub.leave = (id) => connected.delete(id);
  return hub;
}

// A FileDrop as the set uses it: what it was asked to send, its outbox as given.
class FakeDrop {
  constructor({ link, outbox }) {
    Object.assign(this, { link, outbox, sent: [], batches: new Map(), calls: [], last: null });
    this.outbox.on('change', () => {});
  }
  send(paths) { return this.outbox.add(paths); }
  sendBatch(paths, kind) { this.sent.push([kind, paths.join()]); return { files: paths.length }; }
  sendList(list, kind, batch, o) { this.sent.push([kind, list.map((f) => f.path).join(), o.cont]); return { files: list.length }; }
  prepareDrag(paths) { this.calls.push('prepare'); return { drag: 'd', paths }; }
  beginDrag() { this.calls.push('begin'); }
  cancelRelease() { this.calls.push('cancelRelease'); }
  pause(batch) { this.calls.push('pause ' + batch); return true; }
  cancel() { this.calls.push('cancel'); }
  view() { return { current: this.sending ? { name: this.sending } : null, batch: null, queued: this.sent.length }; }
  plan(paths) { return { items: paths }; }
}

const tick = () => new Promise((r) => setImmediate(r));

(async () => {
  const hub = fakeHub(['A', 'B']);
  const set = new FileDropSet({ hub, FileDrop: FakeDrop, settings: { files: { outboxHours: 24 } }, make: (link, id, outbox) => new FakeDrop({ link, outbox }) });
  await tick();
  const A = set.byId.get('A');
  const B = set.byId.get('B');
  assert.strictEqual(A.link.id, 'A', 'each on its own scoped link');
  assert.deepStrictEqual(A.peer(), { id: 'A', name: 'PC-A' }, 'whom its batches are for');

  // Send files: the selected device, now.
  assert.strictEqual(set.send(['/x/a.txt']), 'sent');
  assert.deepStrictEqual(A.sent, [['send', '/x/a.txt']]);
  assert.deepStrictEqual(B.sent, []);

  // A paused batch of B's is kept for B; resumed while A is selected, it goes to B, not A.
  B.outbox.keep([{ path: __filename, rel: 'f.js', size: 1 }], { why: 'paused', cont: 'b1', name: 'f.js' });
  const kept = set.outbox.view[0];
  assert.strictEqual(kept.peerName, 'PC-B');
  assert.ok(set.resume(kept.id));
  assert.deepStrictEqual(B.sent, [['send', __filename, 'b1']], 'B gets the rest, with cont');
  assert.strictEqual(A.sent.length, 1);

  // Keep files to send off is Off: an explicit Resume goes to the paused entry's own connected
  // device, never the selected one, and is refused when that device is not connected.
  {
    const hub2 = fakeHub(['A', 'B']);
    hub2.selectedId = 'B';
    const set2 = new FileDropSet({ hub: hub2, FileDrop: FakeDrop, settings: { files: { outboxHours: 0 } }, make: (link, id, outbox) => new FakeDrop({ link, outbox }) });
    await tick();
    const A2 = set2.byId.get('A');
    const B2 = set2.byId.get('B');

    // A owns the paused row, both are connected, B is selected: it still goes to A.
    const own = A2.outbox.keep([{ path: __filename, rel: 'own.js', size: 1 }], { why: 'paused', cont: 'a1', name: 'own.js' });
    assert.ok(own);
    assert.strictEqual(set2.resume(own), true);
    assert.deepStrictEqual(A2.sent, [['send', __filename, 'a1']], 'its own device gets it');
    assert.deepStrictEqual(B2.sent, [], 'the selected device never does');
    assert.deepStrictEqual(set2.outbox.view, []);

    // Its device gone: refused, kept paused, and still nothing to B.
    hub2.leave('A');
    // A deterministic clock that moves on between the keep and the refused Resume, so a refusal that
    // restarted the row's at would be caught (with the real clock both could fall in one millisecond).
    let t = 1e12;
    set2.outbox.now = () => t;
    const gone = A2.outbox.keep([{ path: __filename, rel: 'gone.js', size: 1 }], { why: 'paused', cont: 'a2', name: 'gone.js' });
    assert.ok(gone);
    const paused = set2.outbox.view.find((e) => e.id === gone);
    assert.ok(paused);
    t += 1;
    assert.strictEqual(set2.resume(gone), false);
    assert.deepStrictEqual(B2.sent, []);
    assert.deepStrictEqual(set2.outbox.view.map((e) => [e.state, e.peerName, e.at, e.name]), [['paused', 'PC-A', paused.at, 'gone.js']], 'refused: still paused with its original at and name');
  }

  // Cut off while C was away: kept for C, sent when C comes, through C's own FileDrop.
  set.outbox.keep([{ path: __filename, rel: 'f.js', size: 1 }], { why: 'cut', cont: 'c1', name: 'f.js', peer: { id: 'C', name: 'PC-C' } });
  hub.connect('C');
  await tick();
  const C = set.byId.get('C');
  assert.deepStrictEqual(C.sent, [['send', __filename, 'c1']], 'C gets what waited for it');
  assert.deepStrictEqual(set.outbox.view, []);

  // A drag: the device kvm.js selected before prepareDrag; going home cancels that one.
  hub.selectedId = 'B';
  assert.ok(set.prepareDrag(['/x']));
  set.beginDrag({});
  hub.selectedId = 'A';
  set.cancelRelease();
  assert.deepStrictEqual(B.calls, ['prepare', 'begin', 'cancelRelease']);
  assert.ok(!A.calls.includes('cancelRelease'));

  // Pause: the device sending that batch.
  C.batches.set('cb', {});
  assert.ok(set.pause('cb'));
  assert.ok(C.calls.includes('pause cb') && !A.calls.some((c) => c.startsWith('pause')));

  // The Files page: the selected device's send first, else any; the newest result of any.
  B.sending = 'big.iso';
  assert.strictEqual(set.view().current.name, 'big.iso', 'B sends, A (selected) doesn’t');
  A.sending = 'note.txt';
  assert.strictEqual(set.view().current.name, 'note.txt', 'the selected device’s first');
  A.last = { text: 'old', at: 1 };
  C.last = { text: 'new', at: 2 };
  assert.strictEqual(set.view().last.text, 'new');
  set.last = null;
  assert.strictEqual(set.last, null);

  // Nothing selected and nobody connected: Send files waits for the device last connected.
  hub.selectedId = null;
  for (const id of ['A', 'B', 'C']) hub.leave(id);
  assert.strictEqual(set.send([__filename]), 'queued');
  assert.strictEqual(set.outbox.view[0].peerName, set.outbox.last.name);
  assert.strictEqual(set.plan(['p']).items[0], 'p', 'plan() needs no device');

  // A batch's progress says the device it goes to.
  const prog = [];
  set.onBatchProgress = (b) => prog.push(b.to);
  B.onBatchProgress({ sent: 1 });
  assert.deepStrictEqual(prog, ['B']);

  // An entry belongs to one device AND one pairing lifetime. A new pairing that takes the same
  // device id gets none of the old one's files; its own pairing still gets them, once, also after
  // a restart; and Forget takes them out of the saved list.
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mesh-outbox-'));
    const waiting = path.join(dir, 'waiting.txt');
    fs.writeFileSync(waiting, 'waiting');
    const outFile = path.join(dir, 'outbox.json');
    const sessions = new Map();
    const sentTo = [];
    const hub = {
      selectedId: 'A',
      sessions: { get: (id) => sessions.get(id) || null },
      _connectedIds: () => [...sessions.keys()].filter((id) => sessions.get(id).connected),
    };
    const senderOf = (id) => ({
      sendBatch: (paths) => { sentTo.push([id, paths.join()]); return { files: paths.length }; },
      sendList: (list) => { sentTo.push([id, list.map((f) => f.path).join()]); return { files: list.length }; },
    });
    const open = () => new MeshOutbox({ hub, file: outFile, hours: () => 24, senderOf });
    const connect = (id, pair) => sessions.set(id, { connected: true, pairId: pair, displayName: () => 'PC-' + id });
    const queue = (box, id, rel) => box.viewFor(id).keep([{ path: waiting, rel, size: 1 }], { why: 'cut', cont: 'b1' });

    connect('A', 'pair-a');
    let box = open();
    queue(box, 'A', 'a.txt');
    assert.deepStrictEqual(box.outbox.view.map((e) => [e.state, e.peerName]), [['waiting', 'PC-A']]);

    // A new pairing takes A's id: it is offered nothing of the old pairing's file.
    connect('A', 'pair-b');
    box.connected('A');
    assert.deepStrictEqual(sentTo, [], 'a re-paired id is not offered the old pairing’s file');
    assert.strictEqual(box.outbox.view.length, 1, 'the entry waits for its own pairing');

    // The same pairing reconnects: it goes, exactly once.
    connect('A', 'pair-a');
    box.connected('A');
    assert.deepStrictEqual(sentTo, [['A', waiting]], 'its own pairing gets it');
    box.connected('A');
    assert.strictEqual(sentTo.length, 1, 'and not again');
    assert.deepStrictEqual(box.outbox.view, []);

    // A restart keeps it, and the same pairing still gets it exactly once.
    sentTo.length = 0;
    queue(box, 'A', 'restart.txt');
    box = open(); // a new outbox reads the same file
    assert.strictEqual(box.outbox.view.length, 1, 'a restart keeps it');
    connect('A', 'pair-a');
    box.connected('A');
    box.connected('A');
    assert.deepStrictEqual(sentTo, [['A', waiting]], 'one delivery after a restart');

    // Forget drops its entries and its last device, from the saved file too.
    queue(box, 'A', 'forget.txt');
    box.forgetDevice('A');
    assert.deepStrictEqual(box.outbox.view, []);
    assert.strictEqual(box.outbox.last, null);
    assert.strictEqual(fs.existsSync(outFile), false, 'no path of the forgotten device stays saved');

    // An entry an older version saved names no pairing: it is kept and shown, and never sent to a
    // pairing it cannot be proven to belong to.
    fs.writeFileSync(outFile, JSON.stringify({ entries: [{ id: 'legacy', state: 'waiting', paths: [waiting], name: 'waiting.txt', peer: 'A', peerName: 'PC-A', at: Date.now() }] }));
    box = open();
    sentTo.length = 0;
    assert.strictEqual(box.outbox.view.length, 1, 'the older entry is not silently dropped');
    connect('A', 'pair-a');
    box.connected('A');
    assert.deepStrictEqual(sentTo, [], 'no pairing proof, so nothing goes');
    assert.strictEqual(box.outbox.view.length, 1, 'it waits for a Remove');

    fs.rmSync(dir, { recursive: true, force: true });
  }

  // A destination saved without a pairing is proven by the pairing store before it is queued: it
  // goes to that pairing, or it is refused at once instead of waiting forever.
  {
    const sessions = new Map();
    const sentTo = [];
    const hub = {
      selectedId: null,
      sessions: { get: (id) => sessions.get(id) || null },
      _connectedIds: () => [...sessions.keys()].filter((id) => sessions.get(id).connected),
    };
    const senderOf = (id) => ({
      sendBatch: (paths) => { sentTo.push([id, paths.join()]); return { files: paths.length }; },
      sendList: (list) => { sentTo.push([id, list.map((f) => f.path).join()]); return { files: list.length }; },
    });
    const box = new MeshOutbox({ hub, hours: () => 24, senderOf, pairOf: (id) => (id === 'A' ? 'pair-a' : '') });
    // A `last` record from an older version: the device, no pairing lifetime.
    box.outbox.last = { id: 'A', name: 'PC-A' };
    assert.strictEqual(box.viewFor('A').add([__filename]), 'queued');
    assert.strictEqual(box.outbox.entries[0].pair, 'pair-a', 'the store proves the pairing now');
    sessions.set('A', { connected: true, pairId: 'pair-a', displayName: () => 'PC-A' });
    box.connected('A');
    assert.deepStrictEqual(sentTo, [['A', __filename]], 'and it is delivered to that pairing');

    // The store says it is not paired: nothing is queued that could never be sent.
    box.outbox.last = { id: 'B', name: 'PC-B' };
    assert.strictEqual(box.viewFor('B').add([__filename]), null, 'an unproven destination is refused');
    assert.deepStrictEqual(box.outbox.view, [], 'and no entry waits for it');
  }

  console.log('filedrop-mesh: ok');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

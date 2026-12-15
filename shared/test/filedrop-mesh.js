// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/filedrop-mesh.js: a FileDrop per device, one outbox for them all (each entry for its own
// device), and the single fileDrop API: Send files to the selected device, a drag to the one crossed to.
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { FileDropSet } = require('../filedrop-mesh.js');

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

  console.log('filedrop-mesh: ok');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

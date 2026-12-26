// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// MeshOutbox keeps each transfer with its original device across selection and connection changes.
'use strict';

const assert = require('assert');
const { MeshOutbox } = require('../filedrop-mesh.js');

function fixture(hours) {
  const connected = new Set(['A', 'B']);
  const hub = {
    selectedId: 'A',
    sessions: { get: (id) => ({ connected: connected.has(id), displayName: () => 'PC-' + id }) },
    _connectedIds: () => [...connected],
  };
  const sent = { A: [], B: [], C: [] };
  const box = new MeshOutbox({ hub, hours: () => hours, senderOf: (id) => ({
    sendBatch(paths, kind) { return sent[id].push([kind, paths.join()]); },
    sendList(list, kind, batch, o) { return sent[id].push([kind, list.map((f) => f.path).join(), o.cont]); },
  }) });
  return { hub, connected, sent, box };
}

{
  const { hub, connected, sent, box } = fixture(24);
  assert.strictEqual(box.outbox.add(['/x/a.txt']), 'sent');
  assert.deepStrictEqual(sent.A, [['send', '/x/a.txt']]);
  assert.deepStrictEqual(sent.B, []);

  // Resume B's batch while A is selected.
  box.viewFor('B').keep([{ path: __filename, rel: 'f.js', size: 1 }], { why: 'paused', cont: 'b1', name: 'f.js' });
  const kept = box.outbox.view[0];
  assert.strictEqual(kept.peerName, 'PC-B');
  assert.ok(box.resume(kept.id));
  assert.deepStrictEqual(sent.B, [['send', __filename, 'b1']]);
  assert.strictEqual(sent.A.length, 1);

  // A cut-off batch goes to C on reconnect. An offline send remembers C.
  const c = box.viewFor('C');
  c.keep([{ path: __filename, rel: 'f.js', size: 1 }], { why: 'cut', cont: 'c1', name: 'f.js' });
  connected.add('C');
  c.connected();
  assert.deepStrictEqual(sent.C, [['send', __filename, 'c1']]);
  assert.deepStrictEqual(box.outbox.view, []);
  hub.selectedId = null;
  connected.clear();
  assert.strictEqual(box.outbox.add([__filename]), 'queued');
  assert.strictEqual(box.outbox.view[0].peerName, 'PC-C');
}

// With automatic retention off, explicit Resume still requires the original device.
{
  const { hub, connected, sent, box } = fixture(0);
  hub.selectedId = 'B';
  const a = box.viewFor('A');
  // A owns the paused row, both are connected, B is selected: it still goes to A.
  const own = a.keep([{ path: __filename, rel: 'own.js', size: 1 }], { why: 'paused', cont: 'a1', name: 'own.js' });
  assert.ok(own);
  assert.strictEqual(box.resume(own), true);
  assert.deepStrictEqual(sent.A, [['send', __filename, 'a1']], 'its own device gets it');
  assert.deepStrictEqual(sent.B, [], 'the selected device never does');
  assert.deepStrictEqual(box.outbox.view, []);

  // Its device gone: refused, kept paused, and still nothing to B.
  connected.delete('A');
  // A deterministic clock that moves on between the keep and the refused Resume, so a refusal that
  // restarted the row's at would be caught (with the real clock both could fall in one millisecond).
  let t = 1e12;
  box.outbox.now = () => t;
  const gone = a.keep([{ path: __filename, rel: 'gone.js', size: 1 }], { why: 'paused', cont: 'a2', name: 'gone.js' });
  assert.ok(gone);
  const paused = box.outbox.view.find((e) => e.id === gone);
  assert.ok(paused);
  t += 1;
  assert.strictEqual(box.resume(gone), false);
  assert.deepStrictEqual(sent.B, []);
  assert.deepStrictEqual(box.outbox.view.map((e) => [e.state, e.peerName, e.at, e.name]), [['paused', 'PC-A', paused.at, 'gone.js']], 'refused: still paused with its original at and name');
}

console.log('filedrop-mesh: ok');

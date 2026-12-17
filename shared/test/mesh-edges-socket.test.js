// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/mesh-edges.js: its two bus listeners (mesh.edges, mesh.cell) run a message stamped with a
// socket only while that socket is still the session's live outbound one (bus.replySocket). A
// message with no ws (inject) runs as before; a bus without replySocket drops a carried ws.
// Run: node shared/test/mesh-edges-socket.test.js
'use strict';

const assert = require('assert');
const { meshEdges } = require('../mesh-edges.js');

const TYPE = 'mesh.edges';
const CELL = 'mesh.cell';

// A MeshEdges on a bus that keeps its listeners, with replySocket only when `reply` is given.
// _heard/_cell are replaced by recorders, so a run is visible without a real message.
function make(reply) {
  const handlers = new Map();
  const asked = [];
  const bus = {
    on: (t, fn) => { if (!handlers.has(t)) handlers.set(t, []); handlers.get(t).push(fn); },
    onPeer: () => {},
    connectedIds: () => [],
  };
  if (reply) bus.replySocket = (id) => { asked.push(id); return reply(id); };
  const e = meshEdges({
    bus,
    mesh: { peers: () => [], known: () => [] },
    selfId: 'A',
    consent: { get: () => false, set: () => {}, selectedId: () => '' },
    features: [{ key: 'clipboard', dirs: { out: true, in: true } }],
    names: (id) => id,
    os: () => 'mac',
    connected: () => false,
  });
  const calls = [];
  e._heard = (m, from) => calls.push(`heard:${from}`);
  e._cell = (m, from) => calls.push(`cell:${from}`);
  const fire = (t, ws) => {
    const n = calls.length;
    for (const fn of handlers.get(t) || []) fn({ t }, 'B', undefined, ws);
    return calls.length - n;
  };
  return { fire, asked };
}

const live = { sock: 'live' };
const other = { sock: 'other' };

for (const t of [TYPE, CELL]) {
  // replySocket names this socket as the live one: handled, and asked about the sender.
  let x = make((id) => (id === 'B' ? live : null));
  assert.strictEqual(x.fire(t, live), 1, `${t}: the live socket is handled`);
  assert.deepStrictEqual(x.asked, ['B'], `${t}: replySocket is asked about the sender`);

  // No ws at all (inject): handled as before.
  x = make((id) => (id === 'B' ? live : null));
  assert.strictEqual(x.fire(t, undefined), 1, `${t}: a missing ws is handled`);

  // A carried ws that is not the live one: dropped.
  x = make((id) => (id === 'B' ? live : null));
  assert.strictEqual(x.fire(t, other), 0, `${t}: a replaced socket is dropped`);

  // replySocket says there is no live socket: a carried ws is dropped, never accepted.
  x = make(() => null);
  assert.strictEqual(x.fire(t, other), 0, `${t}: no live socket drops a carried ws`);

  // A bus without replySocket: a carried ws is dropped, a missing ws still runs.
  x = make();
  assert.strictEqual(x.fire(t, other), 0, `${t}: no replySocket drops a carried ws`);
  assert.strictEqual(x.fire(t, undefined), 1, `${t}: no replySocket still handles a missing ws`);
}

console.log('mesh-edges-socket: ok');

// TwinDesk — GPL-3.0, see LICENSE.
// Measure the production TURN media path up to TCP write, without network or codec noise.
'use strict';
const assert = require('node:assert/strict');
const { Turn } = require('../../shared/turn.js');

const turn = new Turn({ allocationsOnly: true });
const from = { address: '127.0.0.1', port: 40000 };
const packets = Array.from({ length: 4 }, (_, i) => Buffer.alloc(1197 + i, 42));
let bytes = 0;
const sock = { writableLength: 0, write(frame) { bytes += frame.length; } };
const client = { peers: new Map([['127.0.0.1:40000', 0x4000]]), sock };
turn.conns.add({ relay: { address: () => from }, sock: {} });

function run(n) {
  for (let i = 0; i < n; i++) turn._fromPeer(client, packets[i % 4], from);
}
for (const queued of [0, 65537]) {
  sock.writableLength = queued;
  run(5000);
  bytes = client.dropped = 0;
  const samples = [];
  for (let i = 0; i < 7; i++) {
    const start = process.hrtime.bigint();
    run(20000);
    samples.push(Number(process.hrtime.bigint() - start) / 20000);
  }
  assert.equal(bytes, queued ? 0 : 140000 * 1204);
  assert.equal(client.dropped, queued ? 140000 : 0);
  console.log({ queued, medianNsPerPacket: Math.round(samples.sort((a, b) => a - b)[3]), bytes, dropped: client.dropped });
}

// Optional --expose-gc: backing storage growth during a burst, not retained RSS.
if (global.gc) {
  sock.writableLength = 65537;
  global.gc();
  const before = process.memoryUsage().arrayBuffers;
  run(1000);
  console.log({ stalledPackets: 1000, arrayBufferDelta: process.memoryUsage().arrayBuffers - before });
}

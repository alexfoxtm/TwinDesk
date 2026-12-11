// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Mac Mesh microphone routing across three real loopback nodes.
// Run: node shared/test/hub-audio-route.test.js
'use strict';

const assert = require('assert');
const { node, close, waitFor, pair, linked } = require('../../mac/mesh/test/lib/mesh.js');

async function main() {
  const A = await node('A');
  const B = await node('B');
  const C = await node('C');
  const N = { A, B, C };
  const TRIANGLE = [['A', 'B'], ['A', 'C'], ['B', 'C']];
  try {
    for (const [x, y] of TRIANGLE) await pair(N[x], N[y]);
    await waitFor(() => TRIANGLE.every(([x, y]) => linked(N[x], N[y])), 'triangle linked');

    const route = A.hub.audioRoute();
    A.hub.select(C.id);
    route.refresh();
    assert.strictEqual(route.targetId, C.id);

    // The microphone follows the input peer until its current live route is released.
    A.hub.setInputPeer(B.id);
    assert.strictEqual(route.targetId, B.id, 'the input peer, not the selection (C)');
    A.hub.setAudioSticky('mic', B.id);
    A.hub.setInputPeer(C.id);
    assert.strictEqual(route.targetId, B.id, 'a live microphone stays');
    A.hub.setAudioSticky('mic', null);
    assert.strictEqual(route.targetId, C.id, 'then the new input peer');
    A.hub.select(B.id);
    assert.strictEqual(route.targetId, C.id, 'a new selection doesn’t move it');
    A.hub.setInputPeer(null);
    assert.strictEqual(route.targetId, B.id, 'no input peer: the selection');
    console.log('passed: the microphone follows the input peer');
  } finally {
    close(A, B, C);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

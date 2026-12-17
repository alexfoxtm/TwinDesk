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

    // Follow (audio.micFollow): a live microphone moves with the input peer; the device it leaves
    // hears 'mic-leave' first, while the route still goes there, then the route moves once.
    const order = [];
    const onLeave = (id) => order.push('leave ' + (id === B.id ? 'B' : id) + ' at ' + (route.targetId === B.id ? 'B' : route.targetId));
    const onClosed = () => order.push('closed');
    A.hub.on('mic-leave', onLeave);
    route.on('closed', onClosed);
    A.hub.setInputPeer(B.id);
    A.hub.setAudioSticky('mic', B.id);
    A.hub.setInputPeer(C.id, true);
    assert.strictEqual(route.targetId, C.id, 'follow: the live microphone goes with the input peer');
    assert.deepStrictEqual(order, ['leave B at B', 'closed']);
    A.hub.setAudioSticky('mic', C.id);
    order.length = 0;
    A.hub.setInputPeer(C.id, true);
    assert.deepStrictEqual(order, [], 'same input peer: nothing happens');
    A.hub.setInputPeer(null, true);
    assert.strictEqual(route.targetId, C.id, 'follow, but no input peer: a live microphone stays');
    assert.deepStrictEqual(order, []);
    A.hub.setInputPeer(B.id, false);
    assert.strictEqual(route.targetId, C.id, 'follow off: a live microphone stays');
    assert.deepStrictEqual(order, []);
    A.hub.setInputPeer(B.id, true);
    assert.strictEqual(route.targetId, B.id, 'turned on while live: it moves now');
    assert.deepStrictEqual(order, ['leave ' + C.id + ' at ' + C.id, 'closed']);
    A.hub.off('mic-leave', onLeave);
    route.off('closed', onClosed);
    A.hub.setAudioSticky('mic', null);
    console.log('passed: a live microphone follows the input peer when follow is on');
  } finally {
    close(A, B, C);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

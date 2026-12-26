// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A drag message counts only from the connection that is still live: a replaced socket's
// late drag.start or drag.cancel must not touch the drag this session has now, while the
// live session's own messages still apply (also on its promoted socket).
// Synthetic contexts, a stub server and helper: no device, drag or file.
// Run: node mac/test/dragin-replaced-socket.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const P = require('../../shared/protocol.js');
const { DragIn } = require('../dragin.js');

const T = P.T;
const socket = () => ({ readyState: 1, OPEN: 1 });
const context = (name, deviceId) => ({ name, deviceId, authed: true, ws: socket() });

function fixture() {
  const server = Object.assign(new EventEmitter(), {
    current: null,
    sent: [],
    sendToClient(m) { this.sent.push(m); return true; },
  });
  const helper = Object.assign(new EventEmitter(), {
    requests: [],
    request(name, args) { this.requests.push({ name, args }); return Promise.resolve({}); },
    send() {},
  });
  const dragIn = new DragIn({
    server,
    helper,
    getSettings: () => ({ files: { dragEdge: true, acceptDrops: true } }),
    reserveFileWrite: () => ({ release() {} }),
    remember: () => {},
  });
  dragIn.isDriven = () => true; // the PC drives this Mac: no kvm.take wait
  return { server, helper, dragIn };
}

const start = (drag) => ({ t: T.DRAG_START, drag, items: [{ name: 'a.txt' }], list: [{ rel: 'a.txt', size: 3 }], dirs: [] });
const cancel = (drag) => ({ t: T.DRAG_CANCEL, drag });
const post = (server, m, ctx, ws) => server.emit(`t:${m.t}`, m, ctx, ws);
const requests = (helper) => helper.requests.map((r) => r.name);

// A starts a drag, then B replaces A: A's socket is no longer the session's (server.js
// authenticate marks the taken-over context released).
function replaced() {
  const h = fixture();
  const A = context('A', 'device-a');
  h.server.current = A;
  post(h.server, start('one'), A, A.ws);
  assert.equal(h.dragIn.cur && h.dragIn.cur.id, 'one', 'A starts its drag');
  A.released = true;
  const B = context('B', 'device-b');
  h.server.current = B;
  return { ...h, A, B };
}

// A replaced socket cannot start a drag.
{
  const { server, helper, dragIn, A } = replaced();
  post(server, start('two'), A, A.ws);
  assert.equal(dragIn.cur.id, 'one', 'a replaced socket does not start a drag');
  assert.deepEqual(requests(helper), ['dragStart'], 'the live drag is not cancelled and nothing else starts');
  assert.deepEqual(server.sent, [], 'no drag.end is sent for the live drag');
}

// A replaced socket cannot cancel the drag.
{
  const { server, helper, dragIn, A } = replaced();
  post(server, cancel('one'), A, A.ws);
  assert.equal(dragIn.cur.id, 'one', 'a replaced socket does not cancel the drag');
  assert.deepEqual(requests(helper), ['dragStart'], 'no dragCancel is requested');
  assert.deepEqual(server.sent, [], 'no drag.end is sent');
}

// The live session still starts and cancels, including on its promoted socket.
{
  const { mock } = require('node:test');
  mock.timers.enable({ apis: ['setTimeout'] });
  const { server, dragIn, B } = replaced();
  B.alt = socket(); // the session moved to its other path: same session, another socket
  post(server, start('two'), B, B.alt);
  assert.equal(dragIn.cur.id, 'two', 'the live session starts a drag on its promoted socket');
  post(server, cancel('two'), B, B.ws);
  assert.equal(dragIn.cur, null, 'the live session cancels its own drag');
  mock.timers.tick(1000); // run both delayed scratch-directory removals
  mock.timers.reset();
  assert.deepEqual(server.sent.map((m) => [m.drag, m.result]), [['one', 'cancelled'], ['two', 'cancelled']]);
}

console.log('dragin replaced socket: ok');

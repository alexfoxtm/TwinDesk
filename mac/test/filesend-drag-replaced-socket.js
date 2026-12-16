// TwinDesk FileSend drag messages from a replaced socket. The real mac/filesend.js over a fake
// transport (an EventEmitter with current and sendToClient): a drag.policy or drag.end that arrives
// on a socket the live session no longer holds must not change peerDrag or end a drag, while the
// live session's own messages still do. Two shapes: another device replacing the session, and the
// same session moved to a new socket. Synthetic contexts and one small temp file: no Electron,
// socket, device or real transfer.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const P = require('../../shared/protocol.js');
const { FileSend } = require('../filesend.js');

const T = P.T;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-filesend-drag-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const file = path.join(dir, 'one.txt');
fs.writeFileSync(file, 'synthetic bytes');

const settings = () => ({ files: { outboxHours: 0, dragEdge: true } });

function context(name, deviceId) {
  return { name, deviceId, authed: true, ws: { readyState: 1, OPEN: 1, bufferedAmount: 0 } };
}

function fakeServer() {
  const s = new EventEmitter();
  s.current = null;
  s.sent = [];
  s.sendToClient = (m) => { s.sent.push(m); return true; };
  return s;
}

function startDrag(sender) {
  const drag = sender.startDrag(sender.planDrag([file]));
  assert.ok(drag && sender.drags.has(drag), 'a drag is on its way');
  return drag;
}

// 1. B replaces A: A's old socket changes neither the policy nor A's drag, while B's own does.
{
  const server = fakeServer();
  const sender = new FileSend(server, settings);
  const A = context('A', 'device-a');
  const B = context('B', 'device-b');
  server.current = A;
  server.emit('client', A);

  server.emit(`t:${T.DRAG_POLICY}`, { t: T.DRAG_POLICY, accept: false }, A, A.ws);
  assert.equal(sender.peerDrag, false, 'the live session’s policy applies');

  const drag = startDrag(sender);
  const ended = [];
  sender.on('dragEnd', (id) => ended.push(id));

  server.current = B;
  server.emit('client', B);
  assert.equal(sender.peerDrag, true, 'a replacement starts from the assumed policy');
  server.emit(`t:${T.DRAG_POLICY}`, { t: T.DRAG_POLICY, accept: false }, A, A.ws);
  assert.equal(sender.peerDrag, true, 'the replaced socket’s policy is ignored');
  server.emit(`t:${T.DRAG_END}`, { t: T.DRAG_END, drag, result: 'cancelled' }, A, A.ws);
  assert.ok(sender.drags.has(drag), 'the replaced socket cannot end the drag');
  assert.deepEqual(ended, [], 'no drag.end is reported');

  server.emit(`t:${T.DRAG_POLICY}`, { t: T.DRAG_POLICY, accept: false }, B, B.ws);
  assert.equal(sender.peerDrag, false, 'the live session’s own policy applies');

  // A comes back: it is live again, so its messages count again.
  server.current = A;
  server.emit('client', A);
  server.emit(`t:${T.DRAG_POLICY}`, { t: T.DRAG_POLICY, accept: false }, A, A.ws);
  assert.equal(sender.peerDrag, false, 'the live session’s policy still applies');
  server.emit(`t:${T.DRAG_END}`, { t: T.DRAG_END, drag, result: 'dropped' }, A, A.ws);
  assert.equal(sender.drags.has(drag), false, 'the live session ends it');
  assert.deepEqual(ended, [drag]);
}

// 2. The same session moved to another socket: the old one changes nothing, the new one does.
{
  const server = fakeServer();
  const sender = new FileSend(server, settings);
  const A = context('A', 'device-a');
  const old = { readyState: 1, OPEN: 1 };
  server.current = A;

  server.emit(`t:${T.DRAG_POLICY}`, { t: T.DRAG_POLICY, accept: false }, A, old);
  assert.equal(sender.peerDrag, true, 'a replaced socket’s policy is ignored');
  server.emit(`t:${T.DRAG_POLICY}`, { t: T.DRAG_POLICY, accept: false }, A, A.ws);
  assert.equal(sender.peerDrag, false, 'the live socket’s policy applies');

  const drag = startDrag(sender);
  server.emit(`t:${T.DRAG_END}`, { t: T.DRAG_END, drag, result: 'cancelled' }, A, old);
  assert.ok(sender.drags.has(drag), 'a replaced socket cannot end the drag');
  server.emit(`t:${T.DRAG_END}`, { t: T.DRAG_END, drag, result: 'cancelled' }, A, A.ws);
  assert.equal(sender.drags.has(drag), false, 'the live socket ends it');
}

console.log('filesend drag replaced socket: ok');

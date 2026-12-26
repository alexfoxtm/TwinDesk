// TwinDesk — GPL-3.0, see LICENSE.
// Run with env -u NODE_PATH node --test mac/test/mac-backend9-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { test } = require('node:test');
const { PhoneBridge } = require('../phone-bridge');
const { PhoneBridge: MeshPhoneBridge } = require('../mesh/phone-bridge');
const { Session, CODEC } = require('../scrcpy');

test('Direct and Mesh accumulate only outward motion at the entry edge and respect the lock', () => {
  for (const Bridge of [PhoneBridge, MeshPhoneBridge]) {
    for (const [side, x, y, dx, dy] of [
      ['left', 0, 5, -1, 0], ['right', 9, 5, 1, 0],
      ['top', 5, 0, 0, -1], ['bottom', 5, 19, 0, 1],
    ]) {
      const k = { side, x, y, push: 0, mouse: true };
      const events = [];
      const bridge = Object.assign(Object.create(Bridge.prototype), {
        kvm: k, phone: { info: { display: { w: 10, h: 20, dpi: 320 } } },
        getSettings: () => ({ kvm: { resistancePx: 24 } }),
        _hover: () => events.push([k.x, k.y, k.push]),
        _goHome: () => events.push('home'),
      });
      const outward = { dx: 4 * dx, dy: 4 * dy };
      bridge._move(outward); // exactly eight pixels
      bridge._move({ dx: 'bad', dy: null });
      bridge._move({ dx: -dx, dy: -dy });
      bridge._move(outward); // reaching the edge doesn't count as pushing through it
      k.locked = true;
      bridge._move(outward);
      bridge._move(outward);
      k.locked = false;
      bridge._move({ dx, dy });
      assert.deepEqual(events, [
        [x, y, 8], [x, y, 0], [x - 2 * dx, y - 2 * dy, 0], [x, y, 0],
        [x, y, 8], [x, y, 16], 'home',
      ]);
    }
  }
});

test('scrcpy joins fragments once, owns frame bytes and closes on an incomplete next frame', async (t) => {
  const session = new Session(null, 'fixture');
  const socket = session.video = Object.assign(new EventEmitter(), { resume() {}, destroy() {} });
  session.sockets.push(socket);
  const frames = [];
  session.on('video', frame => frames.push(frame));
  await session._readStreams();
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32BE(CODEC.h264);
  prefix.writeBigUInt64BE((1n << 61n) | 42n, 4);
  prefix.writeUInt32BE(6, 12);
  socket.emit('data', prefix);
  await new Promise(resolve => setImmediate(resolve));

  const concat = t.mock.method(Buffer, 'concat');
  const payload = Buffer.from('abcdef');
  for (let i = 0; i < payload.length; i++) socket.emit('data', payload.subarray(i, i + 1));
  assert.equal(concat.mock.callCount(), 1);
  concat.mock.restore();

  const tail = Buffer.alloc(28);
  tail.writeBigUInt64BE(1n << 62n);
  tail.writeUInt32BE(3, 8);
  tail.write('xyz', 12);
  tail.writeUInt32BE(0xffffffff, 23);
  socket.emit('data', tail);
  await new Promise(resolve => setImmediate(resolve));
  payload.fill(0);
  tail.fill(0);
  assert.deepEqual(frames, [
    { config: false, key: true, pts: 42, data: Buffer.from('abcdef') },
    { config: true, key: false, pts: 0, data: Buffer.from('xyz') },
  ]);
  const closed = once(session, 'closed');
  socket.emit('close');
  assert.deepEqual(await closed, ['closed', { messageKey: 'closed', messageVars: {} }]);
  assert.equal(session.closed, true);
});

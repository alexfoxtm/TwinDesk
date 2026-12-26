// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { EventOrder } = require('../inputlane.js');
const { NativeScreen } = require('../nativescreen.js');

test('lane and WSS keep the first copy across gaps and a session reset', () => {
  const order = new EventOrder();
  const first = Object.freeze({ es: 1, text: '鍵🔑\ud800' });
  const held = Object.freeze({ es: 3, text: '../unchanged' });
  const ready = order.push(first, true);
  assert.equal(ready[0], first);
  assert.deepEqual(order.push({ es: 1 }), []);
  assert.deepEqual(order.push(held), []);
  assert.deepEqual(order.push({ es: 3 }, true), []);
  assert.deepEqual(order.push({ es: 2 }, true), [{ es: 2 }, held]);
  assert.deepEqual(order.push({ es: 4 }), [{ es: 4 }]);
  assert.deepEqual(ready, [first]);
  order.reset();
  assert.deepEqual(order.push({ es: 1 }), [{ es: 1 }]);
});

test('split video headers preserve both flags and round the full 61-bit timestamp once', () => {
  const screen = new NativeScreen({});
  const req = new EventEmitter();
  const frames = [];
  screen.on('video', frame => frames.push(frame));
  screen._stream(req, { end() {} });
  for (const flags of [0n, 1n, 2n, 3n]) {
    for (const pts of [0n, 2n ** 32n - 1n, 2n ** 32n, 2n ** 53n + 1n, 2n ** 53n + 3n, 2n ** 61n - 1n]) {
      const packet = Buffer.alloc(13);
      packet.writeBigUInt64BE((flags << 61n) | pts);
      packet.writeUInt32BE(1, 8);
      packet[12] = 0xff;
      req.emit('data', packet.subarray(0, 5));
      req.emit('data', packet.subarray(5, 12));
      assert.equal(frames.length, 0);
      req.emit('data', packet.subarray(12));
      packet.fill(0);
      assert.deepEqual(frames.splice(0), [{
        config: !!(flags & 2n), key: !!(flags & 1n), pts: Number(pts), data: Buffer.from([0xff]),
      }]);
    }
  }
  req.emit('end');
  screen.stop();
});

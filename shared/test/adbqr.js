// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The contract of shared/adbqr.js, the Pair device with QR code flow: the QR text is a Wi-Fi ADB
// payload (WIFI:T:ADB;S:<name>;P:<password>;;), the poll looks for the phone's pairing service by
// that name, pairs with the password, reports the outcome once, and stop() ends the poll.
// adb is mocked and the clock is faked, so nothing here touches a device or waits.
// Run: node shared/test/adbqr.js
'use strict';

const assert = require('node:assert/strict');
const { startAdbQr } = require('../adbqr.js');

// Replace the interval functions and Date.now that adbqr.js reads, so a tick is a function call.
function clock() {
  const realSetInterval = global.setInterval;
  const realClearInterval = global.clearInterval;
  const realNow = Date.now;
  const timers = new Map();
  let next = 1;
  let now = 0;
  global.setInterval = (fn) => {
    const id = next++;
    timers.set(id, fn);
    return id;
  };
  global.clearInterval = (id) => { timers.delete(id); };
  Date.now = () => now;
  return {
    pending: () => timers.size,
    // Advance time, then run every timer still pending, in order, waiting for its async body.
    async tick(ms) {
      now += ms;
      for (const [id, fn] of [...timers]) {
        if (!timers.has(id)) continue;
        await fn();
      }
    },
    restore() {
      global.setInterval = realSetInterval;
      global.clearInterval = realClearInterval;
      Date.now = realNow;
    },
  };
}

async function withClock(fn) {
  const c = clock();
  try { await fn(c); } finally { c.restore(); }
}

// The name and password the QR carries, read back out of its payload.
function payload(text) {
  const m = /^WIFI:T:ADB;S:(.+);P:(.+);;$/.exec(text);
  assert.ok(m, `QR text is a Wi-Fi ADB payload, got: ${text}`);
  return { name: m[1], pass: m[2] };
}

async function main() {
  // text carries a non-empty service name and password in the ADB Wi-Fi payload.
  await withClock(async (c) => {
    const q = startAdbQr({ adb: { mdns: async () => [], pair: async () => ({ ok: false, text: '' }) } });
    const { name, pass } = payload(q.text);
    assert.ok(name.length > 0, 'the QR names the pairing service');
    assert.ok(pass.length > 0, 'the QR carries a password');
    assert.equal(c.pending(), 1, 'starting begins the poll');
    q.stop();
    assert.equal(c.pending(), 0, 'stop() ends the poll');
  });

  // A matching pairing service is paired with the QR's password, then reported once.
  await withClock(async (c) => {
    const calls = [];
    const events = [];
    const q = startAdbQr({
      adb: {
        mdns: async () => [{ type: 'pairing', name: payload(q.text).name, address: '192.0.2.5', port: 43210 }],
        pair: async (address, port, pass) => {
          calls.push({ address, port, pass });
          return { ok: true, text: 'Successfully paired' };
        },
      },
      onPaired: (s) => events.push(['paired', s.address]),
      onEnd: (why) => events.push(['end', why]),
    });
    await c.tick(1500);
    assert.deepEqual(calls, [{ address: '192.0.2.5', port: 43210, pass: payload(q.text).pass }]);
    assert.deepEqual(events, [['end', 'paired'], ['paired', '192.0.2.5']]);
    assert.equal(c.pending(), 0, 'a successful pair ends the poll');
    await c.tick(1500);
    assert.equal(calls.length, 1, 'nothing runs after the poll ends');
  });

  // A failed pair ends the poll with the last line adb gave.
  await withClock(async (c) => {
    const ends = [];
    const q = startAdbQr({
      adb: {
        mdns: async () => [{ type: 'pairing', name: payload(q.text).name, address: '192.0.2.6', port: 1 }],
        pair: async () => ({ ok: false, text: 'could not connect\nConnection refused' }),
      },
      onEnd: (why) => ends.push(why),
    });
    await c.tick(1500);
    assert.deepEqual(ends, ['failed: Connection refused']);
    assert.equal(c.pending(), 0, 'a failed pair ends the poll');
  });

  // A failed pair with no text says so instead of trailing a colon.
  await withClock(async (c) => {
    const ends = [];
    const q = startAdbQr({
      adb: {
        mdns: async () => [{ type: 'pairing', name: payload(q.text).name, address: '192.0.2.6', port: 1 }],
        pair: async () => ({ ok: false, text: '' }),
      },
      onEnd: (why) => ends.push(why),
    });
    await c.tick(1500);
    assert.deepEqual(ends, ['failed: no answer']);
  });

  // Services that are not this pairing service are ignored, and the poll goes on.
  await withClock(async (c) => {
    let pairs = 0;
    const q = startAdbQr({
      adb: {
        mdns: async () => [
          { type: 'pairing', name: 'someone-else', address: '192.0.2.7', port: 1 },
          { type: 'other', name: payload(q.text).name, address: '192.0.2.8', port: 2 },
        ],
        pair: async () => { pairs++; return { ok: true, text: '' }; },
      },
    });
    await c.tick(1500);
    assert.equal(pairs, 0, 'only a pairing service with our name is paired');
    assert.equal(c.pending(), 1, 'the poll keeps looking');
  });

  // stop() ends the poll: no further look, no pair, one 'stopped' report.
  await withClock(async (c) => {
    let looks = 0;
    let pairs = 0;
    const ends = [];
    const q = startAdbQr({
      adb: {
        mdns: async () => { looks++; return [{ type: 'pairing', name: payload(q.text).name, address: '192.0.2.9', port: 1 }]; },
        pair: async () => { pairs++; return { ok: true, text: '' }; },
      },
      onEnd: (why) => ends.push(why),
    });
    q.stop();
    await c.tick(1500);
    assert.equal(looks, 0, 'stop() ends the poll before the next look');
    assert.equal(pairs, 0);
    assert.deepEqual(ends, ['stopped']);
    q.stop();
    assert.deepEqual(ends, ['stopped'], 'stop() reports once');
  });

  // A throwing mdns does not end the poll or wedge it: the next tick looks again.
  await withClock(async (c) => {
    let looks = 0;
    const q = startAdbQr({
      adb: {
        mdns: async () => {
          looks++;
          if (looks === 1) throw new Error('adb went away');
          return [{ type: 'pairing', name: payload(q.text).name, address: '192.0.2.10', port: 1 }];
        },
        pair: async () => ({ ok: true, text: '' }),
      },
    });
    await c.tick(1500);
    assert.equal(looks, 1);
    assert.equal(c.pending(), 1, 'a failed look keeps the poll');
    await c.tick(1500);
    assert.equal(looks, 2, 'the next tick looks again');
    assert.equal(c.pending(), 0, 'the second look paired');
  });

  // The poll gives up after its limit.
  await withClock(async (c) => {
    const ends = [];
    startAdbQr({ adb: { mdns: async () => [], pair: async () => ({ ok: true, text: '' }) }, onEnd: (why) => ends.push(why) });
    for (let i = 0; i < 121; i++) await c.tick(1500);
    assert.deepEqual(ends, ['timeout']);
    assert.equal(c.pending(), 0, 'a timeout ends the poll');
  });

  console.log('shared/test/adbqr.js: ok');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

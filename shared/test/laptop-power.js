// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Low laptop battery on a connected phone (shared/laptop-power.js): the strict watch and sample
// fields, and the route-scoped delivery on ordinary numeric pings. No new packet, no wait.
// Run with: node shared/test/laptop-power.js
'use strict';

const assert = require('assert');
const { LaptopPower, readWatch, watchOff, readSample, SAMPLE_MAX_AGE_MS } = require('../laptop-power.js');
const P = require('../protocol.js');

const E = '3f2a6c1e-9b47-4d21-8a6e-0c5d7b9e1f30';
const E2 = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const now = 1_797_109_200_000;
const sample = (o = {}) => ({ level: 20, source: 'battery', charging: false, discharging: true, startedAt: now - 5000, atMs: now - 1000, ...o });

// Fields.
assert.deepStrictEqual(readWatch({ v: 1, on: true, epoch: E }), { epoch: E });
assert.deepStrictEqual(readWatch({ v: 1, on: true, epoch: E.toUpperCase() }), { epoch: E.toUpperCase() }, 'echoed literally');
assert.strictEqual(readWatch({ v: 1, on: false, epoch: E }), null);
assert.strictEqual(readWatch({ v: 1, on: true, epoch: 'nope' }), null);
assert.strictEqual(readWatch({ v: 2, on: true, epoch: E }), null);
assert.strictEqual(readWatch({ v: 1, on: true, epoch: E + 'x' }), null);
assert.strictEqual(watchOff({ v: 1, on: false }), true);
assert.strictEqual(watchOff({ v: 1, on: true }), false);

const good = { v: 1, epoch: E, seq: 1, atMs: now - 1000, level: 20, source: 'battery', charging: false, discharging: true };
assert.deepStrictEqual(readSample(good, now), { epoch: E, seq: 1, atMs: now - 1000, level: 20, source: 'battery', charging: false, discharging: true });
assert.ok(readSample({ ...good, source: 'ac', charging: true, discharging: false }, now));
assert.ok(readSample({ ...good, source: 'ac', charging: false, discharging: false }, now));
for (const bad of [
  { ...good, v: 2 }, { ...good, epoch: 'nope' }, { ...good, seq: 0 }, { ...good, seq: 1.5 }, { ...good, seq: '1' },
  { ...good, atMs: now + 1 }, { ...good, atMs: now - SAMPLE_MAX_AGE_MS - 1 }, { ...good, level: 101 }, { ...good, level: -1 },
  { ...good, level: 20.5 }, { ...good, source: 'ups' }, { ...good, charging: 0 }, { ...good, discharging: 'true' },
  { ...good, charging: true }, { ...good, source: 'ac', discharging: true },
]) assert.strictEqual(readSample(bad, now), null, JSON.stringify(bad));

// Delivery.
let clock = now;
const watches = [];
let snap = null;
const local = {
  powerSupported: () => true,
  batterySnapshot: () => (snap ? { ...snap } : null),
  watchPower: (owner, on, since) => watches.push([on, since]),
};
const lp = new LaptopPower({ local, now: () => clock });
const ws = { OPEN: 1, readyState: 1 };
const ctx = { authed: true, os: P.OS.ANDROID, ws, deviceId: 'phone' };
const ping = (ts = clock) => lp.ping(ctx, ws, { t: P.T.PING, ts });
const pong = (ts, laptopWatch) => lp.pong(ctx, ws, { t: P.T.PONG, ts, ...(laptopWatch === undefined ? {} : { laptopWatch }) });
// A sample acquired now, after any watch began.
const fresh = (level) => sample({ level, startedAt: clock, atMs: clock });

assert.strictEqual(ping().laptopPowerV, 1, 'advertised on an ordinary ping');
assert.strictEqual(ping().laptopPower, undefined, 'no sample before a watch');
assert.strictEqual(lp.ping({ ...ctx, os: P.OS.MAC }, ws, { t: P.T.PING, ts: clock }).laptopPowerV, undefined, 'a computer gets nothing');
assert.strictEqual(lp.ping(ctx, { OPEN: 1, readyState: 1 }, { t: P.T.PING, ts: clock }).laptopPowerV, undefined, 'not the primary socket');
assert.strictEqual(lp.ping({ ...ctx, released: true }, ws, { t: P.T.PING, ts: clock }).laptopPowerV, undefined, 'a released session gets nothing');

// A pong for another ping, or a malformed grant, changes nothing.
ping(1);
assert.strictEqual(pong(2, { v: 1, on: true, epoch: E }), false);
assert.deepStrictEqual(watches, []);
ping(3);
pong(3, { v: 1, on: true, epoch: 'bad' });
assert.deepStrictEqual(watches, []);

// Grant: the next ping carries one sample, then sequence rises with a new sample only.
ping(4);
pong(4, { v: 1, on: true, epoch: E });
assert.deepStrictEqual(watches, [[true, now]]);
clock += 1000;
snap = fresh(20);
const p1 = ping(5);
assert.deepStrictEqual([p1.laptopPower.epoch, p1.laptopPower.seq, p1.laptopPower.atMs], [E, 1, clock]);
assert.strictEqual(ping(6).laptopPower, undefined, 'the same sample is not restamped');
clock += 1000;
snap = fresh(19);
const p2 = ping(7);
assert.deepStrictEqual([p2.laptopPower.seq, p2.laptopPower.level], [2, 19]);
ping(8);
pong(8, { v: 1, on: true, epoch: E }); // renewal: same epoch keeps the sequence
clock += 1000;
snap = fresh(18);
assert.strictEqual(ping(9).laptopPower.seq, 3);

// A pre-watch, stale or future sample is refused; the epoch is the watch's.
clock += 1000;
ping(10);
pong(10, { v: 1, on: true, epoch: E2 }); // new epoch: fresh watch
snap = sample({ startedAt: clock - 2000, atMs: clock - 1000, level: 17 });
assert.strictEqual(ping(11).laptopPower, undefined, 'a read from before this watch');
snap = sample({ startedAt: clock, atMs: clock - SAMPLE_MAX_AGE_MS - 1 });
assert.strictEqual(ping(12).laptopPower, undefined, 'stale');
snap = sample({ startedAt: clock, atMs: clock + 1 });
assert.strictEqual(ping(13).laptopPower, undefined, 'future');
snap = fresh(16);
assert.strictEqual(ping(14).laptopPower.epoch, E2, 'the current epoch is echoed');

// Withdrawal: explicit, and a missing field on a matching pong.
ping(15);
pong(15, { v: 1, on: false });
assert.deepStrictEqual(watches.pop(), [false, undefined]);
assert.strictEqual(ping(16).laptopPower, undefined);
ping(17);
pong(17, { v: 1, on: true, epoch: E });
clock += 1000;
snap = fresh(15);
assert.ok(ping(18).laptopPower, 'a new watch attaches');
ping(19);
pong(19); // missing
assert.deepStrictEqual(watches.pop(), [false, undefined]);
assert.strictEqual(ping(20).laptopPower, undefined);

// A route that stops being live is dropped.
ping(21);
pong(21, { v: 1, on: true, epoch: E });
ctx.released = true;
clock += 1000;
snap = fresh(14);
ping(22);
pong(22, { v: 1, on: true, epoch: E });
assert.deepStrictEqual(watches.pop(), [false, undefined]);

// No support, no advertisement.
const off = new LaptopPower({ local: { ...local, powerSupported: () => false }, now: () => clock });
assert.strictEqual(off.ping(ctx, ws, { t: P.T.PING, ts: clock }).laptopPowerV, undefined);
// A string Doctor probe and a non-numeric heartbeat stay as they were.
assert.deepStrictEqual(lp.ping(ctx, ws, { t: P.T.PING, ts: 'echo' }), { t: P.T.PING, ts: 'echo' });

console.log('laptop-power: ok');

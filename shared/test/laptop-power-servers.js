// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Low laptop battery through both Mac session servers (mac/server.js Direct, mac/mesh/server.js):
// the ordinary ping carries the advertisement and one sample, a matching pong grants or withdraws
// the watch, and a route change drops it. No new ping, no extra heartbeat, no wait.
// Run with: node shared/test/laptop-power-servers.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../protocol.js');
const Q = require('../quiet.js');
const { LaptopPower } = require('../laptop-power.js');

const E = '3f2a6c1e-9b47-4d21-8a6e-0c5d7b9e1f30';
let clock = 1_700_000_000_000;
const realNow = Date.now;
Date.now = () => clock; // Direct's liveness reads the wall clock

function sampler() {
  const s = {
    sample: null,
    watches: [],
    powerSupported: () => true,
    batterySnapshot: () => (s.sample ? { ...s.sample } : null),
    watchPower: (owner, on, since) => s.watches.push([on, since]),
  };
  return s;
}
const fresh = (level) => ({ level, source: 'battery', charging: false, discharging: true, startedAt: clock, atMs: clock });

// --- Direct -------------------------------------------------------------------------------------
{
  const { Server } = require('../../mac/server.js');
  const s = Object.create(Server.prototype);
  EventEmitter.call(s);
  Object.assign(s, { sockets: new Set(), current: null, blePorts: new Map(), closed: false });
  const local = sampler();
  s.laptopPower = new LaptopPower({ local, now: () => clock });
  const sent = [];
  const ws = { OPEN: 1, readyState: 1, transport: 'ip', address: '10.0.0.2', lastRx: clock, send: (m) => sent.push(JSON.parse(m)) };
  ws.terminate = () => { ws.readyState = 3; };
  const ctx = { ws, alt: null, authed: true, deviceId: 'd1', name: 'Phone', os: P.OS.ANDROID, address: '10.0.0.2', transport: 'ip', lastRx: clock, connectedAt: clock };
  ws.ctx = ctx;
  s.sockets.add(ctx);
  s.current = ctx;
  const beat = () => { ws.lastRx = ctx.lastRx = clock; Q._reset(); s._liveness(); };
  const from = (msg, sock = ws) => s._onMessage(ctx, Buffer.from(JSON.stringify(msg)), false, sock);

  Q._reset();
  beat();
  const p1 = sent.filter((m) => m.t === 'ping').pop();
  assert.strictEqual(p1.laptopPowerV, 1, 'Direct: advertised');
  assert.ok(!('laptopPower' in p1), 'Direct: no sample before a watch');

  from({ t: 'pong', ts: p1.ts, laptopWatch: { v: 1, on: true, epoch: E } });
  assert.deepStrictEqual(local.watches, [[true, clock]], 'Direct: the matching pong grants');
  clock += 1000;
  local.sample = fresh(20);
  beat();
  const p2 = sent.filter((m) => m.t === 'ping').pop();
  assert.deepStrictEqual([p2.laptopPower.epoch, p2.laptopPower.seq, p2.laptopPower.level], [E, 1, 20], 'Direct: one sample');

  from({ t: 'pong', ts: p2.ts + 1, laptopWatch: { v: 1, on: false } }); // not this ping
  assert.strictEqual(local.watches.length, 1, 'Direct: an unmatched pong changes nothing');

  from({ t: 'pong', ts: p2.ts, laptopWatch: { v: 1, on: false } });
  assert.deepStrictEqual(local.watches.pop(), [false, undefined], 'Direct: withdrawal');
  beat();
  assert.ok(!('laptopPower' in sent.filter((m) => m.t === 'ping').pop()));

  // A computer route never gets the extras.
  const csent = [];
  const cws = { OPEN: 1, readyState: 1, transport: 'ip', address: '10.0.0.3', lastRx: clock, send: (m) => csent.push(JSON.parse(m)) };
  cws.terminate = () => {};
  const cctx = { ws: cws, alt: null, authed: true, deviceId: 'd2', name: 'Mac', os: P.OS.MAC, address: '10.0.0.3', transport: 'ip', lastRx: clock, connectedAt: clock };
  cws.ctx = cctx;
  s.sockets.add(cctx);
  cws.lastRx = cctx.lastRx = clock;
  s.current = cctx;
  s._liveness();
  const cm = csent.filter((m) => m.t === 'ping').pop();
  assert.strictEqual(cm.laptopPowerV, undefined, 'Direct: a computer gets nothing');
  assert.ok(!('laptopPower' in cm));
  s.current = ctx;

  // A promotion drops the old route's watch.
  from({ t: 'pong', ts: sent.filter((m) => m.t === 'ping').pop().ts, laptopWatch: { v: 1, on: true, epoch: E } });
  const alt = { OPEN: 1, readyState: 1, transport: 'ip', address: '10.0.0.9', lastRx: clock, send() {}, terminate() {} };
  ctx.alt = alt;
  ws.readyState = 3;
  s._onSocketClose(ws);
  assert.deepStrictEqual(local.watches.pop(), [false, undefined], 'Direct: a promotion drops it');
}

// --- Direct, quiet path -------------------------------------------------------------------------
{
  const { Server } = require('../../mac/server.js');
  const s = Object.create(Server.prototype);
  EventEmitter.call(s);
  Object.assign(s, { sockets: new Set(), current: null, blePorts: new Map(), closed: false });
  const local = sampler();
  s.laptopPower = new LaptopPower({ local, now: () => clock });
  const sent = [];
  const ws = { OPEN: 1, readyState: 1, transport: 'ip', address: '10.0.0.2', lastRx: clock, send: (m) => sent.push(JSON.parse(m)) };
  ws.terminate = () => { ws.readyState = 3; };
  const ctx = { ws, alt: null, authed: true, deviceId: 'd1', name: 'Phone', os: P.OS.ANDROID, address: '10.0.0.2', transport: 'ip', lastRx: clock, connectedAt: clock };
  ws.ctx = ctx;
  s.sockets.add(ctx);
  s.current = ctx;
  const from = (msg) => s._onMessage(ctx, Buffer.from(JSON.stringify(msg)), false, ws);
  Q._reset();
  s._liveness();
  from({ t: 'pong', ts: sent.filter((m) => m.t === 'ping').pop().ts, laptopWatch: { v: 1, on: true, epoch: E } });
  from({ t: 'idle', on: true });
  let quietPing = null;
  for (let i = 0; i < 6 * 60; i++) {
    clock += P.PING_MS;
    ws.lastRx = ctx.lastRx = clock;
    local.sample = fresh(20);
    s._liveness();
    const last = sent.filter((m) => m.t === 'ping').pop();
    if (ws.quietSince && last && last.ts === clock && !quietPing) quietPing = last;
  }
  assert.ok(quietPing, 'Direct quiet: the safety ping went');
  assert.strictEqual(quietPing.laptopPowerV, 1, 'Direct quiet: advertised');
  assert.deepStrictEqual([quietPing.laptopPower.epoch, quietPing.laptopPower.level], [E, 20], 'Direct quiet: one sample');
  assert.strictEqual(sent.filter((m) => m.t === 'ping' && m.ts > quietPing.ts).length, 0, 'Direct quiet: no extra ping');
}

// --- Direct: Bye withdraws before the close event -------------------------------------------------
{
  const { Server } = require('../../mac/server.js');
  const s = Object.create(Server.prototype);
  EventEmitter.call(s);
  Object.assign(s, { sockets: new Set(), current: null, blePorts: new Map(), closed: false });
  const local = sampler();
  s.laptopPower = new LaptopPower({ local, now: () => clock });
  const sent = [];
  const ws = { OPEN: 1, readyState: 1, transport: 'ip', address: '10.0.0.2', lastRx: clock, send: (m) => sent.push(JSON.parse(m)), close: () => { ws.readyState = 3; } };
  ws.terminate = () => { ws.readyState = 3; };
  const ctx = { ws, alt: null, authed: true, deviceId: 'd1', name: 'Phone', os: P.OS.ANDROID, address: '10.0.0.2', transport: 'ip', lastRx: clock, connectedAt: clock };
  ws.ctx = ctx;
  s.sockets.add(ctx);
  s.current = ctx;
  const from = (msg) => s._onMessage(ctx, Buffer.from(JSON.stringify(msg)), false, ws);
  Q._reset();
  s._liveness();
  from({ t: 'pong', ts: sent.filter((m) => m.t === 'ping').pop().ts, laptopWatch: { v: 1, on: true, epoch: E } });
  assert.deepStrictEqual(local.watches, [[true, clock]]);
  from({ t: 'bye' });
  assert.deepStrictEqual(local.watches.pop(), [false, undefined], 'Direct: bye withdraws at once');
  assert.strictEqual(ctx.released, true);
}

// --- Mesh: the heartbeat's real destination ------------------------------------------------------
{
  const { Server } = require('../../mac/mesh/server.js');
  const s = Object.create(Server.prototype);
  EventEmitter.call(s);
  Object.assign(s, {
    sockets: new Set(), clients: new Map(), busyFlags: new Map(), blePorts: new Map(), closed: false,
    bleInput: require('../bleinput.js'), _now: () => clock,
  });
  const local = sampler();
  s.laptopPower = new LaptopPower({ local, now: () => clock });
  const pSent = [];
  const aSent = [];
  const primary = { OPEN: 1, readyState: 1, transport: 'ble', address: 'ble:1', lastRx: clock, lastTx: 0, lastPing: 0, send: (m) => pSent.push(JSON.parse(m)), terminate() {} };
  const alt = { OPEN: 1, readyState: 1, transport: 'ip', address: '10.0.0.9', lastRx: clock, lastTx: 0, lastPing: 0, send: (m) => aSent.push(JSON.parse(m)), terminate() {} };
  const ctx = { ws: primary, alt, authed: true, deviceId: 'd1', os: P.OS.IOS, lastRx: clock, lastTx: 0, connectedAt: clock };
  primary.ctx = ctx;
  alt.ctx = ctx;
  s.sockets.add(ctx);
  s.clients.set('d1', ctx);
  s.busyFlags.set('d1', true);
  s.send = function (ctx, msg) { const ws = this.socketFor(ctx, msg); ws.send(JSON.stringify(msg)); ws.lastTx = clock; ctx.lastTx = clock; return true; };
  Q._reset();
  s.liveness(clock);
  assert.ok(aSent.some((m) => m.t === 'ping'), 'the heartbeat went over the fallback');
  assert.strictEqual(pSent.concat(aSent).filter((m) => m.t === 'ping' && m.laptopPowerV).length, 0, 'Mesh: never advertises on the fallback');
}

// --- Mesh ---------------------------------------------------------------------------------------
{
  const { Server } = require('../../mac/mesh/server.js');
  const s = Object.create(Server.prototype);
  EventEmitter.call(s);
  Object.assign(s, {
    sockets: new Set(), clients: new Map(), busyFlags: new Map(), blePorts: new Map(), primaryId: null,
    _now: () => clock,
    _raw(ws, m) { ws.send(JSON.stringify(m)); ws.lastTx = clock; },
    send(ctx, msg) { this._raw(ctx.ws, msg); ctx.lastTx = ctx.ws.lastTx; },
  });
  const local = sampler();
  s.laptopPower = new LaptopPower({ local, now: () => clock });
  const sent = [];
  const ws = { OPEN: 1, readyState: 1, transport: 'ip', address: '10.0.0.2', lastRx: clock, lastTx: 0, lastPing: 0, send: (m) => sent.push(JSON.parse(m)) };
  ws.terminate = () => { ws.readyState = 3; };
  ws.close = () => { ws.readyState = 3; };
  const ctx = { ws, alt: null, authed: true, deviceId: 'd1', name: 'Phone', os: P.OS.ANDROID, address: '10.0.0.2', transport: 'ip', lastRx: clock, lastTx: 0, connectedAt: clock };
  ws.ctx = ctx;
  s.sockets.add(ctx);
  s.clients.set('d1', ctx);
  s.busyFlags.set('d1', true); // a ping every PING_MS
  const step = (n = 1) => {
    for (let i = 0; i < n; i++) {
      clock += P.PING_MS;
      ctx.lastRx = ws.lastRx = clock;
      s.liveness(clock);
    }
  };
  const from = (msg, sock = ws) => s._onMessage(ctx, Buffer.from(JSON.stringify(msg)), false, sock);

  Q._reset();
  step();
  const p1 = sent.filter((m) => m.t === 'ping').pop();
  assert.strictEqual(p1.laptopPowerV, 1, 'Mesh: advertised');
  from({ t: 'pong', ts: p1.ts, laptopWatch: { v: 1, on: true, epoch: E } });
  assert.deepStrictEqual(local.watches, [[true, clock]], 'Mesh: the matching pong grants');
  local.sample = fresh(19);
  const before = sent.filter((m) => m.t === 'ping').length;
  step();
  const p2 = sent.filter((m) => m.t === 'ping').pop();
  assert.strictEqual(sent.filter((m) => m.t === 'ping').length, before + 1, 'Mesh: no extra heartbeat');
  assert.deepStrictEqual([p2.laptopPower.epoch, p2.laptopPower.seq, p2.laptopPower.level], [E, 1, 19]);

  // A computer client gets nothing.
  const csent = [];
  const cws = { OPEN: 1, readyState: 1, transport: 'ip', address: '10.0.0.3', lastRx: clock, lastTx: 0, lastPing: 0, send: (m) => csent.push(JSON.parse(m)) };
  cws.terminate = () => {};
  const cctx = { ws: cws, alt: null, authed: true, deviceId: 'd2', name: 'Mac', os: P.OS.MAC, address: '10.0.0.3', transport: 'ip', lastRx: clock, lastTx: 0, connectedAt: clock };
  cws.ctx = cctx;
  s.sockets.add(cctx);
  s.clients.set('d2', cctx);
  s.busyFlags.set('d2', true);
  step();
  const cm = csent.filter((m) => m.t === 'ping').pop();
  assert.strictEqual(cm.laptopPowerV, undefined, 'Mesh: a computer gets nothing');

  // Releasing the client drops it.
  const { mock } = require('node:test');
  mock.timers.enable({ apis: ['setTimeout'] });
  s.release(ctx);
  assert.deepStrictEqual(local.watches.pop(), [false, undefined], 'Mesh: a release drops it');
  mock.timers.tick(1000); // Let the fallback socket termination run after the immediate drop.
  mock.timers.reset();
}

// --- Mesh: a socket that times out retires its watch at once -------------------------------------
{
  const { Server } = require('../../mac/mesh/server.js');
  const s = Object.create(Server.prototype);
  EventEmitter.call(s);
  Object.assign(s, {
    sockets: new Set(), clients: new Map(), busyFlags: new Map(), blePorts: new Map(), closed: false,
    _now: () => clock,
    _raw(ws, m) { ws.send(JSON.stringify(m)); ws.lastTx = clock; },
    send(ctx, msg) { this._raw(ctx.ws, msg); ctx.lastTx = ctx.ws.lastTx; },
  });
  const local = sampler();
  s.laptopPower = new LaptopPower({ local, now: () => clock });
  const sent = [];
  const ws = { OPEN: 1, readyState: 1, transport: 'ip', address: '10.0.0.2', lastRx: clock, lastTx: 0, lastPing: 0, send: (m) => sent.push(JSON.parse(m)), terminate() { this.readyState = 3; } };
  const ctx = { ws, alt: null, authed: true, deviceId: 'd1', name: 'Phone', os: P.OS.ANDROID, address: '10.0.0.2', transport: 'ip', lastRx: clock, lastTx: 0, connectedAt: clock };
  ws.ctx = ctx;
  s.sockets.add(ctx); s.clients.set('d1', ctx); s.busyFlags.set('d1', true);
  Q._reset();
  clock += P.PING_MS; ctx.lastRx = ws.lastRx = clock; s.liveness(clock);
  const p = sent.filter((m) => m.t === 'ping').pop();
  s._onMessage(ctx, Buffer.from(JSON.stringify({ t: 'pong', ts: p.ts, laptopWatch: { v: 1, on: true, epoch: E } })), false, ws);
  assert.deepStrictEqual(local.watches, [[true, clock]]);
  clock += P.TIMEOUT_MS + 1; // no receive: the socket times out
  s.liveness(clock);
  assert.strictEqual(ws.readyState, 3, 'the silent socket was terminated');
  assert.deepStrictEqual(local.watches.pop(), [false, undefined], 'Mesh: a timeout retires the watch before the close event');
}
Q._reset();
Date.now = realNow;
console.log('laptop-power-servers: ok');

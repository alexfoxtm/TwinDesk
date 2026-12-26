// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/devctl.js Looking: a computer reads its own volume, Bluetooth… (PowerShell on Windows) every
// minute only while the other side looks at its controls; with a peer without asks, as before.
// Run with: node shared/test/devctl-looking.js
'use strict';

const assert = require('assert');
const { mock } = require('node:test');
const { EventEmitter } = require('events');

// Fake timers: setInterval's tick is called by hand.
const { DevCtl } = require('../devctl.js');

function side({ watching = null } = {}) {
  const ev = new EventEmitter();
  const sent = [];
  let reads = 0;
  const link = { on: (e, fn) => ev.on(e, fn), onMoved: (fn) => ev.on('transport', fn),
    send: (m) => sent.push(m), current: { os: 'mac', deviceId: 'x' } };
  const local = { can: () => ({ volume: true }), state: async () => { reads++; return { volume: 0.5, ringing: false }; }, stop() {} };
  const realSet = global.setInterval;
  let t = null;
  global.setInterval = (fn) => { t = fn; return 0; };
  const d = new DevCtl({ link, local, version: '3.2.2', watching });
  global.setInterval = realSet;
  return { d, ev, sent, local, reads: () => reads, tick: t };
}
const flush = () => new Promise((r) => setImmediate(r));

(async () => {
  // An older peer (no asks): every minute, as before.
  {
    const s = side();
    s.ev.emit('welcome'); await flush();
    s.ev.emit('dev.state', { can: {} }); await flush();
    const before = s.reads();
    s.tick(); await flush(); s.tick(); await flush();
    assert.strictEqual(s.reads(), before + 2, 'old peer: polled every minute');
    assert.ok(!('asks' in s.sent[0]), 'no watching(): never says asks');
  }
  // A peer that asks, not looking: no reads at all after the start.
  {
    const s = side({ watching: () => false });
    s.ev.emit('welcome'); await flush();
    assert.strictEqual(s.sent[0].asks, 1);
    s.ev.emit('dev.state', { can: {}, asks: 1 }); await flush();
    const before = s.reads();
    for (let i = 0; i < 5; i++) { s.tick(); await flush(); }
    assert.strictEqual(s.reads(), before, 'peer asks and isn’t looking: no reads');
    // It looks: an ask arrives — a fresh read and send at once, then minute reads for a while.
    s.ev.emit('dev.state', { can: {}, asks: 1, ask: true }); await flush();
    assert.strictEqual(s.reads(), before + 1);
    s.tick(); await flush();
    assert.strictEqual(s.reads(), before + 2, 'asked recently: polls');
  }
  // This side looks: it asks at once (look()) and on each tick, without reading its own state.
  {
    let shown = true;
    const s = side({ watching: () => shown });
    s.ev.emit('welcome'); await flush();
    s.ev.emit('dev.state', { can: {}, asks: 1 }); await flush();
    const reads = s.reads();
    const n = s.sent.length;
    s.d.look(); await flush();
    assert.strictEqual(s.sent.length, n + 1);
    assert.strictEqual(s.sent[n].ask, true);
    assert.strictEqual(s.sent[n].volume, 0.5, 'the last state, as sent');
    assert.strictEqual(s.reads(), reads, 'asking reads nothing here');
    s.tick(); await flush();
    assert.strictEqual(s.sent[s.sent.length - 1].ask, true, 'asks every minute while shown');
    shown = false;
    const m = s.sent.length;
    s.tick(); await flush();
    s.d.look(); await flush();
    assert.strictEqual(s.sent.length, m, 'hidden: no asks');
  }
  // The window is already open when a peer that asks connects: the first reply asks, and this.mine
  // stays the state (dedupe and _ask read it). Hidden: that reply omits ask.
  {
    const open = side({ watching: () => true });
    open.ev.emit('welcome'); await flush();
    const n = open.sent.length;
    open.ev.emit('dev.state', { can: {}, asks: 1 }); await flush();
    assert.strictEqual(open.sent.length, n + 1);
    assert.strictEqual(open.sent[n].ask, true, 'already watching: the first reply asks');
    assert.strictEqual(open.sent[n].asks, 1);
    assert.ok(!('ask' in JSON.parse(open.d.mine)), 'mine stays the state, without ask');
    const hidden = side({ watching: () => false });
    hidden.ev.emit('welcome'); await flush();
    const h = hidden.sent.length;
    hidden.ev.emit('dev.state', { can: {}, asks: 1 }); await flush();
    assert.strictEqual(hidden.sent.length, h + 1);
    assert.ok(!('ask' in hidden.sent[h]), 'hidden: the first reply omits ask');
  }
  // Direct still delivers on the fallback before the primary's close event promotes it.
  {
    const s = side({ watching: () => true });
    const alt = { readyState: 1 };
    const ctx = s.d.link.current = { deviceId: 'x', authed: true, ws: { readyState: 1 }, alt };
    let finish;
    const state = s.local.state;
    s.local.state = () => new Promise((resolve) => { finish = resolve; });
    s.ev.emit('welcome');
    s.local.state = state;
    ctx.ws.readyState = 2;
    s.ev.emit('dev.state', { asks: 1, ask: true, volume: 0.4 }, ctx, alt);
    assert.strictEqual(s.d.view?.volume, 0.4, 'fallback reports before promotion');
    const commands = [];
    s.local.do = async (m) => commands.push(m.do);
    mock.timers.enable({ apis: ['setTimeout'] });
    s.ev.emit('dev.do', { do: 'volume' }, ctx, alt);
    await s.d.do({ do: 'lock' });
    await flush();
    assert.deepStrictEqual(commands, ['volume']);
    assert.strictEqual(s.sent.length, 0, 'no outbound route yet');
    assert.strictEqual(s.d.mine, null);
    ctx.ws = alt;
    ctx.alt = null;
    s.ev.emit('transport', ctx);
    finish({ volume: 0.9 });
    await flush();
    assert.deepStrictEqual(s.sent.map((m) => [m.volume, m.ask]), [[0.5, true]], 'fresh reply only on promotion');
    assert.strictEqual(s.d.polls, true, 'the promoted socket keeps its own request');
    s.d.stop();
    mock.timers.tick(300); // the delayed command reply runs after Stop
    mock.timers.reset();
  }
  // No command or deferred reply survives an invalid source, another resume or Stop.
  {
    const s = side();
    const alt = { readyState: 1 };
    const ctx = s.d.link.current = { deviceId: 'x', authed: true, ws: { readyState: 1 }, alt };
    const commands = [];
    s.local.do = async (m) => commands.push(m.do);
    s.ev.emit('welcome');
    ctx.ws.readyState = 2;
    for (const ws of [{ ...alt, detached: true }, { ...alt, released: true }, { ...alt, authed: false },
      { ...alt, deviceId: 'y' }, { readyState: 2 }, alt]) {
      ctx.alt = ws === alt ? { readyState: 1 } : ws;
      s.ev.emit('dev.do', { do: 'lock' }, ctx, ws);
      s.ev.emit('dev.state', { volume: 0.7 }, ctx, ws);
    }
    assert.strictEqual(s.d.view, null);
    ctx.alt = alt;
    s.ev.emit('dev.state', { asks: 1, ask: true }, ctx, alt);
    // Another resume can still route non-input traffic over alt without promoting it.
    s.d.link.outbound = () => alt;
    ctx.ws = { readyState: 1 };
    s.ev.emit('transport', ctx);
    await flush();
    assert.strictEqual(s.d.polls, false);
    ctx.ws.readyState = 2;
    s.ev.emit('dev.state', { ask: true }, ctx, alt);
    s.d.stop();
    ctx.ws = alt;
    ctx.alt = null;
    s.ev.emit('transport', ctx);
    s.ev.emit('welcome');
    s.ev.emit('dev.do', { do: 'lock' }, ctx, alt);
    await flush();
    assert.deepStrictEqual(commands, []);
    assert.deepStrictEqual(s.sent, []);
  }
  // A replacement gets its own state, even if the old read and command timer finish last.
  {
    const s = side({ watching: () => false });
    const phone = { asks: 1, can: { ring: true } };
    const alt = { readyState: 1 };
    const old = { os: 'android', deviceId: 'x', authed: true, ws: { readyState: 1 }, alt };
    s.d.link.current = old;
    s.ev.emit('welcome'); await flush();
    s.ev.emit('dev.state', phone, old, alt); await flush();
    assert.ok(s.d.view?.can.ring, 'current fallback can report state');
    s.ev.emit('dev.state', { battery: 11 }, old, { readyState: 1 });
    assert.strictEqual(s.d.view.battery, undefined, 'an unrelated open socket is refused');
    const delayed = [];
    const realTimeout = global.setTimeout;
    s.local.do = async () => {};
    try {
      global.setTimeout = (fn) => delayed.push(fn);
      s.ev.emit('dev.do', { do: 'volume' }, old, alt);
      old.alt = null;
      s.ev.emit('dev.do', { do: 'volume' }, old, alt);
      await flush();
    } finally { global.setTimeout = realTimeout; }
    assert.strictEqual(delayed.length, 1);
    let finish;
    s.local.state = () => new Promise((resolve) => { finish = resolve; });
    s.ev.emit('dev.state', { ...phone, ask: true }, old, old.ws);
    let finishAdb;
    s.d.adb = () => ({ adb: { shell: () => new Promise((resolve) => { finishAdb = resolve; }) }, serial: 'fake' });
    const pending = s.d.do({ do: 'lock' });
    s.ev.emit('closed');
    const oldCache = s.d.mine;
    s.sent.length = 0;
    let reads = 0;
    s.local.state = async () => { reads++; return { battery: 49 }; };
    s.d.link.current = { ...old, ws: { readyState: 1 } };
    s.ev.emit('welcome');
    s.ev.emit('dev.state', phone, s.d.link.current, s.d.link.current.ws); await flush();
    s.tick();
    delayed[0]();
    finish({ battery: 61 }); await flush();
    finishAdb({ code: 1 }); await pending;
    s.ev.emit('dev.state', { ...phone, ask: true }, old, old.ws); await flush();
    s.ev.emit('closed', old);
    assert.deepStrictEqual(s.sent.map((m) => m.battery), [49, 49]);
    assert.strictEqual(JSON.parse(s.d.mine).battery, 49);
    assert.strictEqual(oldCache, null);
    assert.strictEqual(reads, 2, 'old demand and timer cannot cause a read');
  }
  console.log('devctl-looking: ok');
})().catch((e) => { console.error(e); process.exit(1); });

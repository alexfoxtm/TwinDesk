// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume (shared/rezume.js) with a watch (the Mac's frontWatch): it looks when told of a change, at
// most every POLL_MS, and again once what it saw is stable, so the offer comes as with the poll; the
// slow safety tick instead of the poll; the poll again when the watch can't (no Accessibility).
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { ReZume, normalize } = require('../rezume.js');

const { mock } = require('node:test');
// Keep the real interval handles for the cadence checks. Drain async watch/detect
// callbacks between pokes so each schedules its next timeout at the right time.
const wait = async (ms) => {
  mock.timers.tick(ms);
  await new Promise((resolve) => setImmediate(resolve));
};

function side(watchOk) {
  const bus = new EventEmitter();
  bus.up = true;
  bus.on('closed', () => { bus.up = false; });
  const sent = [];
  const link = {
    on: (t, fn) => bus.on(t, fn),
    send: (m) => { sent.push(m); return true; },
    peer: () => (bus.up ? { os: 'win', name: 'PC' } : null),
    welcome: (fn) => bus.on('welcome', fn),
    closed: (fn) => bus.on('closed', fn),
  };
  const cfg = normalize({ on: true });
  let looks = 0;
  const w = { fn: null, stopped: 0 };
  const h = new ReZume({
    link, cfg: () => cfg,
    detect: async () => { looks++; return h.now; },
    open: { url() {}, file() {}, phoneApp() {} },
    watch: { start: async (fn) => { w.fn = fn; return watchOk; }, stop: () => { w.stopped++; w.fn = null; } },
  });
  h.now = null;
  return { h, bus, sent, w, looks: () => looks };
}

(async () => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  {
    const s = side(true);
    s.bus.emit('welcome');
    s.bus.emit('rz.policy', { on: true, web: true, docs: true, apps: true });
    await wait(20);
    assert.ok(s.h.timer, 'the safety tick runs');
    assert.strictEqual(s.h.timer._idleTimeout, 15000, 'every 15 s, not every 1.5 s');
    const before = s.looks();
    s.h.now = { kind: 'web', url: 'https://example.com/', title: 'Example', app: 'chrome', appName: 'Chrome' };
    s.w.fn(); // the tab changed
    await wait(1600); // at most every POLL_MS
    assert.ok(s.looks() > before, 'it looked after the change');
    assert.ok(!s.sent.some((m) => m.t === 'rz.offer'), 'not offered at once');
    await wait(2700); // stable: it looks again by itself and offers
    assert.ok(s.sent.some((m) => m.t === 'rz.offer' && m.url === 'https://example.com/'), 'offered once stable, without a poll');
    s.bus.emit('closed');
    assert.strictEqual(s.w.stopped, 1, 'the watch stops with the session');
    assert.strictEqual(s.h.timer, null);
  }
  {
    const s = side(false); // no Accessibility: the poll as always
    s.bus.emit('welcome');
    s.bus.emit('rz.policy', { on: true, web: true });
    await wait(20);
    assert.strictEqual(s.h.timer._idleTimeout, 1500);
    s.bus.emit('closed');
  }
  mock.timers.reset();
  {
    // Date.now() moves between the schedule decision and setTimeout. The delay stays >= 0.
    const s = side(true);
    s.h.watching = true;
    s.h.lastTick = 0;
    s.h.pokeAt = 0;
    s.h.pokeTimer = null;
    const delays = [];
    const origNow = Date.now;
    const origTimeout = global.setTimeout;
    let step = 0;
    const t0 = 1700000000000;
    try {
      Date.now = () => t0 + step++;
      global.setTimeout = (fn, ms) => {
        delays.push(ms);
        return { unref() {}, ref() {} };
      };
      s.h._poke(0);
    } finally {
      Date.now = origNow;
      global.setTimeout = origTimeout;
    }
    assert.ok(delays.length >= 1, 'the poke scheduled a look');
    assert.ok(delays.every((ms) => typeof ms === 'number' && ms >= 0), 'setTimeout delay was ' + delays.join(','));
  }
  console.log('rezume-watch: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

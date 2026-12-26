// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tests for shared/kvm-moves.js: moves summed per turn, held while backed up, flushed before a click.
// Run with: node shared/test/kvm-moves.js
'use strict';

const assert = require('assert');
const { mock } = require('node:test');
const { KvmMoves } = require('../kvm-moves.js');

const turn = () => new Promise((r) => setImmediate(r));
// Keep real event-loop turns, but advance the backlog and radio timers a millisecond
// at a time so each retry can schedule its successor inside the window.
const wait = async (ms) => {
  await turn();
  for (let i = 0; i < ms; i++) mock.timers.tick(1);
};

(async () => {
  // One message per turn, summed.
  {
    const out = [];
    const m = new KvmMoves({ send: (x) => out.push({ ...x }) });
    m.add(1, 2);
    m.add(3, 4);
    assert.deepStrictEqual(out, [], 'not before the turn ends');
    await turn();
    assert.deepStrictEqual(out, [{ dx: 4, dy: 6 }]);
    m.add(1, 1);
    await turn();
    assert.strictEqual(out.length, 2, 'the next turn: the next message');
  }

  // flush: at once (a click goes after the moves before it); drop: forgotten.
  {
    const out = [];
    const m = new KvmMoves({ send: (x) => out.push({ ...x }) });
    m.add(5, 0);
    m.flush();
    assert.deepStrictEqual(out, [{ dx: 5, dy: 0 }]);
    await turn();
    assert.strictEqual(out.length, 1, 'nothing left to send');
    m.add(7, 0);
    m.drop();
    await turn();
    assert.strictEqual(out.length, 1, 'dropped');
  }

  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  // Backed up: summed while it is, then one message once there's room.
  {
    const out = [];
    let backlog = 100000;
    const m = new KvmMoves({ send: (x) => out.push({ ...x }), backlog: () => backlog, limit: () => 16384, maxWait: () => 1000 });
    for (let i = 0; i < 50; i++) {
      m.add(1, 0);
      await wait(1);
    }
    assert.deepStrictEqual(out, [], 'held while backed up');
    backlog = 0;
    await wait(10);
    assert.deepStrictEqual(out, [{ dx: 50, dy: 0 }], 'one message with all of it');
  }

  // Backed up for good: one goes every maxWait, so the pointer still moves.
  // This case only runs on a virtual clock and virtual timers: on real ones a loaded machine
  // starved the 2 ms retries (3 messages twice under load, 2 on an isolated run), so the count
  // measured the machine instead of maxWait.
  {
    const out = [];
    const real = { now: Date.now, setTimeout, clearTimeout, setImmediate, clearImmediate };
    let now = 0;
    let seq = 0;
    const timers = new Map(); // id -> { at, seq, fn }
    const arm = (fn, ms) => {
      const id = { n: ++seq };
      timers.set(id, { at: now + Math.max(0, ms), seq: id.n, fn });
      return id;
    };
    // Fire every timer due by now + ms, earliest first (scheduling order breaks a tie), then move on.
    const advance = (ms) => {
      const target = now + ms;
      for (;;) {
        let next = null;
        for (const [id, t] of timers) {
          if (t.at > target) continue;
          if (!next || t.at < next[1].at || (t.at === next[1].at && t.seq < next[1].seq)) next = [id, t];
        }
        if (!next) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].fn();
      }
      now = target;
    };
    Date.now = () => now;
    global.setTimeout = (fn, ms) => arm(fn, ms);
    global.clearTimeout = (id) => timers.delete(id);
    global.setImmediate = (fn) => arm(fn, 0);
    global.clearImmediate = (id) => timers.delete(id);
    try {
      const m = new KvmMoves({ send: (x) => out.push({ ...x }), backlog: () => 1e6, limit: () => 16384, maxWait: () => 16 });
      const end = now + 200;
      let added = 0;
      while (now < end) {
        m.add(1, 0);
        added++;
        advance(1);
      }
      advance(30);
      // 4-16: one per maxWait over 200 ms is about 13; the range catches a stuck or a never-held pointer.
      assert.ok(out.length >= 4 && out.length <= 16, `about one per 16 ms (${out.length})`);
      assert.strictEqual(out.reduce((s, x) => s + x.dx, 0), added, 'nothing lost');
    } finally {
      Date.now = real.now;
      global.setTimeout = real.setTimeout;
      global.clearTimeout = real.clearTimeout;
      global.setImmediate = real.setImmediate;
      global.clearImmediate = real.clearImmediate;
    }
  }

  // Through Bluetooth: every delay ms, and held (no maxWait) while the radio is behind.
  {
    const out = [];
    let backlog = 0;
    const m = new KvmMoves({ send: (x) => out.push({ ...x }), delay: () => 16, backlog: () => backlog, limit: () => 512 });
    m.add(1, 0);
    await turn();
    assert.strictEqual(out.length, 0, 'waits the delay');
    await wait(25);
    assert.strictEqual(out.length, 1);
    backlog = 1000;
    m.add(1, 0);
    await wait(80);
    assert.strictEqual(out.length, 1, 'held while the radio is behind');
    backlog = 0;
    await wait(25);
    assert.strictEqual(out.length, 2);
  }

  mock.timers.reset();
  console.log('kvm-moves: ok');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

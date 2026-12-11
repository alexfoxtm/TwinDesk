// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A sounding phone notification shown on the Mac holds media quiet until it clears
// (shared/callpause.js): a silent one never pauses, two keep it quiet until both are gone.
'use strict';
const assert = require('assert');
const { CallPause } = require('../callpause.js');

// A fake clock: the resume after a clear fires only when the test advances it.
function fakeClock() {
  let now = 0;
  let seq = 0;
  let timers = [];
  return {
    setTimer(fn, ms) { const t = { at: now + ms, fn, seq: seq++ }; timers.push(t); return t; },
    clearTimer(t) { timers = timers.filter((x) => x !== t); },
    advance(ms) {
      now += ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at || a.seq - b.seq);
        const t = timers[0];
        if (!t || t.at > now) return;
        timers.shift();
        t.fn();
      }
    },
  };
}

const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

function player() {
  const heard = [];
  let plays = true;
  const media = { poll: async () => {}, state: () => ({ playing: plays }), do: (c) => { heard.push(c); plays = c === 'play'; } };
  return { heard, media, isPlaying: () => plays };
}

(async () => {
  assert.equal(typeof CallPause.prototype.onNotifShown, 'function', 'CallPause holds a shown sounding notification');
  assert.equal(typeof CallPause.prototype.onNotifGone, 'function', 'clearing it releases that hold');

  // A sounding notification shown here pauses; clearing it plays again after the resume wait.
  {
    const clock = fakeClock();
    const p = player();
    const cp = new CallPause({ media: () => p.media, on: () => true, soundOn: () => true, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
    cp.onNotifShown('n1');
    await settle();
    assert.deepStrictEqual(p.heard, ['pause']);
    clock.advance(5000); // still shown: no timer releases it early
    await settle();
    assert.deepStrictEqual(p.heard, ['pause']);
    cp.onNotifGone('n1');
    await settle();
    assert.deepStrictEqual(p.heard, ['pause'], 'clearing waits the resume moment before playing');
    clock.advance(1000);
    assert.deepStrictEqual(p.heard, ['pause', 'play']);
  }

  // A silent notification never pauses: nothing shown, nothing to clear, nothing played.
  {
    const clock = fakeClock();
    const p = player();
    const cp = new CallPause({ media: () => p.media, on: () => true, soundOn: () => true, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
    cp.onNotifShown('');
    cp.onNotifShown();
    cp.onNotifGone('nope');
    cp.onNotifGone('');
    await settle();
    clock.advance(5000);
    assert.deepStrictEqual(p.heard, [], 'a silent notification never pauses');
  }

  // Two sounding notifications keep media quiet until both are gone.
  {
    const clock = fakeClock();
    const p = player();
    const cp = new CallPause({ media: () => p.media, on: () => true, soundOn: () => true, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
    cp.onNotifShown('a');
    cp.onNotifShown('b');
    await settle();
    assert.deepStrictEqual(p.heard, ['pause']);
    cp.onNotifGone('a');
    await settle();
    clock.advance(2000);
    await settle();
    assert.deepStrictEqual(p.heard, ['pause'], 'one gone while one shows keeps the pause');
    cp.onNotifGone('b');
    await settle();
    clock.advance(1000);
    assert.deepStrictEqual(p.heard, ['pause', 'play']);
  }

  // A re-post of the same id counts again: one clear of two never resumes early.
  {
    const clock = fakeClock();
    const p = player();
    const cp = new CallPause({ media: () => p.media, on: () => true, soundOn: () => true, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
    cp.onNotifShown('r');
    cp.onNotifShown('r');
    await settle();
    assert.deepStrictEqual(p.heard, ['pause']);
    cp.onNotifGone('r');
    await settle();
    clock.advance(2000);
    await settle();
    assert.deepStrictEqual(p.heard, ['pause']);
    cp.onNotifGone('r');
    await settle();
    clock.advance(1000);
    assert.deepStrictEqual(p.heard, ['pause', 'play']);
  }

  // Calls › Pause off: a shown notification neither pauses nor plays on clear.
  {
    const clock = fakeClock();
    const p = player();
    let allowed = false;
    const cp = new CallPause({ media: () => p.media, on: () => true, soundOn: () => allowed, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
    cp.onNotifShown('n1');
    await settle();
    clock.advance(3000);
    cp.onNotifGone('n1');
    await settle();
    clock.advance(2000);
    assert.deepStrictEqual(p.heard, [], 'a shown notification with Calls › Pause off never pauses');
    allowed = true;
    cp.onNotifShown('n1');
    await settle();
    assert.deepStrictEqual(p.heard, ['pause']);
    cp.onNotifGone('n1');
    await settle();
    clock.advance(1000);
    assert.deepStrictEqual(p.heard, ['pause', 'play']);
  }

  // A call already holding the pause is not played early when the notification clears.
  {
    const clock = fakeClock();
    const p = player();
    const cp = new CallPause({ media: () => p.media, on: () => true, soundOn: () => true, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
    await cp.onCall({ state: 'ringing' });
    assert.deepStrictEqual(p.heard, ['pause']);
    cp.onNotifShown('n1');
    await settle();
    assert.deepStrictEqual(p.heard, ['pause']);
    cp.onNotifGone('n1');
    await settle();
    clock.advance(2000);
    await settle();
    assert.deepStrictEqual(p.heard, ['pause'], 'clearing during a call never plays early');
    await cp.onCall(null);
    clock.advance(1000);
    assert.deepStrictEqual(p.heard, ['pause', 'play']);
  }

  console.log('notif-quiet ok');
})().catch((e) => { console.error(e); process.exit(1); });

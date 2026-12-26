// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Calls › Pause what plays here (shared/callpause.js): pauses only what plays, plays again only what it paused.
'use strict';
const assert = require('assert');
const { CallPause } = require('../callpause.js');

// A fake sound interval: its timers run only when the test advances the clock, so a sound's
// start and end (and the moment after it) are exact.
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

(async () => {
  const log = [];
  let playing = true;
  const media = { poll: async () => {}, state: () => ({ playing }), do: (c) => { log.push(c); playing = c === 'play'; } };
  let on = true;
  const callClock = fakeClock();
  const cp = new CallPause({ media: () => media, on: () => on, setTimer: callClock.setTimer, clearTimer: callClock.clearTimer });
  await cp.onCall({ state: 'ringing' });
  await cp.onCall({ state: 'offhook' });
  assert.deepStrictEqual(log, ['pause']);
  await cp.onCall(null);
  callClock.advance(1100);
  assert.deepStrictEqual(log, ['pause', 'play']);
  // Paused already by you: nothing to pause, nothing played after.
  playing = false; log.length = 0;
  await cp.onCall({ state: 'ringing' });
  await cp.onCall(null);
  callClock.advance(1100);
  assert.deepStrictEqual(log, []);
  // Off: never touched.
  on = false; playing = true;
  await cp.onCall({ state: 'ringing' });
  assert.deepStrictEqual(log, []);

  // A notification that sounded holds the same pause, for the length of its sound.
  {
    const clock = fakeClock();
    const heard = [];
    let plays = true;
    const player = { poll: async () => {}, state: () => ({ playing: plays }), do: (c) => { heard.push(c); plays = c === 'play'; } };
    let allowed = true;
    const np = new CallPause({ media: () => player, on: () => true, soundOn: () => allowed, setTimer: clock.setTimer, clearTimer: clock.clearTimer });

    // The sound starts: media pauses. It ends: media plays again a moment later.
    np.onNotifSound();
    await settle();
    assert.deepStrictEqual(heard, ['pause']);
    clock.advance(1500);
    await settle();
    clock.advance(1000);
    assert.deepStrictEqual(heard, ['pause', 'play']);

    // Calls › Pause off (soundOn false): the sound never pauses, and its end plays nothing.
    allowed = false; heard.length = 0; plays = true;
    np.onNotifSound();
    await settle();
    clock.advance(3000);
    assert.deepStrictEqual(heard, [], 'a sound with Calls › Pause off never pauses');
    // On again: the next sound pauses and releases as before.
    allowed = true; heard.length = 0;
    np.onNotifSound();
    await settle();
    assert.deepStrictEqual(heard, ['pause']);
    clock.advance(1500);
    await settle();
    clock.advance(1000);
    assert.deepStrictEqual(heard, ['pause', 'play']);

    // A call already holds the pause: the notification ending must not play early.
    heard.length = 0; plays = true;
    await np.onCall({ state: 'ringing' });
    assert.deepStrictEqual(heard, ['pause']);
    np.onNotifSound();
    await settle();
    clock.advance(1500);
    await settle();
    clock.advance(1000);
    assert.deepStrictEqual(heard, ['pause']);
    // The call ending is what plays it again.
    await np.onCall(null);
    clock.advance(1000);
    assert.deepStrictEqual(heard, ['pause', 'play']);
  }

  // Mac Direct mode: CallMedia answers a call, so this CallPause gets no call events. A sound may
  // still hold a pause, but it must neither take the call's pause nor play while the call holds it.
  // (The old wiring paused twice, and the second pause played on call end without checking.)
  {
    const clock = fakeClock();
    const heard = [];
    let plays = true;
    const player = { poll: async () => {}, state: () => ({ playing: plays }), do: (c) => { heard.push(c); plays = c === 'play'; } };
    let callHolds = false;
    const np = new CallPause({ media: () => player, on: () => true, blocked: () => callHolds, setTimer: clock.setTimer, clearTimer: clock.clearTimer });

    // A sound pauses, then a call starts before it ends: the call owns the pause now.
    np.onNotifSound();
    await settle();
    assert.deepStrictEqual(heard, ['pause']);
    callHolds = true;
    clock.advance(1500); // the sound ends
    await settle();
    clock.advance(5000); // its resume would have fired many times: never during the call
    await settle();
    assert.deepStrictEqual(heard, ['pause'], 'a call holding the pause is never played early');
    callHolds = false; // the call ends: the sound no longer owes a play
    clock.advance(1000);
    assert.deepStrictEqual(heard, ['pause'], 'the call ending does not play what the sound paused');

    // A sound during the call does not take the pause the call already holds.
    heard.length = 0; plays = false; callHolds = true;
    np.onNotifSound();
    await settle();
    clock.advance(2000);
    await settle();
    assert.deepStrictEqual(heard, []);
  }

  // A call that ends while a sound still holds the pause: the sound's end is what plays it.
  {
    const clock = fakeClock();
    const heard = [];
    let plays = true;
    const player = { poll: async () => {}, state: () => ({ playing: plays }), do: (c) => { heard.push(c); plays = c === 'play'; } };
    const np = new CallPause({ media: () => player, on: () => true, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
    await np.onCall({ state: 'ringing' });
    assert.deepStrictEqual(heard, ['pause']);
    np.onNotifSound();
    await settle();
    await np.onCall(null); // the call ends first
    clock.advance(1000);
    assert.deepStrictEqual(heard, ['pause'], 'a call ending does not play what the sound still holds');
    clock.advance(500); // the sound ends 1500 after it started
    await settle();
    clock.advance(1000);
    assert.deepStrictEqual(heard, ['pause', 'play']);
  }
  console.log('callpause ok');
})().catch((e) => { console.error(e); process.exit(1); });

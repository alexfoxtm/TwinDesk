// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The cable sessions of the iPhones and iPads on this computer (shared/ios-cable.js): one session per
// device, a borrowed one while its window is open, and our own closed after the idle wait.
// Run with: node shared/test/ios-cable.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');

const iosusbPath = require.resolve('../iosusb.js');

// The USB helper's screen, stubbed: no child process, and stop() closes it the way IosUsbScreen does.
class FakeScreen extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.opts = opts;
    this.closed = false;
    this.started = false;
    this.stops = 0;
    this.controlled = true;
    FakeScreen.made.push(this);
  }

  start() {
    this.started = true;
    return Promise.resolve();
  }

  stop() {
    this.stops++;
    if (this.closed) return;
    this.closed = true;
    this.emit('closed', 'stopped');
  }
}
FakeScreen.made = [];

const realSetTimeout = global.setTimeout;
const realClearTimeout = global.clearTimeout;
let timers = [];

function fakeTimers() {
  timers = [];
  global.setTimeout = (fn, ms) => {
    const t = { fn, ms, cleared: false, unref() { return this; } };
    timers.push(t);
    return t;
  };
  global.clearTimeout = (t) => { if (t) t.cleared = true; };
}

function restoreTimers() {
  global.setTimeout = realSetTimeout;
  global.clearTimeout = realClearTimeout;
}

const pending = () => timers.filter((t) => !t.cleared);

function fire() {
  for (const t of pending()) {
    t.cleared = true;
    t.fn();
  }
}

// The promise callbacks of start().then(...) run before this returns.
const tick = () => new Promise((resolve) => resolve());

// Each case starts with no screens and no timers from another.
async function run(S, fn) {
  FakeScreen.made = [];
  timers = [];
  await fn(S);
}

async function onePerDevice(S) {
  const s = new S();
  const a = s.use('A');
  await tick();
  const b = s.use('A');
  assert.strictEqual(a, b, 'one session per device');
  assert.strictEqual(FakeScreen.made.length, 1);
  assert.strictEqual(a.started, true);
  assert.strictEqual(s.watched.get('A'), 2);
  s.release('A');
}

async function borrowedStays(S) {
  const win = new FakeScreen({ id: 'B' });
  const s = new S({ borrow: (udid) => (udid === 'B' ? win : null) });
  const b = s.use('B');
  await tick();
  assert.strictEqual(b, win, 'the window\'s session is borrowed, not a second stream');
  assert.strictEqual(FakeScreen.made.length, 1);
  assert.strictEqual(s.own.size, 0);
  s.unuse('B');
  fire();
  assert.strictEqual(win.closed, false, 'a borrowed session stays while its window is open');
  assert.strictEqual(pending().length, 0, 'no idle timer for a borrowed session');

  win.closed = true;
  const own = s.current('B');
  await tick();
  assert.notStrictEqual(own, win, 'a closed borrowed session gives way to our own');
  assert.strictEqual(FakeScreen.made.length, 2);
  s.release('B');
}

async function idleCloses(S) {
  const s = new S();
  const a = s.use('C');
  await tick();
  s.unuse('C');
  const t = pending();
  assert.strictEqual(t.length, 1, 'unwatched: one idle timer');
  assert.strictEqual(t[0].ms, 30000);
  assert.strictEqual(a.closed, false, 'not before the idle wait');
  fire();
  assert.strictEqual(a.closed, true, 'an unwatched session this computer opened closes after the idle wait');
  assert.strictEqual(s.own.has('C'), false);
}

async function watchedKeeps(S) {
  const s = new S();
  const a = s.use('D');
  s.use('D');
  await tick();
  s.unuse('D');
  assert.strictEqual(pending().length, 0, 'still watched: no idle timer');
  fire();
  assert.strictEqual(a.closed, false);

  s.unuse('D');
  assert.strictEqual(pending().length, 1);
  s.use('D');
  assert.strictEqual(pending().length, 0, 'watched again: the idle timer is cancelled');
  fire();
  assert.strictEqual(a.closed, false);
  s.release('D');
}

async function currentDoesNotCount(S) {
  const s = new S();
  s.use('E');
  await tick();
  s.current('E');
  assert.strictEqual(s.watched.get('E'), 1, 'current() is not counted again');
  s.unuse('E');
  assert.strictEqual(pending().length, 1, 'one unwatch is enough');
}

async function releaseAndSet(S) {
  const s = new S();
  const f = s.use('F');
  const g = s.use('G');
  await tick();
  s.release('F');
  assert.strictEqual(f.closed, true, 'the window opened: our own session gives way');
  assert.strictEqual(s.own.has('F'), false);
  s.set(['G']);
  assert.strictEqual(g.closed, false);
  s.set([]);
  assert.strictEqual(g.closed, true, 'a device that left the cable closes');
}

async function closedIsReplaced(S) {
  const s = new S();
  const a = s.use('H');
  await tick();
  a.stop();
  assert.strictEqual(s.own.has('H'), false);
  const b = s.use('H');
  await tick();
  assert.notStrictEqual(a, b);
  assert.strictEqual(FakeScreen.made.length, 2);
  s.release('H');
}

async function main() {
  require.cache[iosusbPath] = {
    id: iosusbPath,
    filename: iosusbPath,
    loaded: true,
    exports: { IosUsbScreen: FakeScreen },
  };
  const { IosCableSessions } = require('../ios-cable.js');
  fakeTimers();
  try {
    await run(IosCableSessions, onePerDevice);
    await run(IosCableSessions, borrowedStays);
    await run(IosCableSessions, idleCloses);
    await run(IosCableSessions, watchedKeeps);
    await run(IosCableSessions, currentDoesNotCount);
    await run(IosCableSessions, releaseAndSet);
    await run(IosCableSessions, closedIsReplaced);
  } finally {
    restoreTimers();
    delete require.cache[iosusbPath];
  }
  console.log('ios-cable: passed');
}

main().catch((e) => {
  restoreTimers();
  console.error(e);
  process.exit(1);
});

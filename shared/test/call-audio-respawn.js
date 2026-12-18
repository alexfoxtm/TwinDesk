// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/callaudio.js: a helper that exits on its own (Apple's IOBluetooth raising inside it) is
// started again with the same bounded retry a dropped link uses, and _send is not left dropping
// commands at a null process. No phone, Bluetooth or helper binary: spawn and its streams are faked.
// Run: node shared/test/call-audio-respawn.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('module');

const procs = [];
function fakeProc() {
  const p = new EventEmitter();
  p.written = [];
  p.stdin = new EventEmitter();
  p.stdin.write = (s) => p.written.push(JSON.parse(String(s)));
  p.stdout = new EventEmitter();
  p.stderr = new EventEmitter();
  p.kill = () => {};
  procs.push(p);
  return p;
}

// callaudio reads these three at load or spawn: a helper that exists, a fake spawn, and a
// readline that only has to accept the line handler.
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'fs') return { existsSync: () => true };
  if (id === 'child_process') return { spawn: () => fakeProc() };
  if (id === 'readline') return { createInterface: () => ({ on() {} }) };
  return load.call(this, id, ...args);
};
const { create } = require('../../mac/callaudio.js');
Module._load = load;

// The retry waits (5 s and up) in a queue the test runs at once.
const timers = [];
const realSetTimeout = global.setTimeout;
const realClearTimeout = global.clearTimeout;
global.setTimeout = (fn, ms) => {
  const t = { fn, ms, cleared: false, unref() {} };
  timers.push(t);
  return t;
};
global.clearTimeout = (t) => { if (t) t.cleared = true; };
function nextTimer() {
  const t = timers.find((x) => !x.cleared);
  assert.ok(t, 'a retry is scheduled');
  t.cleared = true;
  t.fn();
}

try {
  const audio = create({ device: () => '', save: () => {} });
  audio.start('Phone');
  assert.strictEqual(procs.length, 1, 'the helper starts once');
  assert.deepStrictEqual(procs[0].written, [{ cmd: 'info' }]);
  audio._line(JSON.stringify({ ev: 'state', state: 'connected' }));
  assert.strictEqual(audio.state, 'ready');

  // The helper dies inside Apple's framework: no exit was asked for.
  procs[0].emit('exit', 1, null);
  assert.strictEqual(audio.proc, null, 'the dead helper is let go');
  assert.strictEqual(audio.state, 'failed', 'the crash shows as failed');

  nextTimer();
  assert.strictEqual(procs.length, 2, 'the helper starts again');
  assert.strictEqual(audio.proc, procs[1], 'the new helper is the live one');
  assert.deepStrictEqual(procs[1].written, [{ cmd: 'info' }], 'the info goes to the new helper');

  // _send no longer drops: the new helper gets the next command too.
  audio.mute(true);
  assert.deepStrictEqual(procs[1].written, [{ cmd: 'info' }, { cmd: 'mute', on: true }]);

  // And the state comes back from the new helper.
  audio._line(JSON.stringify({ ev: 'state', state: 'connecting' }));
  assert.strictEqual(audio.state, 'connecting');
  audio._line(JSON.stringify({ ev: 'state', state: 'connected' }));
  assert.strictEqual(audio.state, 'ready');

  // Bounded: after the last wait, one more crash schedules nothing.
  for (let i = 0; i < 5; i++) {
    procs[procs.length - 1].emit('exit', 1, null);
    nextTimer();
  }
  procs[procs.length - 1].emit('exit', 1, null);
  assert.ok(!timers.some((x) => !x.cleared), 'no retry after the last one');
} finally {
  global.setTimeout = realSetTimeout;
  global.clearTimeout = realClearTimeout;
}

console.log('call-audio-respawn ok');

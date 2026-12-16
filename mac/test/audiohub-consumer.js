// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/audiohub.js: capture stops with its last consumer. A window that closed (or crashed) is
// dropped, and when it was the last one the helper is told to stop and the Mac is unmuted again.
// A release while the capture was still starting also wins: the helper is turned off after it.
// The same when the helper exits: it is not capturing, so the mute goes.
// Run: node mac/test/audiohub-consumer.js
'use strict';

const assert = require('assert');
const Module = require('module');
const { EventEmitter } = require('events');

const osa = []; // every osascript call, so no real sound device is touched
const fakeCp = {
  execFile: (file, args, cb) => { osa.push(args[args.length - 1]); if (cb) setImmediate(cb, null); },
  execFileSync: (file, args) => { osa.push(args[args.length - 1]); },
};
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'child_process') return fakeCp;
  return load.call(this, id, ...args);
};
const { AudioHub } = require('../audiohub.js');
Module._load = load;

const tick = () => new Promise((r) => setImmediate(r));
class FakeHelper extends EventEmitter {
  constructor() { super(); this.calls = []; this.pending = []; }
  request(cmd, args) {
    this.calls.push({ cmd, ...args });
    const d = {};
    d.promise = new Promise((resolve) => { d.resolve = resolve; });
    this.pending.push(d);
    return d.promise;
  }
  settle() { for (const d of this.pending.splice(0)) d.resolve({ ok: true }); }
}

(async () => {
  // The last window is gone: capture off, unmuted.
  {
    osa.length = 0;
    const helper = new FakeHelper();
    const hub = new AudioHub(helper, () => ({ audio: { muteLocal: true } }));
    const wc = { dead: false, isDestroyed() { return this.dead; }, send: () => {} };
    const acq = hub.acquire('audio', wc);
    helper.settle();
    assert.strictEqual(await acq, true, 'capturing');
    assert.deepStrictEqual(helper.calls.shift(), { cmd: 'audioCapture', on: true });
    assert.strictEqual(osa.pop(), 'set volume with output muted', 'this Mac is muted while it captures');
    wc.dead = true; // the window closed or its renderer crashed, without a release
    helper.emit('pcm', Buffer.alloc(16));
    await tick();
    assert.deepStrictEqual(helper.calls.shift(), { cmd: 'audioCapture', on: false }, 'the helper stops');
    assert.strictEqual(hub.capturing, false);
    assert.strictEqual(hub.consumers.size, 0);
    assert.strictEqual(osa.pop(), 'set volume without output muted', 'and the Mac is unmuted');
  }

  // Released while the capture was starting: the off request comes after the on one.
  {
    osa.length = 0;
    const helper = new FakeHelper();
    const hub = new AudioHub(helper, () => ({ audio: { muteLocal: false } }));
    const wc = { isDestroyed: () => false, send: () => {} };
    const acq = hub.acquire('audio', wc);
    hub.release('audio'); // the switch went off meanwhile
    helper.settle();
    await acq;
    await tick();
    assert.deepStrictEqual(helper.calls.map((c) => c.on), [true, false], 'on, then off again');
    assert.strictEqual(hub.capturing, false);
  }

  // The helper exits while this Mac is muted for it: the mute goes.
  {
    osa.length = 0;
    const helper = new FakeHelper();
    const hub = new AudioHub(helper, () => ({ audio: { muteLocal: true } }));
    const wc = { isDestroyed: () => false, send: () => {} };
    const acq = hub.acquire('audio', wc);
    helper.settle();
    await acq;
    assert.strictEqual(osa.pop(), 'set volume with output muted');
    helper.emit('exit', 1);
    assert.strictEqual(osa.pop(), 'set volume without output muted', 'unmuted after the helper went');
    hub.release('audio');
  }

  console.log('audiohub-consumer: passed');
})().catch((e) => { console.error(e); process.exit(1); });

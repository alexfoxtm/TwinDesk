// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function fixture(t) {
  const pending = [], playing = [];
  let devicechange;
  const mediaDevices = {
    addEventListener(name, fn) { if (name === 'devicechange') devicechange = fn; },
    enumerateDevices: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
  };
  class AudioContext {
    constructor({ sinkId }) { this.sinkId = sinkId; }
    createMediaStreamSource() { return this; }
    createDelay() { return { connect: this.connect, delayTime: {} }; }
    createGain() { return { connect: this.connect, gain: {} }; }
    connect(node) { return node; }
    async resume() { playing.push(this.sinkId); }
    async close() {}
  }
  const window = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../sound-outs.js'), 'utf8'), {
    window, navigator: { mediaDevices }, Audio: class { async play() {} }, AudioContext, setInterval, clearInterval,
  });
  const outs = window.SoundOuts.create(() => {});
  t.after(() => outs.stop());
  outs.route({ outs: [{ id: 'usb', vol: 0.6 }] });
  return { outs, pending, playing, devicechange };
}

const speakers = [{ kind: 'audiooutput', deviceId: 'usb', label: 'USB speaker' }];

test('overlapping play and watch keep the saved receive route in either order', async (t) => {
  for (const watchFirst of [false, true]) {
    const { outs, pending, playing } = fixture(t);
    const both = watchFirst ? [outs.watch(), outs.play({})] : [outs.play({}), outs.watch()];
    pending[0].resolve(speakers);
    // A redundant lookup, if started, cannot invalidate the usable output.
    pending[1]?.reject(new Error('speaker query unavailable'));
    await Promise.all(both);
    assert.deepEqual(playing, ['usb'], 'the saved speaker starts exactly once');
  }
});

test('device changes force a fresh list and late results cannot restart stopped playback', async (t) => {
  const { outs, pending, playing, devicechange } = fixture(t);
  const bluetooth = ['default', 'bt'].map((deviceId) => ({ kind: 'audiooutput', deviceId, label: 'Buds (Bluetooth)' }));
  const watch = outs.watch();
  pending.shift().resolve(bluetooth);
  await watch;
  assert.ok(outs.info().outs[0].def);
  const play = outs.play({});
  outs.stop();
  const changed = devicechange();
  pending.pop().reject(new Error('device removed'));
  await changed;
  pending.shift().resolve([...bluetooth, ...speakers]);
  await play;
  assert.ok(!outs.info().outs.some((o) => o.def), 'no stale Bluetooth default');
  const stopped = [outs.play({}), outs.watch()];
  outs.stop();
  for (const request of pending) request.resolve(speakers);
  await Promise.all(stopped);
  assert.deepEqual(playing, []);
});

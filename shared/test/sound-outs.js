// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

test('a send-side speaker refresh overlapping play restores the saved receive route', async (t) => {
  const pending = [], playing = [];
  const mediaDevices = {
    addEventListener() {},
    enumerateDevices: () => new Promise((resolve) => pending.push(resolve)),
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
  const play = outs.play({});
  const watch = outs.watch();
  const speakers = [{ kind: 'audiooutput', deviceId: 'usb', label: 'USB speaker' }];
  pending[0](speakers);
  await play;
  assert.deepEqual(playing, [], 'play ignores its superseded enumeration');
  pending[1](speakers);
  await watch;
  assert.deepEqual(playing, ['usb'], 'the latest enumeration starts the selected speaker');
});

// TwinDesk — GPL-3.0, see LICENSE.
// Run with node --test mac/test/mac-direct7-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');
const { collision } = require('../folder-sync');

test('PCM wraps in stereo, drops old frames and primes again only after an underrun', () => {
  let player;
  vm.runInNewContext(fs.readFileSync(require.resolve('../pcm-worklet'), 'utf8'), {
    AudioWorkletProcessor: class { port = {}; },
    registerProcessor(name, Player) { player = new Player(); },
  });
  const play = (n) => {
    const channels = [new Float32Array(n).fill(-1), new Float32Array(n).fill(-1)];
    player.process([], [channels]);
    return channels;
  };
  // Leave the read and write heads 480 frames short of the end of the ring.
  player.push(new Float32Array(47520 * 2).fill(1));
  assert.equal(player.n, 1920);
  assert.equal(play(1920)[0][1919], 1);
  assert.equal(player.primed, true);
  assert.equal(play(1)[0][0], 0);
  player.push(Float32Array.of(2, 3, 99)); // no right channel for the last sample
  assert.equal(play(1)[0][0], 0);
  const packet = Float32Array.from({ length: 959 * 2 }, (_, i) => i + 4);
  player.push(packet);
  const [left, right] = play(961);
  for (let i = 0; i < 960; i++) {
    assert.equal(left[i], 2 * i + 2);
    assert.equal(right[i], 2 * i + 3);
  }
  assert.deepEqual([left[960], right[960], player.primed], [0, 0, false]);
});

test('folder sync ignores the exact name but reports the first case or NFC collision on each scan', t => {
  const names = ['Café.jpg', 'Other.jpg'];
  t.mock.method(fs, 'readdirSync', () => names);
  assert.equal(collision('photos', 'Café.jpg'), null);
  names.push('Cafe\u0301.jpg', 'CAFÉ.JPG');
  assert.equal(collision('photos', 'Café.jpg'), 'Cafe\u0301.jpg');
  assert.equal(collision('photos', 'CAFÉ.JPG'), 'Café.jpg');
});

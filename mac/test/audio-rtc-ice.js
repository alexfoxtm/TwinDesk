// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/audio-rtc.js: the other computer's network candidates may come at any moment while its sound is
// being answered. Each one reaches the connection, also one that comes while the earlier ones are
// still being added. The renderer runs in a vm context with a fake RTCPeerConnection.
// Run: node mac/test/audio-rtc-ice.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const P = require('../../shared/protocol.js');

const tick = () => new Promise((r) => setImmediate(r));

(async () => {
  const on = {};
  const added = [];
  const waiting = []; // each addIceCandidate, until the test lets it finish
  class RTCPeerConnection {
    async setRemoteDescription() {}
    async createAnswer() { return { sdp: 'answer' }; }
    async setLocalDescription(d) { this.localDescription = d; }
    addIceCandidate(c) {
      added.push(c);
      return new Promise((r) => waiting.push(r));
    }
    close() {}
  }
  const states = [];
  const window = {
    MacShareProtocol: P,
    SoundOuts: { create: () => ({ play() {}, stop() {}, volume() {}, route() {} }) },
    audioApi: { on: (ch, fn) => { on[ch] = fn; }, send() {}, state: (s) => states.push(s) },
  };
  const src = fs.readFileSync(path.join(__dirname, '..', 'audio-rtc.js'), 'utf8');
  vm.runInNewContext(src, { window, RTCPeerConnection, console });

  const ice = (candidate) => on.remote({ t: P.T.AUDIO_ICE, dir: 'w2m', session: 3, candidate });
  on.recv({ session: 3, sdp: 'offer', ice: null });
  ice('a'); // before the answer
  await tick();
  assert.deepStrictEqual(added, ['a'], 'the earlier candidate is being added');
  ice('b'); // while it is
  for (let i = 0; i < 3; i++) {
    waiting.splice(0).forEach((done) => done());
    await tick();
  }
  assert.deepStrictEqual(added, ['a', 'b'], 'the one that came meanwhile is added too');
  ice('c');
  assert.deepStrictEqual(added, ['a', 'b', 'c']);
  assert.deepStrictEqual(states, []);
  console.log('audio-rtc-ice: passed');
})().catch((e) => { console.error(e); process.exit(1); });

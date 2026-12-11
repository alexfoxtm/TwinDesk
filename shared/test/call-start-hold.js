// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Once the call's sound has reached this computer, the 1.2-second call-start timer must not
// pull it back after the person moves it to the phone (handset/speaker picker closes the voice
// link before the timer fires). Uses the real PhoneHub timer with a fake helper.
// Run: node shared/test/call-start-hold.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PhoneHub } = require('../phonehub.js');
const P = require('../protocol.js');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class FakeAudio extends EventEmitter {
  constructor() {
    super();
    this._here = false;
    this.sent = [];
  }

  get view() {
    return { state: 'ready', here: this._here };
  }

  transfer(here) {
    this.sent.push(here ? 'here' : 'phone');
  }

  start() {}
  stop() {}
  idle() {}

  setHere(v) {
    this._here = !!v;
    this.emit('change');
  }
}

function fixture() {
  const server = new EventEmitter();
  const ctx = { deviceId: 'phone', os: P.OS.ANDROID, ws: { readyState: 1 } };
  server.current = ctx;
  server.sendToClient = () => {};
  const settings = { hub: { calls: true, callAudio: true } };
  const fake = new FakeAudio();
  const hub = new PhoneHub({ server, getSettings: () => settings, save: () => {}, audio: () => fake });
  hub.applyAudio();
  assert.ok(hub.audio === fake, 'the fake helper is wired');
  return {
    hub, fake, ctx,
    offhook() {
      server.emit(`t:${P.T.CALL_STATE}`, { state: 'offhook' }, ctx, ctx.ws);
    },
    idle() {
      server.emit(`t:${P.T.CALL_STATE}`, { state: 'idle' }, ctx, ctx.ws);
    },
  };
}

(async () => {
  // The sound reaches here, then the person picks handset/speaker before the timer fires:
  // the timer must not send here again.
  {
    const { hub, fake, offhook } = fixture();
    assert.strictEqual(hub.audio.view.here, false);
    offhook();
    fake.setHere(true); // sco open: audio reaches the Mac
    assert.strictEqual(hub.hadHere, true, 'the startup timer remembers audio that reached here');
    fake.setHere(false); // the handset/speaker picker closes the link, sending nothing
    assert.strictEqual(hub.audio.view.here, false);
    await sleep(1400);
    assert.deepStrictEqual(fake.sent, [], 'no startup here after a phone-side close');
  }

  // The Mac's Sound on the phone button still moves the sound once and stays there.
  {
    const { hub, fake, offhook } = fixture();
    offhook();
    hub.act({ do: 'audio', a: 'phone' });
    assert.deepStrictEqual(fake.sent, ['phone'], 'Sound on the phone sends phone once');
    await sleep(1400);
    assert.deepStrictEqual(fake.sent, ['phone'], 'no startup here after an intentional move');
  }

  console.log('call-start-hold ok');
})().catch((err) => { console.error(err); process.exitCode = 1; });

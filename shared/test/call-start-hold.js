// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Once the call's sound has reached this computer, the 1.2-second call-start timer must not
// pull it back after the person moves it to the phone (handset/speaker picker closes the voice
// link before the timer fires). Runs PhoneHub timers on a test clock with a fake helper.
// Run: node shared/test/call-start-hold.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PhoneHub } = require('../phonehub.js');
const P = require('../protocol.js');
const { mock } = require('node:test');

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
    hub, fake, ctx, server,
    offhook(more) {
      server.emit(`t:${P.T.CALL_STATE}`, { state: 'offhook', ...more }, ctx, ctx.ws);
    },
    idle() {
      server.emit(`t:${P.T.CALL_STATE}`, { state: 'idle' }, ctx, ctx.ws);
    },
  };
}

async function advance(ms) {
  mock.timers.tick(ms);
  await new Promise(resolve => setImmediate(resolve));
}

(async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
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
    await advance(1400);
    assert.deepStrictEqual(fake.sent, [], 'no startup here after a phone-side close');
  }

  // The Mac's Sound on the phone button still moves the sound once and stays there.
  {
    const { hub, fake, offhook } = fixture();
    offhook();
    hub.act({ do: 'audio', a: 'phone' });
    assert.deepStrictEqual(fake.sent, ['phone'], 'Sound on the phone sends phone once');
    await advance(1400);
    assert.deepStrictEqual(fake.sent, ['phone'], 'no startup here after an intentional move');
  }

  // 1: a plain off-hook call gets its here after 1.2 s.
  {
    const { fake, offhook } = fixture();
    offhook();
    await advance(1400);
    assert.deepStrictEqual(fake.sent, ['here'], 'a new call sends here once');
  }

  // 2: a second off-hook report with the number keeps the timer (the regression).
  {
    const { hub, fake, offhook } = fixture();
    offhook();
    await advance(100);
    offhook({ number: '+15550100' });
    assert.strictEqual(hub.call.number, '+15550100');
    await advance(1400);
    assert.deepStrictEqual(fake.sent, ['here'], 'the number arriving does not cancel the pull');
  }

  // 3: the same refresh after the sound reached here sends nothing.
  {
    const { fake, offhook } = fixture();
    offhook();
    fake.setHere(true);
    offhook({ number: '+15550100' });
    fake.setHere(false);
    await advance(1400);
    assert.deepStrictEqual(fake.sent, [], 'no here when the sound was already here');
  }

  // 4: the call after an ended one gets its here.
  {
    const { fake, offhook, idle } = fixture();
    offhook();
    fake.setHere(true);
    fake.setHere(false);
    idle();
    offhook();
    await advance(1400);
    assert.deepStrictEqual(fake.sent, ['here'], 'the next call still sends here');
  }

  // 5: a timer set for an ended call does nothing for the next one.
  {
    const { fake, offhook, idle } = fixture();
    offhook();
    idle();
    await advance(600);
    offhook();
    await advance(900);
    assert.deepStrictEqual(fake.sent, [], 'the ended call\'s timer is stale');
    await advance(600);
    assert.deepStrictEqual(fake.sent, ['here'], 'the next call\'s own timer sends here');
  }

  // 6: a timer set before a new phone session does nothing in it.
  {
    const { fake, offhook, ctx, server } = fixture();
    offhook();
    server.emit('closed', ctx);
    server.emit('client', ctx);
    await advance(600);
    offhook();
    await advance(900);
    assert.deepStrictEqual(fake.sent, [], 'the earlier session\'s timer is stale');
    await advance(600);
    assert.deepStrictEqual(fake.sent, ['here'], 'the new session\'s timer sends here');
  }

  console.log('call-start-hold ok');
})().catch((err) => { console.error(err); process.exitCode = 1; }).finally(() => mock.timers.reset());

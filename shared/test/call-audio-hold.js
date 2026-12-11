// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone-side voice link close never asks for the call's sound back: the handset/speaker
// picker closes the link with the same { ev: 'sco', open: false } as a dropped link, without
// a transfer(false), so a close only marks the sound away until the person moves it. A move
// to the phone made here stays there for this call, and the next call comes back here.
// Run: node shared/test/call-audio-hold.js
'use strict';

const assert = require('node:assert/strict');
const { create } = require('../../mac/callaudio.js');

function fake() {
  const audio = create({ device: () => '', save: () => {} });
  const sent = [];
  audio.proc = { stdin: { write: (s) => sent.push(JSON.parse(String(s))) } };
  audio.state = 'ready';
  return { audio, sent };
}

// The phone picks handset/speaker while the sound is here: the link closes, nothing is sent back.
{
  const { audio, sent } = fake();
  audio.here = true;
  audio._line(JSON.stringify({ ev: 'sco', open: false }));
  assert.strictEqual(audio.here, false);
  assert.deepStrictEqual(sent, [], 'a phone-side close sends nothing');
  audio._line(JSON.stringify({ ev: 'sco', open: true }));
  assert.strictEqual(audio.here, true);
  audio._line(JSON.stringify({ ev: 'sco', open: false }));
  assert.strictEqual(audio.here, false);
  assert.deepStrictEqual(sent, [], 'the next phone-side close still sends nothing');
}

// Moved to the phone on purpose: a close stays there, with no ask for it back.
{
  const { audio, sent } = fake();
  audio.here = true;
  audio.transfer(false);
  assert.strictEqual(audio.here, false);
  assert.deepStrictEqual(sent, [{ cmd: 'phone' }]);
  audio._line(JSON.stringify({ ev: 'sco', open: false }));
  assert.deepStrictEqual(sent, [{ cmd: 'phone' }], 'an intentional move is not asked back');
}

// The call ending brings the sound back for the next one.
{
  const { audio, sent } = fake();
  audio.transfer(false);
  sent.length = 0;
  audio.idle();
  assert.deepStrictEqual(sent, [{ cmd: 'here' }], 'the next call comes back here');
}

console.log('call-audio-hold ok');

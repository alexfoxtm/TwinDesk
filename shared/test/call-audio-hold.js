// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The calls' sound stays on this Mac when the phone drops the voice link first: the
// hands-free asks for it again instead of leaving the call on the phone. A move to the
// phone made here stays there for this call, and the next call comes back here.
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

// The phone drops the voice link while the sound is here: asked for again, on this call and the next drop.
{
  const { audio, sent } = fake();
  audio.here = true;
  audio._line(JSON.stringify({ ev: 'sco', open: false }));
  assert.deepStrictEqual(sent, [{ cmd: 'here' }], 'a dropped voice link is asked for again');
  audio._line(JSON.stringify({ ev: 'sco', open: true }));
  assert.strictEqual(audio.here, true);
  audio._line(JSON.stringify({ ev: 'sco', open: false }));
  assert.deepStrictEqual(sent, [{ cmd: 'here' }, { cmd: 'here' }], 'the next drop is held again');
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

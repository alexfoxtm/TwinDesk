// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Role swap (shared/protocol.js): pins P.newRoleSwapState and P.swapRole, the translation an
// app in its non-native role applies to every message it sends and receives.
// Run with: node shared/test/role-swap.js
'use strict';

const assert = require('assert');
const P = require('../protocol.js');

const EMPTY = { audio: false, name: '', width: 0, height: 0 };

// A message that passes through comes back as the same value, alone.
function passes(msg) {
  const st = P.newRoleSwapState();
  const out = P.swapRole(msg, st);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0], msg);
  return { out, st };
}

// 1–2. Fresh state.
assert.deepStrictEqual(P.newRoleSwapState('Desk'), { audio: false, name: 'Desk', width: 0, height: 0 });
assert.deepStrictEqual(P.newRoleSwapState(), EMPTY);

// 3–5. Not a typed message.
passes(null);
passes({ n: 1 });
passes({ t: 1, n: 1 });

// 6–7. App-window streams keep their names; a truthy win is checked before the type map.
{
  const msg = { t: 'rtc.offer', win: 1, sdp: 'keep' };
  passes(msg);
  assert.strictEqual(msg.t, 'rtc.offer');
}
{
  const msg = { t: 'rtc.offer', kind: 'window', sdp: 'keep' };
  passes(msg);
  assert.strictEqual(msg.t, 'rtc.offer');
}

// 8. A window's stream.info passes and leaves the state alone.
{
  const msg = { t: 'stream.info', win: 1, audio: true, width: 9, height: 8 };
  const { st } = passes(msg);
  assert.deepStrictEqual(st, EMPTY);
}

// 9. A dir field outside audio.* is not flipped.
{
  const msg = { t: 'hello', dir: 'm2w', n: 1 };
  passes(msg);
  assert.strictEqual(msg.dir, 'm2w');
}

// 10. Only dir m2w and w2m flip.
{
  const msg = { t: 'audio.level', dir: 'host', n: 1 };
  passes(msg);
  assert.strictEqual(msg.dir, 'host');
}

// 11. stream.info folds into the state and sends nothing.
{
  const st = P.newRoleSwapState('Desk');
  assert.deepStrictEqual(P.swapRole({ t: 'stream.info', audio: 1, width: 10.9, height: '4' }, st), []);
  assert.deepStrictEqual(st, { audio: true, name: 'Desk', width: 10, height: 4 });
}
{
  const st = P.newRoleSwapState();
  assert.deepStrictEqual(P.swapRole({ t: 'stream.info', audio: 0 }, st), []);
  assert.deepStrictEqual(st, EMPTY);
}

// 12. Audio direction flips into a new object.
{
  const msg = { t: 'audio.play', dir: 'm2w', id: 7 };
  const out = P.swapRole(msg, P.newRoleSwapState());
  assert.deepStrictEqual(out, [{ t: 'audio.play', dir: 'w2m', id: 7 }]);
  assert.strictEqual(out[0] !== msg, true);
}
{
  const msg = { t: 'audio.play', dir: 'w2m', id: 7 };
  const out = P.swapRole(msg, P.newRoleSwapState());
  assert.deepStrictEqual(out, [{ t: 'audio.play', dir: 'm2w', id: 7 }]);
  assert.strictEqual(out[0] !== msg, true);
}

// 13. rtc.offer crosses to rtc2.offer; no audio seen, so kind is screen.
{
  const msg = { t: 'rtc.offer', sdp: 'v=0' };
  const out = P.swapRole(msg, P.newRoleSwapState());
  assert.deepStrictEqual(out, [{ t: 'rtc2.offer', sdp: 'v=0', kind: 'screen' }]);
  assert.strictEqual(out[0] !== msg, true);
}

// 14. A stream.info with audio before the offer makes kind screen+audio.
{
  const st = P.newRoleSwapState('Desk');
  assert.deepStrictEqual(P.swapRole({ t: 'stream.info', audio: true, width: 100, height: 50 }, st), []);
  assert.deepStrictEqual(P.swapRole({ t: 'rtc.offer', sdp: 'v=1' }, st),
    [{ t: 'rtc2.offer', sdp: 'v=1', kind: 'screen+audio' }]);
}

// 15. rtc2.offer splits into stream.info and rtc.offer; only the stream.info width is truncated.
{
  const out = P.swapRole(
    { t: 'rtc2.offer', kind: 'screen+audio', width: 1920.7, height: 1080, sdp: 'v=0' },
    P.newRoleSwapState('Desk'));
  assert.deepStrictEqual(out, [
    { t: 'stream.info', name: 'Desk', width: 1920, height: 1080, audio: true },
    { t: 'rtc.offer', width: 1920.7, height: 1080, sdp: 'v=0' },
  ]);
  assert.strictEqual(Object.hasOwn(out[1], 'kind'), false);
}

// 16. Any kind other than exactly screen+audio means no audio.
{
  const out = P.swapRole(
    { t: 'rtc2.offer', kind: 'screen', width: 800, height: 600, sdp: 'v=2' },
    P.newRoleSwapState('Desk'));
  assert.deepStrictEqual(out, [
    { t: 'stream.info', name: 'Desk', width: 800, height: 600, audio: false },
    { t: 'rtc.offer', width: 800, height: 600, sdp: 'v=2' },
  ]);
  assert.strictEqual(Object.hasOwn(out[1], 'kind'), false);
}

// 17. The generic map, both ways, keeping the other fields in a new object.
for (const [msg, want] of [
  [{ t: 'rtc.ice', candidate: 'a' }, { t: 'rtc2.ice', candidate: 'a' }],
  [{ t: 'rtc2.ice', candidate: 'b' }, { t: 'rtc.ice', candidate: 'b' }],
  [{ t: 'rtc.answer', sdp: 'ans' }, { t: 'rtc2.answer', sdp: 'ans' }],
  [{ t: 'rtc2.answer', sdp: 'ans2' }, { t: 'rtc.answer', sdp: 'ans2' }],
  [{ t: 'stream.stop', id: 3 }, { t: 'rtc2.stop', id: 3 }],
  [{ t: 'rtc2.stop', id: 4 }, { t: 'stream.stop', id: 4 }],
]) {
  const out = P.swapRole(msg, P.newRoleSwapState());
  assert.deepStrictEqual(out, [want]);
  assert.strictEqual(out[0] !== msg, true);
}

console.log('role-swap: ok');

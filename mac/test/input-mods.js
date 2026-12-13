// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A viewer's in.kd `mods` on a Mac host: mac/input.js hands the modifiers down where the keys are
// typed to the helper, as this Mac's keys after the Ctrl/Cmd swap, so the helper can let go of one
// whose key-up never came (Inject.settleMods). Shift kept on a key-down that says it isn't down is
// what made digits symbols and Enter Shift+Enter. Offline: a stub helper records the injections.
// Run with: node mac/test/input-mods.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { Input } = require('../input.js');

const BOUNDS = { x: 0, y: 0, width: 1512, height: 982 };

function fixture(swapKeys = false) {
  const server = new EventEmitter();
  const sends = [];
  const helper = { send(name, args) { sends.push([name, args]); } };
  const displays = { target: () => ({ bounds: BOUNDS }) };
  new Input(server, helper, displays, { enabled: () => true, swapKeys: () => swapKeys });
  const send = (msg) => server.emit(`t:${msg.t}`, msg, { deviceId: 'phone', os: 'android', authed: true, ws: {} });
  const events = () => sends.map(([name, args]) => { assert.strictEqual(name, 'input'); assert.deepStrictEqual(args.bounds, BOUNDS); return args.ev; });
  return { send, events };
}

// A Shift held from this input whose key-up never came: the next key-down says Shift is not down,
// so the helper lets it go before that key. A key-down that still has Shift keeps it.
{
  const f = fixture();
  f.send({ t: 'in.kd', code: 'ShiftLeft', mods: 1 });
  f.send({ t: 'in.kd', code: 'Digit4', mods: 0 }); // Shift's key-up was lost
  f.send({ t: 'in.kd', code: 'Digit5', mods: 1 }); // Shift is really down: kept
  assert.deepStrictEqual(f.events(), [
    { t: 'in.kd', code: 'ShiftLeft', mods: 1 },
    { t: 'in.kd', code: 'Digit4', mods: 0 },
    { t: 'in.kd', code: 'Digit5', mods: 1 },
  ]);
}

// With the Ctrl/Cmd swap the viewer's Control is Command here and its Command is Control; Shift
// and Option stay. Without it every bit is as sent.
for (const [swap, mods, here] of [
  [true, 2, 8], [true, 8, 2], [true, 1 | 2 | 4 | 8, 1 | 8 | 4 | 2],
  [false, 2, 2], [false, 8, 8],
]) {
  const f = fixture(swap);
  f.send({ t: 'in.kd', code: 'KeyA', mods });
  assert.strictEqual(f.events()[0].mods, here, `swap ${swap}, mods ${mods}`);
}

// A key-up is exactly as today, whatever mods it carries: no mods field, and its code still swapped.
{
  const f = fixture(true);
  f.send({ t: 'in.ku', code: 'MetaLeft', mods: 8 });
  assert.deepStrictEqual(f.events(), [{ t: 'in.ku', code: 'ControlLeft' }]);
}

// No mods (an older viewer), or junk: nothing changes.
for (const mods of [undefined, null, '1', -1, 1.5, NaN]) {
  const f = fixture();
  f.send({ t: 'in.kd', code: 'KeyA', mods });
  assert.deepStrictEqual(f.events(), [{ t: 'in.kd', code: 'KeyA' }], String(mods));
}

// Only the four standard modifiers are read: other bits are dropped.
{
  const f = fixture();
  f.send({ t: 'in.kd', code: 'KeyA', mods: 16 | 1 });
  assert.strictEqual(f.events()[0].mods, 1);
}

console.log('mac mods input ok');

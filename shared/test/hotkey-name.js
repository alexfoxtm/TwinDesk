// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The hotkey label shared/protocol.js P.hotkeyName gives a modifier code: Mac names (Option,
// Control, Shift, Command) on 'mac' and the default os, PC names (Alt, Ctrl, Shift, Windows key)
// on every other os, the Left/Right side first, and Right Option / Right Alt for an unknown code.
// Run with: node shared/test/hotkey-name.js
'use strict';

const assert = require('assert');
const P = require('../protocol.js');

const cases = [
  // [code, os (undefined = default), expected label]
  ['MetaLeft', 'mac', 'Left Command'],
  ['MetaRight', 'mac', 'Right Command'],
  ['Meta', 'mac', 'Command (either side)'],
  ['AltLeft', undefined, 'Left Option'],
  ['AltRight', 'win', 'Right Alt'],
  ['ControlLeft', 'linux', 'Left Ctrl'],
  ['MetaRight', 'win', 'Right Windows key'],
  ['MetaRight', 'android', 'Right Windows key'],
  ['AltLeft', 'ios', 'Left Alt'],
  ['Shift', 'mac', 'Shift (either side)'],
  // A code that does not match is treated as Right Alt.
  ['', 'mac', 'Right Option'],
  [null, 'win', 'Right Alt'],
  ['KeyA', 'mac', 'Right Option'],
];

for (const [code, os, want] of cases) {
  let got;
  assert.doesNotThrow(() => {
    got = os === undefined ? P.hotkeyName(code) : P.hotkeyName(code, os);
  }, `hotkeyName(${JSON.stringify(code)}, ${JSON.stringify(os)}) threw`);
  assert.strictEqual(got, want, `hotkeyName(${JSON.stringify(code)}, ${JSON.stringify(os)})`);
}

console.log('hotkey-name: ok');

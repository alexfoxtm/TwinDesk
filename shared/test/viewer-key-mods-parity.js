// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One wire contract for in.kd's `mods` bits, set by each viewer and read by the computer:
// 1 Shift, 2 Control, 4 Option/Alt, 8 Command/Meta. The Android viewer is pinned behaviourally in
// viewer-viewport.js; this reads every source as written, so the iPhone's mapping (Keys.mods and
// HeldKeys.modifiers) cannot drift from Android's alone, and neither can the Mac viewer's.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const KINDS = ['shift', 'control', 'alt', 'meta'];

// "(x.a ? 1 : 0) | (x.b ? 2 : 0) | ..." as {kind: bit}, with props mapping the source's name to a kind.
function ternaryBits(expr, props) {
  const out = {};
  const terms = expr.split('|').map((s) => s.trim());
  assert.strictEqual(terms.length, Object.keys(props).length, `every modifier is one term: ${expr}`);
  for (const term of terms) {
    const m = term.match(/^\(?([\w.]+)\s*\?\s*(\d+)\s*:\s*0\)?$/);
    assert.ok(m, `a modifier term: ${term}`);
    const kind = props[m[1]];
    assert.ok(kind, `a known modifier: ${m[1]} (${term})`);
    assert.ok(!(kind in out), `one term for ${kind}`);
    out[kind] = Number(m[2]);
  }
  return out;
}

function jsMapping(file, decl, props) {
  const m = read(file).match(new RegExp(`const ${decl} = \\([^)]*\\) => ([^;]+);`));
  assert.ok(m, `${file} declares ${decl}`);
  return ternaryBits(m[1], props);
}

// The Android viewer's own bits.
const android = jsMapping('android/app/src/main/assets/web/viewer.js', 'modBits',
  { 'e.shiftKey': 'shift', 'e.ctrlKey': 'control', 'e.altKey': 'alt', 'e.metaKey': 'meta' });
// The Mac viewer sets the same bits from before-input-event fields.
const mac = jsMapping('mac/viewer-keys.js', 'mods',
  { 'input.shift': 'shift', 'input.control': 'control', 'input.alt': 'alt', 'input.meta': 'meta' });

// The iPhone: a hardware key's flags (Keys.mods of UIKeyModifierFlags) ...
const screen = read('ios/TwinDesk/Core/Screen.swift');
const modsBody = screen.match(/static func mods\(_ f: UIKeyModifierFlags\) -> Int \{\s*([^}]+?)\s*\}/);
assert.ok(modsBody, 'Screen.swift declares Keys.mods');
const keys = {};
for (const term of modsBody[1].split('|').map((s) => s.trim())) {
  const m = term.match(/^\(?f\.contains\(\.(\w+)\)\s*\?\s*(\d+)\s*:\s*0\)?$/);
  assert.ok(m, `a Keys.mods term: ${term}`);
  const kind = { shift: 'shift', control: 'control', alternate: 'alt', command: 'meta' }[m[1]];
  assert.ok(kind, `a known Keys.mods flag: ${m[1]}`);
  assert.ok(!(kind in keys), `one Keys.mods term for ${kind}`);
  keys[kind] = Number(m[2]);
}

// ... and the modifiers it still holds, which a soft key keeps claimed.
const focus = read('ios/TwinDesk/Core/TextFocus.swift');
const heldBody = focus.match(/\[String: Int\] = \[([\s\S]*?)\]/);
assert.ok(heldBody, 'TextFocus.swift declares HeldKeys.modifiers');
const held = {};
let heldCount = 0;
for (const m of heldBody[1].matchAll(/"(\w+)":\s*(\d+)/g)) {
  heldCount++;
  const kind = m[1].replace(/(Left|Right)$/, '').toLowerCase();
  assert.ok(KINDS.includes(kind), `a known held modifier: ${m[1]}`);
  assert.strictEqual(held[kind] ?? Number(m[2]), Number(m[2]), `${kind} is one bit on either side`);
  held[kind] = Number(m[2]);
}
assert.strictEqual(heldCount, 8, 'both sides of the four modifiers');

assert.deepStrictEqual(keys, android, "Keys.mods is the Android viewer's mapping");
assert.deepStrictEqual(held, android, "HeldKeys.modifiers is the Android viewer's mapping");
assert.deepStrictEqual(mac, android, "the Mac viewer sets the Android viewer's mapping");
assert.deepStrictEqual(Object.keys(android).sort(), [...KINDS].sort(), 'all four modifiers, named once');
assert.strictEqual(new Set(Object.values(android)).size, 4, 'each modifier has its own bit');
console.log('viewer-key-mods-parity: iOS and Mac modifier bits match the Android viewer');

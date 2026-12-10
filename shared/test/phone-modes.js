// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('assert');
const { MODES, picked, inputPicked, resolve, caps, need } = require('../phonemodes.js');

assert.deepStrictEqual(MODES, ['auto', 'adb', 'native']);

const separateModes = { mirror: 'adb', soundVia: 'native' };
assert.strictEqual(picked(separateModes, 'mirror'), 'adb');
assert.strictEqual(picked(separateModes, 'soundVia'), 'native');
assert.strictEqual(picked(null, 'mirror'), 'auto');
assert.strictEqual(picked({ soundVia: 'adb' }, 'mirror'), 'auto');
for (const mirror of ['auto', '', 'phone', 'ADB', null, 1, true]) {
  assert.strictEqual(picked({ mirror }, 'mirror'), 'auto', `mirror value ${JSON.stringify(mirror)}`);
}

assert.strictEqual(inputPicked(null), 'auto');
assert.strictEqual(inputPicked({ input: 'phone', inputPicked: false }), 'native');
assert.strictEqual(inputPicked({ input: 'adb', inputPicked: true }), 'adb');
assert.strictEqual(inputPicked({ input: 'adb', inputPicked: 1 }), 'adb');
assert.strictEqual(inputPicked({ input: 'adb' }), 'auto');
assert.strictEqual(inputPicked({ input: 'adb', inputPicked: false }), 'auto');
assert.strictEqual(inputPicked({ input: 'native', inputPicked: true }), 'auto');

assert.strictEqual(resolve('adb', { adbReady: false, nativeOk: false }), 'adb');
assert.strictEqual(resolve('native', { adbReady: true, nativeOk: false }), 'native');
assert.strictEqual(resolve('auto', { adbReady: true, nativeOk: true }), 'adb');
assert.strictEqual(resolve('auto', { adbReady: true, nativeOk: false }), 'adb');
assert.strictEqual(resolve('auto', { adbReady: false, nativeOk: true }), 'native');
assert.strictEqual(resolve('auto', { adbReady: false }), 'native');
assert.strictEqual(resolve('auto', { adbReady: false, nativeOk: false }), 'adb');
assert.strictEqual(resolve('nope', { adbReady: false, nativeOk: true }), 'native');
assert.strictEqual(resolve('nope', { adbReady: true, nativeOk: true }), 'adb');

for (const info of [null, {}, { caps: null }, { caps: 'mirror.native' }, { caps: 7 }]) {
  assert.deepStrictEqual(caps(info), new Set(), `phone info ${JSON.stringify(info)}`);
}
assert.deepStrictEqual(caps({ caps: ['mirror.native', 7, null] }), new Set(['mirror.native']));

const capNames = Array.from({ length: 51 }, (_, index) => `c${index}`);
for (const rawCaps of [capNames, [7, ...capNames]]) {
  const limited = caps({ caps: rawCaps });
  assert.strictEqual(limited.size, 50);
  assert.strictEqual(limited.has('c49'), true);
  assert.strictEqual(limited.has('c50'), false);
}

const duplicateCaps = caps({ caps: ['a', 'a', ...Array.from({ length: 50 }, (_, index) => `s${index}`)] });
assert.strictEqual(duplicateCaps.size, 49);
assert.strictEqual(duplicateCaps.has('a'), true);
assert.strictEqual(duplicateCaps.has('s47'), true);
assert.strictEqual(duplicateCaps.has('s48'), false);

const noAdbFlags = { known: false, setup: false, adbOnly: false };
assert.strictEqual(need({ ...noAdbFlags, ph: { mirror: 'adb' } }), true);
assert.strictEqual(need({ ...noAdbFlags, ph: { soundVia: 'adb' } }), true);
assert.strictEqual(need({ ...noAdbFlags, ph: { input: 'adb', inputPicked: true } }), true);

const nativeModes = { ...noAdbFlags, ph: { input: 'phone', mirror: 'native', soundVia: 'native' } };
assert.strictEqual(need(nativeModes), false);
assert.strictEqual(need({ ...nativeModes, known: true }), false);
assert.strictEqual(need({ ...nativeModes, setup: true }), true);
assert.strictEqual(need({ ...nativeModes, setup: 1 }), true);
assert.strictEqual(need({ ...nativeModes, adbOnly: true }), true);
assert.strictEqual(need({ ...nativeModes, adbOnly: 1 }), true);

const autoModes = { ...noAdbFlags, ph: {} };
assert.strictEqual(need({ ...autoModes, known: true }), true);
assert.strictEqual(need({ ...autoModes, known: 1 }), true);
assert.strictEqual(need(autoModes), false);
assert.strictEqual(need({ ...autoModes, known: 0 }), false);

const unpickedAdbInput = { ...noAdbFlags, ph: { input: 'adb', inputPicked: false, mirror: 'native', soundVia: 'native' } };
assert.strictEqual(need(unpickedAdbInput), false);
assert.strictEqual(need({ ...unpickedAdbInput, known: true }), true);
assert.strictEqual(need({ ...noAdbFlags, ph: null }), false);

console.log('phone-modes: ok');

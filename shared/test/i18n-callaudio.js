// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE. No native Bluetooth or call operations are performed.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const I18n = require('../i18n.js');
const audio = require('../../mac/callaudio.js').create({ device: () => '', save: () => assert.fail('unexpected save') });
const rendererSource = fs.readFileSync(path.resolve(__dirname, '../ui-calls.js'), 'utf8');
function renderer(language) {
  const window = language ? { I18n: I18n.create(language) } : {};
  const prefix = rendererSource.slice(0, rendererSource.indexOf('UI.tab({'));
  vm.runInNewContext(prefix + '\nwindow.test = { audioStatus, audioPairHow };\n})();', { window });
  return window.test;
}
const raw = renderer(), en = renderer('en'), zh = renderer('zh-CN');
const phone = 'Phone $& {name}', target = 'Headset $& {me}';
audio.phoneName = phone;
audio.id = 'test-phone';
audio.devices = [{ id: audio.id, name: target }];
for (const [state, expected] of [
  ['starting', 'Starting…'],
  ['off', 'Off'],
  ['needs-pair', `Not paired with ${phone} over classic Bluetooth: pair them in Bluetooth settings, as below`],
  ['choose', 'Choose the phone below'],
  ['connecting', `Connecting to ${target}…`],
  ['ready', `Connected to ${target} over Bluetooth: calls play on this Mac`],
]) {
  audio.state = state;
  const view = audio.view;
  assert.strictEqual(view.message, expected, 'the existing English view contract stays unchanged');
  assert.strictEqual(raw.audioStatus(view), expected);
  assert.strictEqual(en.audioStatus(view), expected);
  assert.strictEqual(zh.audioStatus(view), I18n.create('zh-CN').t(expected));
}
assert.ok(zh.audioStatus(audio.view).includes(target), 'device-name braces and dollars stay literal');
audio.state = 'failed';
audio.error = 'native <0x123> $& {name}';
assert.ok(zh.audioStatus(audio.view).includes(audio.error), 'native diagnostics stay literal');
const otherPlatform = { state: 'ready', message: 'Other platform message', pairHow: 'Other platform pairing' };
assert.strictEqual(zh.audioStatus(otherPlatform), otherPlatform.message);
assert.strictEqual(zh.audioPairHow(otherPlatform), otherPlatform.pairHow);
console.log('i18n-callaudio: Mac Bluetooth states and literal device names and diagnostics passed');

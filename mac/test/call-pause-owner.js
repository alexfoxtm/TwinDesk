// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// In Mac Direct mode one owner answers a call: CallMedia, which resumes only what it paused after
// checking Now Playing. CallPause may hold a notification sound's pause, but it must not also
// answer the call, or a call gets two pauses and the second one plays on call end without a check.
// This reads the source; running the Electron main is not needed.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const source = fs.readFileSync(path.join(root, 'mac/main.js'), 'utf8');

assert.match(source, /\.CallMedia\)\(hub\)/, 'CallMedia still answers calls in Direct mode');
assert.match(source, /callPause\.onNotifSound\(\)/, 'CallPause still holds a notification sound');
assert.match(source, /CallPause\)\(\{[^\n]*soundOn: \(\) => settings\.hub\.callPause === true/, 'the notification sound follows Calls › Pause');
assert.doesNotMatch(source, /callPause\.onCall\(/, 'CallPause must not also answer calls in Direct mode');

for (const file of ['windows/main.js', 'windows/mesh/main.js', 'linux/main.js', 'linux/mesh/main.js']) {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  assert.match(text, /soundOn: \(\) => settings\.hub\.callPause === true/, `${file} follows Calls › Pause`);
}

console.log('call-pause-owner: ok');

// TwinDesk — GPL-3.0, see LICENSE.
// One call pause in Mac Multi-device: CallMedia checks who paused the music, so CallPause is not
// also given the call.
// Run with: node mac/mesh/test/call-pause.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

assert.match(source, /new \(require\('\.\.\/\.\.\/shared\/callmedia\.js'\)\.CallMedia\)\(hub\)/,
  'mesh/main.js still constructs CallMedia');
assert.doesNotMatch(source, /callPause\.onCall\(/,
  'the call is not passed to CallPause.onCall; CallMedia is the only call pause');
assert.match(source, /soundOn: \(\) => settings\.hub\.callPause === true/,
  'a notification sound follows Calls › Pause and does not subscribe the call');

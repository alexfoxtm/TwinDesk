// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// DESIGN.md §3 Colour: Mac windows follow the system accent even after launch.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) => fs.readFileSync(path.join(__dirname, '../../mac', file), 'utf8');
for (const file of ['main.js', 'mesh/main.js']) {
  assert.ok(read(file).includes("systemPreferences.subscribeNotification('AppleColorPreferencesChangedNotification', () => pushState())"),
    `${file} must refresh the window state when the system accent changes`);
}
assert.match(read('phoneview.css'), /--accent:\s*AccentColor\s*;/, 'Phone View uses the system accent directly');

console.log('design-scale: ok (Direct, Mesh and Phone View system accent)');

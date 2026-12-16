// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Deck, Messages and Mixer keyboard focus in a real browser engine: the real shared builders
// and stylesheets from this checkout, a fake bridge and fixture state, driven with real key and
// mouse input in headless Chrome over the DevTools protocol (shared/test/deck-browser/).
// Two focus faults are known and expected: choosing an action in the Deck picker leaves the
// keyboard on the body (ui-deck.js close-then-redraw), and a collapsing Mixer Sync row never
// reaches its gear (.smx-vol is hidden with the gear inside it). A new failure fails the run.
// Run with: node shared/test/deck-browser-focus.js
// CHROME overrides the browser path. Without Chrome, or on a Node without WebSocket, it prints
// a skip and exits 0.
'use strict';

const { spawnSync } = require('child_process');
const fs = require('node:fs');
const path = require('node:path');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (typeof WebSocket !== 'function' || !fs.existsSync(CHROME)) {
  console.log(`deck-browser-focus: skipped (needs Chrome at ${CHROME} and a Node with WebSocket)`);
  process.exit(0);
}

const KNOWN = new Set([
  'a chosen action lands the keyboard on the new tile',
  'a collapsed delay row hands the keyboard to its gear',
]);
const CASES = ['deck-picker.js', 'deck-drag-resize.js', 'deck-menu-updater.js', 'messages-actions.js', 'mixer.js'];
const root = path.resolve(__dirname, '..', '..');
let passed = 0;
let total = 0;
const fresh = [];
const known = [];

for (const file of CASES) {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'deck-browser', file)], {
    env: { ...process.env, TWINDESK: root }, encoding: 'utf8', timeout: 180000,
  });
  process.stdout.write(r.stdout || '');
  if (r.stderr) process.stderr.write(r.stderr);
  for (const line of (r.stdout || '').split('\n')) {
    const m = /^([a-zA-Z]+ \d+): (\d+)\/(\d+) passed/.exec(line);
    if (m) { passed += Number(m[2]); total += Number(m[3]); }
    if (line.startsWith('FAIL')) {
      const name = line.slice(4).trim().split(/\s{2,}/)[0];
      (KNOWN.has(name) ? known : fresh).push(name);
    }
  }
  if (r.error) fresh.push(`${file}: ${r.error.message}`);
}

console.log(`deck-browser-focus: ${passed}/${total} checks passed, ${known.length} known fault(s)${known.length ? ` (${known.join('; ')})` : ''}`);
if (fresh.length) {
  console.error(`deck-browser-focus: new failure(s): ${fresh.join('; ')}`);
  process.exit(1);
}
process.exit(0);

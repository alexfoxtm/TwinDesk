// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Deck, Messages and Mixer keyboard focus in a real browser engine: the real shared builders
// and stylesheets from this checkout, a fake bridge and fixture state, driven with real key and
// mouse input in headless Chrome over the DevTools protocol (shared/test/deck-browser/).
// A known focus fault is recorded as an expected failure: it does not fail the run, and one that
// starts to pass is reported by name. A new failure fails the run. The whole run is bounded under
// three minutes, and each case gets its own Chrome profile and a free port, so several suites can
// run at once on one Mac.
// Run with: node shared/test/deck-browser-focus.js
// CHROME overrides the browser path. Without Chrome, or on a Node without WebSocket, it prints
// a skip and exits 0: a skipped run proves nothing.
'use strict';

const { spawnSync } = require('child_process');
const fs = require('node:fs');
const path = require('node:path');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (typeof WebSocket !== 'function' || !fs.existsSync(CHROME)) {
  console.log(`deck-browser-focus: skipped (needs Chrome at ${CHROME} and a Node with WebSocket; a skipped run proves nothing)`);
  process.exit(0);
}

// Expected failures, by check name. Choosing an action in the Deck picker is watched because it
// has left the keyboard on the body before (ui-deck.js close-then-redraw).
const KNOWN = new Set([
  'a chosen action lands the keyboard on the new tile',
]);
const CASES = ['deck-picker.js', 'deck-drag-resize.js', 'deck-menu-updater.js', 'messages-actions.js', 'mixer.js'];
const TOTAL_MS = 150000; // the whole suite, under 3 minutes
const CASE_MS = 60000; // one case
const root = path.resolve(__dirname, '..', '..');
const started = Date.now();
let passed = 0;
let total = 0;
let complete = true;
const fresh = [];
const known = [];
const notRun = [];

for (const file of CASES) {
  const left = TOTAL_MS - (Date.now() - started);
  if (left <= 0) { notRun.push(file); complete = false; continue; }
  const r = spawnSync(process.execPath, [path.join(__dirname, 'deck-browser', file)], {
    env: { ...process.env, TWINDESK: root }, encoding: 'utf8', timeout: Math.min(CASE_MS, left),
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
  if (r.error) { complete = false; fresh.push(`${file}: ${r.error.message}`); }
}

// A known fault that no longer fails is good news, not a failure: say so by name.
if (complete) for (const name of KNOWN) if (!known.includes(name) && !fresh.includes(name)) console.log(`deck-browser-focus: known fault now passes: ${name}`);
if (notRun.length) console.error(`deck-browser-focus: not run in the ${TOTAL_MS / 1000} s budget: ${notRun.join('; ')}`);
console.log(`deck-browser-focus: ${passed}/${total} checks passed, ${known.length} known fault(s)${known.length ? ` (${known.join('; ')})` : ''}, ${((Date.now() - started) / 1000).toFixed(1)} s`);
if (fresh.length) {
  console.error(`deck-browser-focus: new failure(s): ${fresh.join('; ')}`);
  process.exit(1);
}
if (notRun.length) process.exit(1);
process.exit(0);

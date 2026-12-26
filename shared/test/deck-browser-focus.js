// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Deck, Messages and Mixer keyboard focus in a real browser engine: the real shared builders
// and stylesheets from this checkout, a fake bridge and fixture state, driven with real key and
// mouse input in headless Chrome over the DevTools protocol (shared/test/deck-browser/).
// A case passes only when it exits successfully and reports its full, expected number of checks:
// an exception in the page, a missing report or a short report fails the run. A known focus fault
// is an expected failure, reported by name when it starts to pass instead; a new one fails. The
// whole run is bounded under three minutes, and each run has its own folder for its pages and Chrome
// profiles, and each case a free port, so several suites can run at once on one Mac.
// Run with: node shared/test/deck-browser-focus.js
// CHROME overrides the browser path. Skipped only without Chrome or without WebSocket, and a
// skipped run proves nothing.
'use strict';

const { execFile } = require('child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (typeof WebSocket !== 'function' || !fs.existsSync(CHROME)) {
  console.log(`deck-browser-focus: skipped (needs Chrome at ${CHROME} and a Node with WebSocket; a skipped run proves nothing)`);
  process.exit(0);
}

// Expected failures, by check name: none now. A fault found but not fixed yet goes here.
const KNOWN = new Set([]);
// The checks each case must report. A case that reports fewer (it threw halfway) or more (a new
// check was added without updating this) is a failure, never a silent pass.
const EXPECTED = {
  'deck-picker.js': 14,
  'deck-drag-resize.js': 15,
  'deck-menu-updater.js': 10,
  'deck-hidden-save.js': 4,
  'messages-actions.js': 10,
  'mixer.js': 12,
  'stalled-load.js': 2,
};
const CASES = Object.keys(EXPECTED);
const TOTAL_MS = 150000; // the whole suite, under 3 minutes
const CASE_MS = 60000; // one case
const root = path.resolve(__dirname, '..', '..');
// The cases write their pages under os.tmpdir(): a folder per run keeps two checkouts apart.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-browser-'));
process.on('exit', () => { try { fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* the system clears it */ } });
const started = Date.now();
let passed = 0;
let total = 0;
let complete = true;
const fresh = [];
const known = [];
const notRun = [];

// Each case owns a page directory, Chrome profile and ephemeral debugging port.
// Bound concurrent browsers while retaining both timeouts and ordered reports.
const running = new Set();
const results = new Map();
const queue = [...CASES];
async function worker() {
  while (queue.length) {
    const file = queue.shift();
    const left = TOTAL_MS - (Date.now() - started);
    if (left <= 0) return;
    const result = await new Promise((resolve) => {
      const child = execFile(process.execPath, [path.join(__dirname, 'deck-browser', file)], {
        env: { ...process.env, TWINDESK: root, TMPDIR: scratch, TMP: scratch, TEMP: scratch },
        encoding: 'utf8', timeout: Math.min(CASE_MS, left),
      }, (error, stdout, stderr) => {
        running.delete(child);
        // A normal nonzero exit may report known faults. Launch errors and timeouts never do.
        resolve({ stdout, stderr, status: child.exitCode, signal: child.signalCode,
          error: error && (error.killed || typeof error.code !== 'number') ? error : null });
      });
      running.add(child);
    });
    results.set(file, result);
  }
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  queue.length = 0;
  for (const child of running) child.kill(signal);
  process.exitCode = 1;
});

function report(file, r) {
  if (!r) { notRun.push(file); complete = false; return; }
  const out = r.stdout || '';
  process.stdout.write(out);
  if (r.stderr) process.stderr.write(r.stderr);
  const caseFresh = [];
  const caseKnown = [];
  let seen = 0;
  let ok = 0;
  let reported = false;
  for (const line of out.split('\n')) {
    const m = /^[a-zA-Z]+ \d+: (\d+)\/(\d+) passed/.exec(line);
    if (m) { ok += Number(m[1]); seen += Number(m[2]); reported = true; }
    if (line.startsWith('FAIL')) {
      const name = line.slice(4).trim().split(/\s{2,}/)[0];
      (KNOWN.has(name) ? caseKnown : caseFresh).push(name);
    }
    if (line.startsWith('page errors:') && line.trim() !== 'page errors: none') caseFresh.push(`${file}: ${line.trim()}`);
  }
  passed += ok;
  total += seen;
  fresh.push(...caseFresh);
  known.push(...caseKnown);
  if (r.error) { complete = false; fresh.push(`${file}: ${r.error.message}`); return; }
  if (r.signal) { complete = false; fresh.push(`${file}: killed by ${r.signal}`); return; }
  // A nonzero exit is fine only when every failure it reported is a known one.
  if (r.status !== 0 && (caseFresh.length || !caseKnown.length)) { complete = false; fresh.push(`${file}: exited ${r.status}`); }
  if (!reported) { complete = false; fresh.push(`${file}: no report`); }
  else if (seen !== EXPECTED[file]) { complete = false; fresh.push(`${file}: reported ${seen} checks, expected ${EXPECTED[file]}`); }
  else if (ok !== seen && !caseFresh.length) { complete = false; fresh.push(`${file}: ${seen - ok} failed check(s) with no FAIL line`); }
}

Promise.all(Array.from({ length: 4 }, worker)).then(() => {
  for (const file of CASES) report(file, results.get(file));
  // A known fault that no longer fails is good news, not a failure: say so by name.
  if (complete) for (const name of KNOWN) if (!known.includes(name) && !fresh.includes(name)) console.log(`deck-browser-focus: known fault now passes: ${name}`);
  if (notRun.length) console.error(`deck-browser-focus: not run in the ${TOTAL_MS / 1000} s budget: ${notRun.join('; ')}`);
  console.log(`deck-browser-focus: ${passed}/${total} checks passed, ${known.length} known fault(s)${known.length ? ` (${known.join('; ')})` : ''}, ${((Date.now() - started) / 1000).toFixed(1)} s`);
  if (fresh.length) {
    console.error(`deck-browser-focus: failure(s): ${fresh.join('; ')}`);
    process.exitCode = 1;
  }
  if (notRun.length) process.exitCode = 1;
});

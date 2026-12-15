#!/usr/bin/env node
// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A benchmark, not part of the test run: the Activity page's 15 s repaint in a real browser DOM.
//   node mac/bench/activity-repaint-bench.js
//
// It drives mac/bench/activity-repaint.html in headless Chrome: the real shared/ui-timeline.js
// over the real shared/timeline.js, a stand-in UI kit, and synthetic state at the Mac's real
// 50-notification cap plus clipboard, file and call rows. The page pushes that state 900 times
// (PUSHES overrides) with the clock advancing, so six 15 s buckets pass, and reports the list
// rebuilds, the rows rebuilt, the elements added and removed anywhere in the list subtree (a
// MutationObserver drained after each push, so a replaceChild rebuild or an inside-row swap is
// seen, not just a replaceChildren call; text swaps are ignored) and the elements UI.el created
// (not UI.icon's SVGs, UI.button's buttons or text nodes), whether the row node and its focused
// Copy button with the label a click left on it survived, and what the live row's time and Copy
// read afterward. The live row is looked up again in the list, so a rebuild is measured on the
// row that is on screen, not a detached one. A bucket that ages the times but leaves no record is
// a failure, so a detached observer cannot pass as zero.
//
// The counts are the evidence, not the time: there is no timing threshold and the elapsed time is
// not compared. Chrome is used as installed, with no npm dependency. `CHROME` overrides the
// browser path; `TIMELINE` is a path to another renderer revision (a scratch copy of the
// pre-optimization page), which is checked by the same assertions - a revision without the
// in-place repaint is expected to exit 1. `PUSHES` sets the push count.
//
// Exit: 0 the renderer kept its rows, focus and Copy state across every bucket; 1 an assertion
// failed or the page errored; 2 no Chrome, so nothing ran.
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

// An explicit CHROME is used as given (no silent fallback), so a wrong path is a skip, not a
// different browser's green.
const CANDIDATES = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  path.join(os.homedir(), 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
].filter(Boolean);
const chrome = process.env.CHROME || CANDIDATES.find((p) => fs.existsSync(p));
if (!chrome || !fs.existsSync(chrome)) {
  console.log(`skip: no Chrome at ${chrome || CANDIDATES.join(', ')}; set CHROME=<path>. Nothing ran.`);
  process.exit(2);
}

const pushes = Math.min(20000, Math.max(1, Number(process.env.PUSHES) || 900));
const timeline = process.env.TIMELINE ? path.resolve(process.env.TIMELINE) : '';
if (timeline && !fs.existsSync(timeline)) {
  console.error(`TIMELINE points at nothing: ${timeline}`);
  process.exit(1);
}
const params = new URLSearchParams({ pushes: String(pushes) });
if (timeline) params.set('timeline', pathToFileURL(timeline).href);
const fixture = path.join(__dirname, 'activity-repaint.html');
const url = `${pathToFileURL(fixture).href}?${params}`;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-activity-bench.'));

let run;
try {
  run = spawnSync(chrome, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    `--user-data-dir=${profile}`, '--window-size=1500,1400', '--dump-dom', url,
  ], { encoding: 'utf8', timeout: 300000 });
} finally {
  fs.rmSync(profile, { recursive: true, force: true });
}
if (run.error) throw run.error;
if (run.status !== 0) {
  console.error(`Chrome exited ${run.status}\n${run.stderr}`);
  process.exit(1);
}
const m = /<pre id="bench-result">([\s\S]*?)<\/pre>/.exec(run.stdout);
if (!m) {
  console.error('the page wrote no #bench-result (did the fixture load?)');
  process.exit(1);
}
const json = m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
let r;
try {
  r = JSON.parse(json);
} catch (e) {
  console.error(`#bench-result is not JSON: ${json}`);
  process.exit(1);
}
if (r.error) {
  console.error(`the page failed:\n${r.error}`);
  process.exit(1);
}

const yes = (v) => (v ? 'yes' : 'NO');
const where = timeline ? timeline : 'shared/ui-timeline.js (shipping)';
console.log(`Activity repaint benchmark: ${r.pushes} pushes at ${r.perSecond}/s, real DOM, headless Chrome`);
console.log(`renderer: ${where}`);
console.log(`${r.notifications} notifications (the Mac cap), ${r.shown} items shown, ${r.buckets} clock buckets crossed`);
console.log(`list rebuilds: ${r.rebuilds} (${r.rowsRebuilt} rows rebuilt) · elements added/removed in the list subtree: ${r.elementsAdded}/${r.elementsRemoved} · elements created by UI.el: ${r.elCalls} (UI.icon SVGs, UI.button buttons and text nodes are not counted)`);
console.log(`row node kept: ${yes(r.sameRow)} · Copy button kept: ${yes(r.sameButton)} · focus kept: ${yes(r.focusKept)} · "Copied" label kept: ${yes(r.copyLabelKept)}`);
console.log(`live row's time aged: ${r.timeAfter == null ? 'UNMEASURED' : yes(r.timeAdvanced)} (${JSON.stringify(r.timeBefore)} -> ${r.timeAfter == null ? 'no live time element' : JSON.stringify(r.timeAfter)}; seconds ${r.timeBeforeSeconds} -> ${r.timeAfterSeconds}, expected ${r.timeExpected})`);
console.log(`live row's Copy after the ticks: ${r.copyText == null ? 'UNMEASURED (no live Copy button)' : JSON.stringify(r.copyText) + ' · matches its own item: ' + yes(r.copyText === r.expectedCopy)}`);

const failures = [];
if (r.notifications !== 50) failures.push(`the state has ${r.notifications} notifications, not the Mac's 50`);
if (r.shown !== 350) failures.push(`${r.shown} items shown, expected 350`);
if (r.buckets < 1) failures.push('the clock crossed no 15 s bucket, so the time-only repaint never ran');
if (r.rebuilds !== 0) failures.push(`${r.rebuilds} list rebuilds on time-only ticks, expected 0`);
if (r.rowsRebuilt !== 0) failures.push(`${r.rowsRebuilt} rows rebuilt on time-only ticks, expected 0`);
if (r.elementsAdded !== 0) failures.push(`${r.elementsAdded} elements added in the list subtree on time-only ticks, expected 0`);
if (r.elementsRemoved !== 0) failures.push(`${r.elementsRemoved} elements removed in the list subtree on time-only ticks, expected 0`);
if (r.missingRecords) failures.push(`${r.missingRecords} aging ticks left no mutation record, so the observer did not see them`);
if (!r.sameRow) failures.push('the row node was replaced');
if (!r.sameButton) failures.push('the Copy button was replaced');
if (!r.focusKept) failures.push('focus did not stay on the Copy button');
if (!r.copyLabelKept) failures.push('the Copy button lost the label a click left on it');
if (r.timeAfter == null) failures.push('the live row has no time element, so its ageing was not measured');
else if (r.timeBeforeSeconds == null) failures.push(`the live row's first time is not a relative time in seconds: ${JSON.stringify(r.timeBefore)}`);
else if (r.timeAfterSeconds == null) failures.push(`the live row's time is not a relative time in seconds: ${JSON.stringify(r.timeAfter)}`);
else if (r.timeExpected == null) failures.push('the live item has no numeric time, so the expected reading is unknown');
else if (r.timeAfterSeconds !== r.timeExpected) failures.push(`the live row's time reads ${r.timeAfterSeconds}s, not the expected ${r.timeExpected}s at the last bucket boundary`);
else if (r.timeAfterSeconds <= r.timeBeforeSeconds) failures.push("the live row's relative time did not advance");
if (r.copyText == null) failures.push('the live row has no Copy button, so Copy was not measured');
else if (r.copyText !== r.expectedCopy) failures.push(`the live row's Copy read ${JSON.stringify(r.copyText)}, not its item's current ${JSON.stringify(r.expectedCopy)}`);
if (failures.length) {
  console.error(`\n${failures.length} failure(s):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('ok: time-only ticks rebuilt nothing and kept the row, its focus and its Copy state; the live row aged and its Copy is current');

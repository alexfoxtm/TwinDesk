#!/usr/bin/env node
// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Rendered check for the segmented control: mac/dev/segmented-focus.html loads the real
// mac/control.js kit and mac/control.css (plus the Glass sheet) in headless Chrome, then reports
// the roving tab stop, the blur timing Chrome has, a hidden option, and the checked focus
// indicator with Glass on. Synthetic state only: no window, no device, no screen input.
//   CHROME overrides the browser path. Exit: 0 every check passed; 1 a check failed or the
//   browser could not run; 2 no Chrome, so nothing was checked.
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const FIXTURE = path.join(__dirname, 'segmented-focus.html');
const CANDIDATES = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);
const chrome = process.env.CHROME || CANDIDATES.find((p) => fs.existsSync(p));
if (!chrome || !fs.existsSync(chrome)) {
  console.log(`skip: no Chrome at ${chrome || CANDIDATES.join(', ')}; set CHROME=<path>. Nothing was checked.`);
  process.exit(2);
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-segmented-focus.'));
let dom;
try {
  const run = spawnSync(chrome, [
    '--headless=new', '--use-mock-keychain', '--password-store=basic',
    '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    `--user-data-dir=${profile}`, '--dump-dom', pathToFileURL(FIXTURE).href,
  ], { encoding: 'utf8', timeout: 120000 });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`Chrome exited ${run.status}\n${run.stderr}`);
  dom = run.stdout;
} catch (e) {
  console.error(`segmented focus fixture: ${e.message}`);
  process.exit(1);
} finally {
  fs.rmSync(profile, { recursive: true, force: true });
}

const m = /<pre id="seg-check">([\s\S]*?)<\/pre>/.exec(dom);
if (!m) {
  console.error('segmented focus fixture: the page wrote no #seg-check');
  process.exit(1);
}
const text = m[1]
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'");
let report;
try {
  report = JSON.parse(text);
} catch (e) {
  console.error(`segmented focus fixture: #seg-check is not JSON (${e.message})`);
  process.exit(1);
}

const problems = [];
if (!Array.isArray(report.checks) || !report.checks.length) problems.push('the report has no checks');
const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
const pass = count(report.pass);
const fail = count(report.fail);
if (pass == null) problems.push(`pass=${JSON.stringify(report.pass)} is not a count`);
if (fail == null) problems.push(`fail=${JSON.stringify(report.fail)} is not a count`);
if (Array.isArray(report.checks)) {
  const counted = report.checks.filter((c) => c && c.ok).length;
  if (pass != null && pass !== counted) problems.push(`pass=${pass} but ${counted} checks passed`);
  if (fail != null && fail !== report.checks.length - counted) problems.push(`fail=${fail} but ${report.checks.length - counted} checks failed`);
  for (const c of report.checks) if (!c || !c.ok) problems.push(`FAILED ${c && c.name}${c && c.detail ? `: ${c.detail}` : ''}`);
}

if (problems.length) {
  console.error(`segmented focus fixture: ${problems.length} problem(s)`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`segmented focus fixture: ${pass} checks passed in headless Chrome`);

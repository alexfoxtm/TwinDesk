// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Search focus in a real browser DOM: runs shared/test/search-focus-browser.html in headless
// Chrome/Chromium and reads its PASS/FAIL report. Optional: with no browser found it prints a
// skip and exits 0, so the hosted gate stays green on a machine without one.
// Run: node shared/test/search-focus-browser.js   (set CHROME to use another browser binary)
'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const CANDIDATES = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);
const browser = CANDIDATES.find((file) => {
  try { fs.accessSync(file, fs.constants.X_OK); return true; } catch { return false; }
});
if (!browser) {
  console.log('search focus browser fixture: skipped (no Chrome/Chromium found; set CHROME to run it)');
  process.exit(0);
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'td-search-focus-'));
let code = 0;
try {
  const page = pathToFileURL(path.join(__dirname, 'search-focus-browser.html')).href;
  const dom = execFileSync(browser, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--user-data-dir=${profile}`, '--dump-dom', page,
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 });
  const m = dom.match(/<pre id="report" data-verdict="(PASS|FAIL)" data-pass="(\d+)" data-fail="(\d+)">([\s\S]*?)<\/pre>/);
  if (!m) {
    console.error('search focus browser fixture: the page produced no report');
    console.error(dom.slice(0, 2000));
    code = 1;
  } else {
    const [, verdict, pass, fail, text] = m;
    console.log(`search focus browser fixture: ${verdict} (${pass} passed, ${fail} failed)`);
    if (verdict === 'FAIL') console.error(text.trim());
    code = Number(fail) ? 1 : 0;
  }
} finally {
  fs.rmSync(profile, { recursive: true, force: true });
}
process.exit(code);

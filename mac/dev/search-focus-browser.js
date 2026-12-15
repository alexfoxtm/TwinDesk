// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Search focus in a real browser DOM: runs mac/dev/search-focus-browser.html in headless
// Chrome/Chromium and reads its PASS/FAIL report. Optional and local: it is not in the hosted
// shared/test/*.js gate. With no browser found it prints a skip and exits 0. A report that is
// missing, malformed or inconsistent (PASS with failures, FAIL with none, a check count that
// does not match the page's declared total) exits 1, as does a browser that cannot run.
// Run: node mac/dev/search-focus-browser.js   (set CHROME to use another browser binary)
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

function readReport(dom) {
  const pre = dom.match(/<pre id="report"([^>]*)>([\s\S]*?)<\/pre>/);
  if (!pre) return null;
  const attr = (name) => {
    const m = pre[1].match(new RegExp(`\\b${name}="([^"]*)"`));
    return m ? m[1] : null;
  };
  return {
    verdict: attr('data-verdict'),
    pass: attr('data-pass'),
    fail: attr('data-fail'),
    expected: attr('data-expected'),
    text: pre[2],
  };
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'td-search-focus-'));
const problems = [];
try {
  const page = pathToFileURL(path.join(__dirname, 'search-focus-browser.html')).href;
  let dom = null;
  try {
    dom = execFileSync(browser, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      `--user-data-dir=${profile}`, '--dump-dom', page,
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 });
  } catch (e) {
    const why = e.status != null ? `exit ${e.status}` : (e.message || String(e));
    const err = e.stderr ? String(e.stderr).trim().slice(0, 2000) : '';
    problems.push(`the browser run failed (${why})${err ? `: ${err}` : ''}`);
  }

  if (dom != null) {
    const report = readReport(dom);
    if (!report) {
      problems.push('the page produced no report');
      console.error(dom.slice(0, 2000));
    } else {
      const pass = Number(report.pass);
      const fail = Number(report.fail);
      const expected = report.expected == null ? null : Number(report.expected);
      const counts = Number.isInteger(pass) && Number.isInteger(fail)
        && (report.verdict === 'PASS' || report.verdict === 'FAIL');
      console.log(`search focus browser fixture: ${report.verdict} (${report.pass} passed, ${report.fail} failed`
        + `${expected != null ? ` of ${expected}` : ''})`);
      if (!counts) {
        problems.push(`the report is malformed: verdict=${report.verdict} pass=${report.pass} fail=${report.fail}`);
      } else {
        if (report.verdict === 'PASS' && fail !== 0) problems.push(`the report says PASS but counts ${fail} failed`);
        if (report.verdict === 'FAIL' && fail === 0) problems.push('the report says FAIL but counts no failure');
        if (fail > 0) problems.push(`${fail} check(s) failed`);
        if (expected != null && pass + fail !== expected) {
          problems.push(`the page ran ${pass + fail} checks, expected ${expected}`);
        }
        if (fail > 0) console.error(report.text.trim());
      }
    }
  }
} finally {
  fs.rmSync(profile, { recursive: true, force: true });
}
for (const problem of problems) console.error(`search focus browser fixture: ${problem}`);
process.exit(problems.length ? 1 : 0);

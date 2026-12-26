// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Search focus in a real browser DOM: runs mac/dev/search-focus-browser.html in headless
// Chrome/Chromium and reads its PASS/FAIL report. Optional and local: it is not in the hosted
// shared/test/*.js gate. With no browser found it prints a skip and exits 0. The report is
// exactly one fully tokenized <pre id="report"> (comments and scripts skipped, attribute names
// matched exactly, no name repeated); it must be PASS with zero failures, every count present
// as a decimal safe integer, a positive expected total, and passed equal to it; a missing,
// duplicate, malformed or inconsistent report exits 1, as does a browser that cannot run.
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

// What Chrome's --dump-dom can carry around the real report: comments and script bodies. A
// report-shaped string inside either must not be read as the report.
const visibleMarkup = (dom) => dom
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '');

// Each <tag ...> opening tag in the markup, as its attribute text and the index after '>'.
// Quote-aware, so a '>' inside a value does not end the tag early.
function tags(dom, tag) {
  const out = [];
  const open = new RegExp(`<${tag}\\b`, 'gi');
  let m;
  while ((m = open.exec(dom))) {
    const start = m.index + m[0].length;
    let i = start;
    let quote = null;
    for (; i < dom.length; i++) {
      const c = dom[i];
      if (quote) { if (c === quote) quote = null; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === '>') break;
    }
    if (i >= dom.length) throw new Error(`unterminated <${tag}> tag`);
    out.push({ source: dom.slice(start, i), end: i + 1 });
    open.lastIndex = i + 1;
  }
  return out;
}

// Tokenize an attribute list exactly as HTML serializes it: the whole text must be consumed,
// a name is taken exactly (data-data-fail is not data-fail), and a repeated name is an error,
// not the last one winning.
function attributes(source) {
  const attrs = new Map();
  const n = source.length;
  const space = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f';
  let i = 0;
  while (i < n) {
    while (i < n && space(source[i])) i++;
    if (i >= n) break;
    if (source[i] === '/') { i++; continue; } // a self-closing slash
    const nameStart = i;
    while (i < n && !space(source[i]) && !'"\'=<>/'.includes(source[i])) i++;
    const name = source.slice(nameStart, i).toLowerCase();
    if (!name) throw new Error(`malformed attribute at ${JSON.stringify(source.slice(i, i + 20))}`);
    while (i < n && space(source[i])) i++;
    let value = '';
    if (source[i] === '=') {
      i++;
      while (i < n && space(source[i])) i++;
      const quote = source[i];
      if (quote === '"' || quote === "'") {
        i++;
        const end = source.indexOf(quote, i);
        if (end < 0) throw new Error(`unterminated value for ${name}`);
        value = source.slice(i, end);
        i = end + 1;
      } else {
        const valueStart = i;
        while (i < n && !space(source[i]) && source[i] !== '>') i++;
        value = source.slice(valueStart, i);
        if (!value) throw new Error(`empty value for ${name}`);
      }
    }
    if (attrs.has(name)) throw new Error(`duplicate attribute ${name}`);
    attrs.set(name, value);
  }
  return attrs;
}

function readReport(dom) {
  const clean = visibleMarkup(dom);
  let pres;
  try {
    pres = tags(clean, 'pre');
  } catch (e) {
    return { error: `the page's markup is malformed: ${e.message}` };
  }
  const reports = [];
  for (const pre of pres) {
    let attrs;
    try {
      attrs = attributes(pre.source);
    } catch (e) {
      return { error: `the page's <pre> tag is malformed: ${e.message}` };
    }
    if (attrs.get('id') === 'report') reports.push({ attrs, end: pre.end });
  }
  if (reports.length === 0) return { error: 'the page produced no report' };
  if (reports.length > 1) return { error: `the page produced ${reports.length} reports; exactly one is required` };
  const [{ attrs, end }] = reports;
  const close = clean.indexOf('</pre', end);
  const value = (name) => (attrs.has(name) ? attrs.get(name) : null);
  return {
    report: {
      verdict: value('data-verdict'),
      pass: value('data-pass'),
      fail: value('data-fail'),
      expected: value('data-expected'),
      text: close < 0 ? '' : clean.slice(end, close),
    },
  };
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'td-search-focus-'));
const problems = [];
try {
  const page = pathToFileURL(path.join(__dirname, 'search-focus-browser.html')).href;
  let dom = null;
  try {
    dom = execFileSync(browser, [
      '--headless=new', '--use-mock-keychain', '--password-store=basic',
      '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      `--user-data-dir=${profile}`, '--dump-dom', page,
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 });
  } catch (e) {
    const why = e.status != null ? `exit ${e.status}` : (e.message || String(e));
    const err = e.stderr ? String(e.stderr).trim().slice(0, 2000) : '';
    problems.push(`the browser run failed (${why})${err ? `: ${err}` : ''}`);
  }

  if (dom != null) {
    const read = readReport(dom);
    if (read.error) {
      problems.push(read.error);
      if (read.error === 'the page produced no report') console.error(dom.slice(0, 2000));
    } else {
      const report = read.report;
      // Every count is a decimal safe integer read from the attribute text. Number('') and
      // Number(null) are 0, and Number('1e3'), Number('0x10') and Number('5.0') are integers,
      // so a missing or non-decimal count must be rejected before the counts are compared.
      const decimalCount = (value) => {
        if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) return null;
        const n = Number(value);
        return Number.isSafeInteger(n) ? n : null;
      };
      const verdict = report.verdict;
      const pass = decimalCount(report.pass);
      const fail = decimalCount(report.fail);
      const expected = decimalCount(report.expected);
      const bad = [];
      if (verdict !== 'PASS' && verdict !== 'FAIL') bad.push(`verdict=${JSON.stringify(verdict)}`);
      const counts = [['pass', pass, report.pass], ['fail', fail, report.fail], ['expected', expected, report.expected]];
      for (const [name, n, raw] of counts) {
        if (n == null) bad.push(`${name}=${JSON.stringify(raw)} is not a decimal safe integer`);
      }
      if (bad.length) {
        problems.push(`the report is malformed: ${bad.join(', ')}`);
      } else {
        const at = problems.length;
        console.log(`search focus browser fixture: ${verdict} (${pass} passed, ${fail} failed of ${expected})`);
        if (verdict !== 'PASS') problems.push(`the report says ${verdict}, not PASS`);
        if (expected <= 0) problems.push(`the page declared ${expected} expected checks; the total must be positive`);
        if (fail !== 0) problems.push(`${fail} check(s) failed`);
        if (pass !== expected) problems.push(`the page reports ${pass} passed, expected ${expected}`);
        if (problems.length > at) console.error(report.text.trim());
      }
    }
  }
} finally {
  fs.rmSync(profile, { recursive: true, force: true });
}
for (const problem of problems) console.error(`search focus browser fixture: ${problem}`);
process.exit(problems.length ? 1 : 0);

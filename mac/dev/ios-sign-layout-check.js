#!/usr/bin/env node
// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Renders mac/dev/ios-sign-expired.html in headless Chrome for both windows (Direct and Mesh) and
// asserts that the Expired signing card really fits and its hints stay usable: no row or hint of
// the card overflows its own box, every visible hint renders its text, and at the narrowest width
// the controls never squeeze the text column below their own width, at 320, 484 and 760 px. The
// fixture measures itself in ?check mode; this runner only reads the numbers. Chrome is used as
// installed, with no npm dependency. `CHROME` overrides the browser path and `FIXTURE` the page,
// so a disposable copy can be checked. It is not part of hosted CI.
//
// Exit: 0 every required width passed; 1 an assertion failed; 2 no Chrome, so nothing was checked.
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// An explicit CHROME is used as given (no silent fallback), so a wrong path is a skip, not a
// different browser's green.
const CANDIDATES = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  path.join(os.homedir(), 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
].filter(Boolean);
const chrome = process.env.CHROME || CANDIDATES.find((p) => fs.existsSync(p));
if (!chrome || !fs.existsSync(chrome)) {
  console.log(`skip: no Chrome at ${chrome || CANDIDATES.join(', ')}; set CHROME=<path>. Nothing was checked.`);
  process.exit(2);
}

const fixture = process.env.FIXTURE
  ? path.resolve(process.env.FIXTURE)
  : path.join(__dirname, 'ios-sign-expired.html');
const MODES = ['direct', 'mesh'];
// The fixture's f1, f2, f3 are the Apple ID form at 320, 484 and 760 px.
const REQUIRED = [['f1', 320], ['f2', 484], ['f3', 760]];
// The narrowest required width, where a row's controls must wrap under its text, not squeeze it.
const NARROW = Math.min(...REQUIRED.map(([, width]) => width));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-layout-check.'));

const read = (mode) => {
  const url = `file://${fixture}?mode=${mode}&check=1`;
  const run = spawnSync(chrome, [
    '--headless=new', '--use-mock-keychain', '--password-store=basic',
    '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    `--user-data-dir=${profile}`, '--window-size=1500,1400', '--dump-dom', url,
  ], { encoding: 'utf8', timeout: 120000 });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`${mode}: Chrome exited ${run.status}\n${run.stderr}`);
  const m = /<pre id="layout-check">([\s\S]*?)<\/pre>/.exec(run.stdout);
  if (!m) throw new Error(`${mode}: the fixture wrote no #layout-check (did ?check mode run?)`);
  const json = m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  return JSON.parse(json);
};

const failures = [];
const fail = (msg) => failures.push(msg);
const widestButton = (row) => Math.max(0, ...row.buttons);

let measured;
try {
  measured = Object.fromEntries(MODES.map((mode) => [mode, read(mode)]));
} finally {
  fs.rmSync(profile, { recursive: true, force: true });
}

for (const mode of MODES) {
  const stages = measured[mode];
  console.log(`${mode}: ${stages.length} stages`);
  for (const stage of stages) {
    const rows = stage.rows;
    const line = (key) => rows.map((r) => r[key]).join('/');
    console.log(
      `  ${stage.id} stage ${stage.stage}: card ${stage.card} (overflow ${stage.cardOverflow}), ` +
      `rows ${line('row')}, hint ${line('hint')} (overflow ${line('hintOverflow')}, lines ${line('hintLines')}), ` +
      `controls ${line('controls')}, ` +
      `buttons ${rows.map((r) => `[${r.buttons.join(',')}]`).join('/')}, ` +
      `row overflow ${line('overflow')}`,
    );
  }
  for (const [id, width] of REQUIRED) {
    const stage = stages.find((s) => s.id === id);
    if (!stage) { fail(`${mode} ${id}: missing`); continue; }
    if (stage.stage !== width) fail(`${mode} ${id}: stage is ${stage.stage} px, expected ${width}`);
    if (stage.card > stage.stage) fail(`${mode} ${id}: card ${stage.card} is wider than its stage ${stage.stage}`);
    if (stage.cardOverflow > 0) fail(`${mode} ${id}: card content overflows by ${stage.cardOverflow} px`);
    stage.rows.forEach((row, i) => {
      if (row.overflow > 0) fail(`${mode} ${id} row ${i + 1}: overflows its box by ${row.overflow} px`);
      // A hint with width is visible: it must not clip its own text, and it must render a line.
      if (row.hint > 0) {
        if (row.hintOverflow > 0) fail(`${mode} ${id} row ${i + 1}: the hint clips its text by ${row.hintOverflow} px`);
        if (!(row.hintLines > 0)) fail(`${mode} ${id} row ${i + 1}: the hint renders no line`);
      }
      // At the narrowest width the controls must wrap under the text instead of shrinking it: a
      // text column narrower than the controls it shares a line with is the squeeze this guards.
      if (stage.stage === NARROW && row.hint > 0 && row.controls > 0 && row.text + 1 < row.controls) {
        fail(`${mode} ${id} row ${i + 1}: the controls (${row.controls} px) squeeze the text (${row.text} px) at ${NARROW} px; they should wrap under it`);
      }
    });
    const action = stage.rows[stage.rows.length - 1];
    if (!action) { fail(`${mode} ${id}: no rows`); continue; }
    if (!(action.controls > 0)) fail(`${mode} ${id}: the action row has no controls cell`);
    if (!(widestButton(action) > 0)) fail(`${mode} ${id}: the action row has no visible button`);
    if (!(action.hint > 0)) fail(`${mode} ${id}: the action row has no hint`);
    action.buttons.filter((b) => b > 0).forEach((b) => {
      if (b > action.controls) fail(`${mode} ${id}: button ${b} is wider than its controls cell ${action.controls}`);
    });
  }
}

for (const [id] of REQUIRED) {
  const direct = measured.direct.find((s) => s.id === id);
  const mesh = measured.mesh.find((s) => s.id === id);
  if (direct && mesh && JSON.stringify(direct) !== JSON.stringify(mesh)) {
    fail(`${id}: Direct and Mesh measure differently\n    direct ${JSON.stringify(direct)}\n    mesh   ${JSON.stringify(mesh)}`);
  }
}

if (failures.length) {
  console.error(`\n${failures.length} failure(s):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`\nok: no row or hint of the Expired card overflows, and no hint is starved, at 320, 484 or 760 px, in Direct and Mesh (Chrome ${chrome})`);

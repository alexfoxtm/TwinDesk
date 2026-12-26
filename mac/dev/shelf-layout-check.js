#!/usr/bin/env node
// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Rendered regression for the File Shelf tab's drawing: mac/dev/shelf-rendered.html builds the real
// shared/ui-shelf.js tab with the real shared/ui-shelf.css, and this check lays it out in headless
// Chrome at the drawing's maximum width and two narrower ones it really sees in the control window.
// Every painted box as Chrome lays it out (its bounding rect, which leaves out a stroke's width) must
// stay inside the 320x170 viewBox;
// each received row and the open slot must stay inside the shelf panel; the dragged file must be out
// to the left of it; and the edge mark must touch the desk's right edge. The drawing is static, so
// the fixture has no animation to settle. Synthetic state only: no window, shelf, file or device.
//   CHROME overrides the browser path. Exit: 0 every measurement passed; 1 an assertion failed;
//   2 no Chrome, so nothing was checked.
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const FIXTURE = path.join(__dirname, 'shelf-rendered.html');
const WIDTHS = [380, 300, 240];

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

function read(width) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-shelf-rendered.'));
  try {
    const run = spawnSync(chrome, [
      '--headless=new', '--use-mock-keychain', '--password-store=basic',
      '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files',
      '--no-first-run', '--no-default-browser-check', '--disable-extensions',
      `--user-data-dir=${profile}`, '--window-size=800,600', '--dump-dom',
      `${pathToFileURL(FIXTURE).href}?width=${width}`,
    ], { encoding: 'utf8', timeout: 120000 });
    if (run.error) throw run.error;
    if (run.status !== 0) throw new Error(`width ${width}: Chrome exited ${run.status}\n${run.stderr}`);
    const m = /<pre id="layout-check">([\s\S]*?)<\/pre>/.exec(run.stdout);
    if (!m) throw new Error(`width ${width}: the fixture wrote no #layout-check`);
    const json = m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
    return JSON.parse(json);
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

const failures = [];
const fail = (msg) => failures.push(msg);

for (const width of WIDTHS) {
  const out = read(width);
  const where = `${width} px`;
  const expected = Math.min(width, 380);
  if (Math.abs(out.svg.width - expected) > 0.5) fail(`${where}: the drawing is ${out.svg.width} wide, not ${expected}`);
  if (Math.abs(out.svg.height - expected * 170 / 320) > 0.5) fail(`${where}: the drawing is ${out.svg.height} high, not its 320:170 ratio`);
  for (const box of out.overflow) fail(`${where}: <${box.tag} class="${box.cls}"> at ${box.x.toFixed(2)},${box.y.toFixed(2)}..${(box.x + box.w).toFixed(2)},${(box.y + box.h).toFixed(2)} leaves 320x170`);

  const byClass = (name) => out.shapes.filter((s) => s.cls.split(/\s+/).includes(name));
  const one = (name) => {
    const hits = byClass(name);
    if (hits.length !== 1) { fail(`${where}: expected one .${name}, got ${hits.length}`); return null; }
    return hits[0];
  };
  const panel = one('sh-panel');
  const desk = one('sh-desk');
  const edge = one('sh-edge');
  const dragged = one('sh-out');
  const slot = one('sh-slot');
  const rows = byClass('sh-item');
  if (rows.length < 2) fail(`${where}: only ${rows.length} received row(s) drawn`);
  const inside = (box, area, what) => {
    if (!box || !area) return;
    if (box.x < area.x - 0.5 || box.y < area.y - 0.5 || box.x + box.w > area.x + area.w + 0.5 || box.y + box.h > area.y + area.h + 0.5) {
      fail(`${where}: ${what} at ${box.x.toFixed(2)},${box.y.toFixed(2)}..${(box.x + box.w).toFixed(2)},${(box.y + box.h).toFixed(2)} is outside the shelf panel`);
    }
  };
  for (const row of rows) inside(row, panel, 'a received row');
  inside(slot, panel, 'the open slot');
  if (dragged && panel && dragged.x + dragged.w > panel.x) fail(`${where}: the dragged file is not out to the left of the shelf`);
  inside(dragged, desk, 'the dragged file');
  inside(edge, desk, 'the edge mark');
  if (edge && desk && Math.abs(edge.x + edge.w - (desk.x + desk.w)) > 1) fail(`${where}: the edge mark does not touch the right edge`);
  console.log(`${where}: ${out.shapes.length} painted boxes, ${rows.length} received rows, no overflow`);
}

if (failures.length) {
  console.error(`\n${failures.length} failure(s):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`\nok: the File Shelf drawing keeps every painted box inside its frame at ${WIDTHS.join(', ')} px (Chrome ${chrome})`);

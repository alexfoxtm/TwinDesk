// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A rename over multi.json must not silence the next write once the ignore window has passed.
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { watchMultiLayout } = require('../multi-layout-watch.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'multi-layout-watch-'));
const filePath = path.join(dir, 'multi.json');
const layout = (rev, x) => ({ rev, by: 'peer', cells: { a: { x, y: 0 } } });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let current = layout(1, 0);
fs.writeFileSync(filePath, JSON.stringify({ layout: current }));

const seen = [];
const layoutSync = {
  layout: current,
  importIfNewer(incoming) {
    this.layout = incoming;
    seen.push(incoming.rev);
    return true;
  },
};

const watch = watchMultiLayout({
  filePath,
  readLayout: () => JSON.parse(fs.readFileSync(filePath, 'utf8')).layout,
  layoutSync,
  onApplied() {},
});

function renameOver(next) {
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ layout: next }));
  fs.renameSync(tmp, filePath);
}

(async () => {
  try {
    watch.start();
    watch.noteWrite();
    renameOver(layout(2, 1));
    await sleep(1000);
    fs.writeFileSync(filePath, JSON.stringify({ layout: layout(3, 2) }));
    await sleep(800);
    assert.ok(seen.includes(3), 'a write after rename-over is adopted once the ignore window has passed');
  } finally {
    watch.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

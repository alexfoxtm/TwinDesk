// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A rename over multi.json must not silence the next write once the ignore window has passed.
'use strict';

const assert = require('assert');
const fs = require('fs');
const { on } = require('node:events');
const { mock } = require('node:test');
const os = require('os');
const path = require('path');
const { watchMultiLayout } = require('../multi-layout-watch.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'multi-layout-watch-'));
const filePath = path.join(dir, 'multi.json');
const layout = (rev, x) => ({ rev, by: 'peer', cells: { a: { x, y: 0 } } });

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
    // Keep the real directory watcher. Advance the debounce only after each
    // matching filesystem event has reached the production callback.
    const observe = mock.method(fs, 'watch');
    mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
    watch.start();
    const watcher = observe.mock.calls[0].result;
    const changed = async () => {
      for await (const [, name] of on(watcher, 'change', { signal: AbortSignal.timeout(2000) })) {
        if (name == null || String(name) === path.basename(filePath)) return;
      }
    };
    watch.noteWrite();
    renameOver(layout(2, 1));
    await changed();
    mock.timers.tick(400);
    assert.deepStrictEqual(seen, [], 'the rename inside the ignore window stays ignored');
    mock.timers.tick(600);
    fs.writeFileSync(filePath, JSON.stringify({ layout: layout(3, 2) }));
    await changed();
    mock.timers.tick(800);
    assert.ok(seen.includes(3), 'a write after rename-over is adopted once the ignore window has passed');
  } finally {
    watch.stop();
    mock.reset();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Multi-device: reload settings.layout from multi.json when another program edits it (debounced).
'use strict';

const fs = require('fs');
const path = require('path');
const L = require('./layout.js');

const DEBOUNCE_MS = 400;
const IGNORE_MS = 800;

function watchMultiLayout({ filePath, readLayout, layoutSync, onApplied }) {
  let timer = null;
  let ignoreUntil = 0;
  let watcher = null;
  let lastCanon = '';

  const noteWrite = () => {
    ignoreUntil = Date.now() + IGNORE_MS;
    if (layoutSync && layoutSync.layout) lastCanon = L.canonical(layoutSync.layout);
  };

  const tick = () => {
    timer = null;
    if (Date.now() < ignoreUntil || !layoutSync) return;
    let raw;
    try { raw = readLayout(); } catch (_) { return; }
    const incoming = L.normalize(raw);
    if (incoming.rev < 1) return;
    const canon = L.canonical(incoming);
    if (canon === lastCanon) return;
    if (!L.newer(incoming, layoutSync.layout)) return;
    if (layoutSync.importIfNewer(incoming)) {
      lastCanon = canon;
      if (onApplied) onApplied();
    }
  };

  const start = () => {
    if (watcher || !filePath) return;
    noteWrite();
    try {
      // Missing at start: do not arm, and do not retry. The stores replace an existing
      // multi.json by renaming a temp file over it. A watch on that file follows the
      // old inode and then stays silent, so watch the directory and keep this name.
      fs.statSync(filePath);
      const dir = path.dirname(filePath);
      const base = path.basename(filePath);
      watcher = fs.watch(dir, (_eventType, filename) => {
        if (filename != null && path.basename(String(filename)) !== base) return;
        clearTimeout(timer);
        timer = setTimeout(tick, DEBOUNCE_MS);
      });
    } catch (e) {
      console.error('[layout-watch] ' + e.message);
    }
  };

  const stop = () => {
    clearTimeout(timer);
    timer = null;
    if (watcher) { watcher.close(); watcher = null; }
  };

  return { start, stop, noteWrite };
}

module.exports = { watchMultiLayout };
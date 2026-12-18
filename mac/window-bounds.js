// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The main window's frame, remembered across opens and restarts (#236): where it was, on which
// display, and how big. Pure, so a test can put a frame on displays that are not here.
'use strict';

const MIN = { width: 760, height: 520 };

const finite = (n) => typeof n === 'number' && Number.isFinite(n);
const usable = (b) => !!b && finite(b.x) && finite(b.y) && finite(b.width) && finite(b.height) && b.width > 0 && b.height > 0;

// The visible part of b inside a, in square points (0 when they do not touch).
function overlap(b, a) {
  const w = Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x);
  const h = Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y);
  return w > 0 && h > 0 ? w * h : 0;
}

// The display a saved frame belongs to: the one it covers most, else the one whose middle is
// nearest (a display that was unplugged leaves nothing to overlap), else the first (primary).
function displayFor(b, areas) {
  let best = null;
  let bestScore = 0;
  for (const a of areas) {
    const score = overlap(b, a);
    if (score > bestScore) { best = a; bestScore = score; }
  }
  if (best) return best;
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  let nearest = areas[0];
  let near = Infinity;
  for (const a of areas) {
    const d = (a.x + a.width / 2 - cx) ** 2 + (a.y + a.height / 2 - cy) ** 2;
    if (d < near) { near = d; nearest = a; }
  }
  return nearest;
}

const clamp = (v, lo, hi) => (hi < lo ? lo : Math.min(Math.max(v, lo), hi));

// saved: {x, y, width, height} from an earlier open (or nothing). areas: each display's workArea
// ({x, y, width, height}, the menu bar and Dock already taken out). Returns a frame fully inside
// one display, or null when there is nothing saved to restore.
function restore(saved, areas, min = MIN) {
  const list = (areas || []).filter(usable);
  if (!list.length || !usable(saved)) return null;
  const a = displayFor(saved, list);
  const width = clamp(Math.round(saved.width), Math.max(1, min.width), a.width);
  const height = clamp(Math.round(saved.height), Math.max(1, min.height), a.height);
  return {
    x: Math.round(clamp(saved.x, a.x, a.x + a.width - width)),
    y: Math.round(clamp(saved.y, a.y, a.y + a.height - height)),
    width,
    height,
  };
}

// Listen on a window and save its frame once the person stops moving or resizing it (400 ms), on
// hide and on close. Nothing is saved while it is minimized or full screen: that frame is not the
// one to come back to. Returns the flush so a caller can save right now.
function track(win, save, { delay = 400, timers = { setTimeout, clearTimeout } } = {}) {
  let timer = null;
  const flush = () => {
    if (timer) { timers.clearTimeout(timer); timer = null; }
    if (!win || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
    save(win.getBounds());
  };
  const later = () => {
    if (timer) timers.clearTimeout(timer);
    timer = timers.setTimeout(flush, delay);
  };
  win.on('resize', later);
  win.on('move', later);
  win.on('hide', flush);
  win.on('close', flush);
  return { flush, later };
}

module.exports = { MIN, overlap, displayFor, restore, track };

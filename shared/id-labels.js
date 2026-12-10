// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Identify's numbers (#182): one label per monitor, each as large and as close to its monitor's
// middle as the monitor allows, and never on top of another label.
//
// The plain centre of each monitor is not enough: two monitors set to mirror, or small monitors
// whose labels are wider than they are, put their centres within one label's size of each other,
// so the numbers cover each other (the KDE Wayland report). Here each label tries, in order, its
// monitor's middle, corners and edge middles, and an earlier label may move to another of its own
// spots when that lets a later one fit (a bounded search, so a few monitors cost little). Only when
// no monitor-sized arrangement is possible does the size shrink, and only when even the smallest
// readable size is impossible do the labels go in a row below every monitor.
//
// Pure JavaScript, no I/O: the helper draws these rectangles on Wayland (linux-helper/src/wlstrip.c)
// and the app's own windows use them elsewhere (shared/kvm-map.js).
'use strict';

const PREFERRED = 200; // the label's size when the monitor has room (the helper's old square)
const MIN = 64; // smaller than this a number is not readable
const GAP = 8; // between a label and its monitor's edge, and between the fallback row's labels
const STEP = 8; // how much the size shrinks per try
const NODES = 20000; // search limit: beyond it, shrink instead

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// Where a label of size s may go on monitor m: its middle, four corners, then edge middles.
function anchors(m, s) {
  const inset = Math.min(GAP, Math.max(0, Math.floor((m.w - s) / 2)), Math.max(0, Math.floor((m.h - s) / 2)));
  const left = m.x + inset;
  const right = m.x + m.w - s - inset;
  const top = m.y + inset;
  const bottom = m.y + m.h - s - inset;
  const cx = m.x + Math.floor((m.w - s) / 2);
  const cy = m.y + Math.floor((m.h - s) / 2);
  const all = [[cx, cy], [left, top], [right, top], [left, bottom], [right, bottom], [cx, top], [cx, bottom], [left, cy], [right, cy]];
  const seen = new Set();
  return all.filter(([x, y]) => {
    const k = x + ',' + y;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// One label of size s per monitor, none overlapping, or null. Earlier labels are moved when that
// is what lets every one fit, so a monitor whose middle is taken keeps its own label nearby.
function fit(monitors, sizes) {
  const out = [];
  let left = NODES;
  const walk = (i) => {
    if (i === monitors.length) return true;
    if (--left < 0) return false;
    const m = monitors[i];
    const s = sizes[i];
    for (const [x, y] of anchors(m, s)) {
      const label = { x, y, w: s, h: s, n: m.n };
      if (out.some((o) => overlaps(o, label))) continue;
      out.push(label);
      if (walk(i + 1)) return true;
      out.pop();
      if (left < 0) return false;
    }
    return false;
  };
  return walk(0) ? out : null;
}

// monitors: [{ x, y, w, h, n }] in screen points (n: the number shown). Returns the labels as
// [{ x, y, w, h, n }], in the same order.
function place(monitors) {
  if (!Array.isArray(monitors) || !monitors.length) return [];
  const ms = monitors.map((m, i) => ({
    x: Math.round(m.x) || 0,
    y: Math.round(m.y) || 0,
    w: Math.max(1, Math.round(m.w) || 1),
    h: Math.max(1, Math.round(m.h) || 1),
    n: Number.isFinite(m.n) ? m.n : i + 1,
  }));
  // A monitor smaller than the smallest readable label gets one anyway: it may extend past the
  // monitor, but the number stays readable, and the search keeps it off the other labels.
  const preferred = ms.map((m) => Math.min(PREFERRED, Math.max(MIN, Math.min(m.w, m.h))));
  let labels = fit(ms, preferred);
  if (labels) return labels;
  for (let s = Math.min(...preferred) - STEP; s >= MIN; s -= STEP) {
    labels = fit(ms, ms.map(() => s));
    if (labels) return labels;
  }
  // No room on or around the monitors for a readable set: a row below all of them, still readable.
  const x0 = Math.min(...ms.map((m) => m.x));
  const y1 = Math.max(...ms.map((m) => m.y + m.h));
  return ms.map((m, i) => ({ x: x0 + i * (MIN + GAP), y: y1 + GAP, w: MIN, h: MIN, n: m.n }));
}

module.exports = { PREFERRED, MIN, GAP, overlaps, anchors, place };

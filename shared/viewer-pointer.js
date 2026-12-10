// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's pointer over the picture a phone or tablet is watching, in its full-screen
// viewer (viewer.js draws it, mac/pointer-feed.js sends the position). Pure: no DOM, so
// shared/test/viewer-pointer.js checks it on its own.
//
// The position is normalized to the picture: 0..1 is inside it, and a pointer on another display
// (or past an edge) is outside 0..1. The view is where the picture is drawn now ({x, y, w, h}),
// which already has the viewer's zoom and pan in it.
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ViewerPointer = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // An untrusted pointer from screen.state: {x, y} when both are finite numbers, else null.
  // Missing (no pointer, or null to hide it) means no overlay.
  function read(value) {
    if (!value || typeof value !== 'object') return null;
    const { x, y } = value;
    if (typeof x !== 'number' || !Number.isFinite(x)) return null;
    if (typeof y !== 'number' || !Number.isFinite(y)) return null;
    return { x, y };
  }

  // Where the pointer lands in the view, or null when there is no position or it is outside the
  // drawn frame. The frame's own edges count as inside. A zero-sized frame has nothing to land on.
  function map(pos, frame) {
    if (!pos || !frame) return null;
    const { x, y } = pos;
    const { x: fx, y: fy, w, h } = frame;
    if (![x, y, fx, fy, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return null;
    const vx = fx + x * w;
    const vy = fy + y * h;
    if (vx < fx || vx > fx + w || vy < fy || vy > fy + h) return null;
    return { x: vx, y: vy };
  }

  return { read, map };
});

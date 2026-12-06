// TwinDesk — GPL-3.0, see LICENSE.
// Slot 0's size (Extend's TwinDesk display) from the viewing device's usable pane, as its viewer
// reports it in screen.policy {width, height} (device pixels). One rule for every phone and tablet:
// - the pane's aspect ratio, so the picture fills it with no bars;
// - 2x HiDPI: the pane's pixels at half are the display's points, as before;
// - a long side of at least 800 pt: macOS keeps a virtual display at 2x only then (a narrow cover
//   screen is scaled up whole, never clamped on one side);
// - even sizes, and inside the helper's envelope (mac-helper VirtualDisplayReshape.envelopeFloor,
//   4320 px), so a rotation or a fold is applied to the same display in place.
'use strict';

const LONG_MIN_PT = 800;
const ENVELOPE_PT = 2160; // VirtualDisplayReshape.envelopeFloor (4320 px) at 2x
// A sliver of a pane (a thin split-screen strip) keeps this ratio instead: thin bars beat a display
// macOS may refuse.
const MAX_ASPECT = 4;

const even = (v) => Math.max(2, Math.round(v / 2) * 2);

// {width, height} device pixels -> {width, height, hiDPI: true} points, or null for no usable pane.
function slotShape(pane) {
  const w = Number(pane && pane.width), h = Number(pane && pane.height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  let wPt = w / 2, hPt = h / 2;
  if (wPt / hPt > MAX_ASPECT) hPt = wPt / MAX_ASPECT;
  else if (hPt / wPt > MAX_ASPECT) wPt = hPt / MAX_ASPECT;
  const long = Math.max(wPt, hPt);
  const k = long < LONG_MIN_PT ? LONG_MIN_PT / long : long > ENVELOPE_PT ? ENVELOPE_PT / long : 1;
  return { width: even(wPt * k), height: even(hPt * k), hiDPI: true };
}

module.exports = { slotShape, LONG_MIN_PT, ENVELOPE_PT, MAX_ASPECT };

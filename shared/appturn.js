// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone window turning with what it shows (#258), Mac, Windows and Linux phoneview.js.
// An app window: its app runs on a virtual display of the window's size (scrcpy new_display + flex).
// An app that wants landscape (a video in full screen) turns that display round; its picture then
// came in landscape into a portrait window, small between bars. Now the window turns with it, and
// the display keeps its size underneath (the window's resize swaps back while it's turned), so the
// app isn't asked to lay out again. It turns back when the app does.
// The window's Auto-rotate (the side rail, Phone › settings.phone.autoRotate, on unless switched off)
// turns this off: the window keeps its shape. For the phone's screen it's the same: off, the mirror
// window no longer turns when the phone does.
'use strict';

const { appSize } = require('./appsize.js');

const autoRotate = (settings) => ((settings && settings.phone) || {}).autoRotate !== false;

function phoneAspect(display) {
  const w = display?.w, h = display?.h;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 160 || h < 160 || w > 16384 || h > 16384) return null;
  return Math.min(w, h) / Math.max(w, h);
}

// Only a physical aspect change (fold or unfold) reshapes an app's independent display.
// Rotating the handset leaves this ratio unchanged; the app still owns its own orientation.
function appPhoneSized(v, display, auto, work) {
  const aspect = phoneAspect(display);
  if (aspect == null) return false;
  const previous = v.phoneAspect;
  if (previous != null && Math.abs(previous - aspect) < 0.01) return false;
  if (!auto) { v.phoneAspect = aspect; return false; }
  const w = v.win, st = v.stage;
  if (!st || !w || w.isDestroyed() || w.isFullScreen() || w.isMaximized()) return false;
  const b = w.getBounds();
  const chrome = { w: b.width - st.w, h: b.height - st.h };
  const landscape = st.w > st.h;
  let width = landscape ? st.w : st.h * aspect;
  let height = landscape ? st.w * aspect : st.h;
  const scale = Math.min(1, (work.width - chrome.w) / width, (work.height - chrome.h) / height);
  if (!(scale > 0)) return false;
  width = Math.max(220, Math.round(width * scale + chrome.w));
  height = Math.max(300, Math.round(height * scale + chrome.h));
  const x = Math.max(work.x, Math.min(b.x, work.x + work.width - width));
  const y = Math.max(work.y, Math.min(b.y, work.y + work.height - height));
  w.setBounds({ x, y, width, height });
  v.phoneAspect = aspect;
  return true;
}

// The picture's size changed (the session's 'size'). Returns true when the window was turned.
function appSized(v, size, auto) {
  const land = size.width > size.height;
  if (v.baseLand === undefined) v.baseLand = land; // the display as it was made
  v.turned = land !== v.baseLand;
  const w = v.win;
  const st = v.stage;
  if (!auto || !st || !w || w.isDestroyed() || w.isFullScreen() || w.isMaximized()) return false;
  if ((st.w > st.h) === land || st.w === st.h) return false;
  const b = w.getContentBounds();
  w.setContentBounds({ x: b.x, y: b.y, width: Math.max(200, Math.round(b.width - st.w + st.h)), height: Math.max(200, Math.round(b.height - st.h + st.w)) });
  return true;
}

// The window's area changed (the renderer's 'resize' {w, h: device pixels, cw, ch: its own}): the
// size for the virtual display, its sides swapped back while the app has it turned round.
function appResized(v, m) {
  if (Number.isFinite(m.cw) && Number.isFinite(m.ch) && m.cw > 0 && m.ch > 0) v.stage = { w: m.cw, h: m.ch };
  let [w, h] = appSize(m.w, m.h);
  if (v.turned) [w, h] = [h, w];
  v.baseLand = w > h;
  return [w, h];
}

module.exports = { autoRotate, appSized, appResized, phoneAspect, appPhoneSized };

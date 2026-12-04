// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/appturn.js (#258): an app window turns with its app's display, and its display keeps its size.
'use strict';
const assert = require('assert');
const { appSized, appResized, autoRotate, phoneAspect, appPhoneSized } = require('../appturn.js');

function win(w, h) {
  const b = { x: 10, y: 20, width: w, height: h };
  return { b, isDestroyed: () => false, isFullScreen: () => false, isMaximized: () => false,
    getBounds: () => ({ ...b }), setBounds: (n) => Object.assign(b, n),
    getContentBounds: () => ({ ...b }), setContentBounds: (n) => Object.assign(b, n) };
}

// A portrait window (a 40 px bar above its 400 × 720 picture area).
const v = { win: win(400, 760) };
assert.deepStrictEqual(appResized(v, { w: 800, h: 1440, cw: 400, ch: 720 }), [800, 1440]);
assert.strictEqual(appSized(v, { width: 800, height: 1440 }, true), false); // as made: nothing to do
// The app goes landscape: its display turns, the window follows (bar kept).
assert.strictEqual(appSized(v, { width: 1440, height: 800 }, true), true);
assert.deepStrictEqual([v.win.b.width, v.win.b.height], [720, 440]);
// The window's resize that follows: the display keeps its portrait size underneath.
assert.deepStrictEqual(appResized(v, { w: 1440, h: 800, cw: 720, ch: 400 }), [800, 1440]);
assert.strictEqual(appSized(v, { width: 1440, height: 800 }, true), false); // already landscape
// The app turns back: so does the window, and the display stays as it was.
assert.strictEqual(appSized(v, { width: 800, height: 1440 }, true), true);
assert.deepStrictEqual([v.win.b.width, v.win.b.height], [400, 760]);
assert.deepStrictEqual(appResized(v, { w: 800, h: 1440, cw: 400, ch: 720 }), [800, 1440]);
// Made landscape by hand (Rotate the window): the display follows the window, nothing turned.
assert.deepStrictEqual(appResized(v, { w: 1440, h: 800, cw: 720, ch: 400 }), [1440, 800]);
assert.strictEqual(appSized(v, { width: 1440, height: 800 }, true), false);
assert.strictEqual(v.turned, false);
// Auto-rotate off: the window keeps its shape.
const o = { win: win(400, 760) };
appResized(o, { w: 800, h: 1440, cw: 400, ch: 720 });
appSized(o, { width: 800, height: 1440 }, false);
assert.strictEqual(appSized(o, { width: 1440, height: 800 }, false), false);
assert.deepStrictEqual([o.win.b.width, o.win.b.height], [400, 760]);
assert.strictEqual(autoRotate({ phone: {} }), true);
assert.strictEqual(autoRotate({ phone: { autoRotate: false } }), false);

// Unfolding changes the physical shape while the app's own portrait or landscape orientation stays.
const cover = { w: 1080, h: 2424 }, inner = { w: 2076, h: 2152 };
const work = { x: 0, y: 0, width: 1200, height: 1000 };
const fold = { win: win(400, 760), stage: { w: 400, h: 720 }, phoneAspect: phoneAspect(cover) };
assert.strictEqual(appPhoneSized(fold, inner, true, work), true);
assert.deepStrictEqual([fold.win.b.width, fold.win.b.height], [695, 760]);
appResized(fold, { w: 1390, h: 1440, cw: 695, ch: 720 });
fold.win.b.width = 650; // a manual resize persists until another physical shape change
appResized(fold, { w: 1300, h: 1440, cw: 650, ch: 720 });
assert.strictEqual(appPhoneSized(fold, { w: inner.h, h: inner.w }, true, work), false);
assert.strictEqual(fold.win.b.width, 650);
assert.strictEqual(appPhoneSized(fold, cover, true, work), true);
assert.deepStrictEqual([fold.win.b.width, fold.win.b.height], [321, 760]);
const turned = { win: win(760, 440), stage: { w: 720, h: 400 }, phoneAspect: phoneAspect(cover), turned: true };
assert.strictEqual(appPhoneSized(turned, inner, true, work), true);
assert.deepStrictEqual([turned.win.b.width, turned.win.b.height], [760, 735]);
assert.strictEqual(turned.turned, true);

// Disabled following, invalid telemetry and windows under system layout control keep their bounds.
for (const display of [null, { w: 0, h: 2152 }, { w: Infinity, h: 2152 }, { w: 800.5, h: 2152 }]) {
  assert.strictEqual(phoneAspect(display), null);
}
const fixed = { win: win(400, 760), stage: { w: 400, h: 720 }, phoneAspect: phoneAspect(cover) };
assert.strictEqual(appPhoneSized(fixed, inner, false, work), false);
assert.deepStrictEqual([fixed.win.b.width, fixed.win.b.height], [400, 760]);
fixed.win.isMaximized = () => true;
assert.strictEqual(appPhoneSized(fixed, cover, true, work), false);
assert.deepStrictEqual([fixed.win.b.width, fixed.win.b.height], [400, 760]);
fixed.win.isMaximized = () => false;
assert.strictEqual(appPhoneSized(fixed, cover, true, work), true);
assert.deepStrictEqual([fixed.win.b.width, fixed.win.b.height], [321, 760]);
console.log('passed: appturn');

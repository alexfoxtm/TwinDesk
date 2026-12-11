// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone-window trackpad scrolls: sub-step pixel notches add up, a line notch stays one notch,
// and the leftover is kept. Mac scale 1/40; Windows and Linux share 1/100.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PhoneScroll, PHONE_SCROLL_STEP } = require('../phone-scroll.js');

const STEP = PHONE_SCROLL_STEP;
const root = path.join(__dirname, '../..');

function feed(scroll, pixels, scale, mode) {
  const sent = [];
  for (const px of pixels) sent.push(scroll.wheel(0, px, mode, scale));
  return sent;
}

// Mac: 1/8 px is 1/320 of a notch, under one step. Four of them stay put. The fifth completes
// a step. A line notch in between is one scroll and leaves the pixel remainder where it was.
{
  const s = new PhoneScroll();
  const early = feed(s, [1 / 8, 1 / 8, 1 / 8, 1 / 8], 1 / 40, 0);
  assert.deepEqual(early.map((m) => m.vs), [0, 0, 0, 0]);
  assert.equal(s.restY, 4 / 320);
  const notch = s.wheel(0, 1, 1, 1 / 40);
  assert.deepEqual(notch, { hs: 0, vs: -1 });
  assert.equal(s.restY, 4 / 320, 'a line notch does not spend the pixel remainder');
  const fifth = s.wheel(0, 1 / 8, 0, 1 / 40);
  assert.equal(fifth.vs, -STEP);
  assert.equal(s.restY, 0);
  const sixth = s.wheel(0, 1 / 8, 0, 1 / 40);
  assert.equal(sixth.vs, 0);
  assert.equal(s.restY, 1 / 320, 'the leftover of an unfinished step stays');
  const rest = s.wheel(0, 1 / 2, 0, 1 / 40); // 1/2 px = 1/80 notch = 0.8 step, plus 1/320 = one step
  assert.equal(rest.vs, -STEP);
  assert.ok(Math.abs(s.restY) < 1e-12);
}

// The same rule at the Windows and Linux scale. One pixel is 1/100 of a notch, still under a
// step; the second pixel crosses it and keeps what is left.
{
  const s = new PhoneScroll();
  assert.equal(s.wheel(0, 1, 0, 1 / 100).vs, 0);
  const second = s.wheel(0, 1, 0, 1 / 100);
  assert.equal(second.vs, -STEP);
  assert.ok(Math.abs(s.restY - (0.02 - STEP)) < 1e-12, 'the leftover is not dropped');
  let scaled = 0.02;
  let sent = STEP;
  for (let i = 0; i < 8; i++) {
    scaled += 0.01;
    sent += -s.wheel(0, 1, 0, 1 / 100).vs;
  }
  assert.ok(Math.abs(sent + s.restY - scaled) < 1e-12);
  assert.ok(s.restY !== 0);
}

// One line-mode notch scrolls once, including the other way, and a second event scrolls again.
{
  const s = new PhoneScroll();
  assert.deepEqual(s.wheel(1, 0, 1, 1 / 100), { hs: -1, vs: 0 });
  assert.deepEqual(s.wheel(0, -1, 1, 1 / 40), { hs: 0, vs: 1 });
  assert.equal(s.restX, 0);
  assert.equal(s.restY, 0);
}

// A pixel flick that already clears a step scrolls on that event. The scale is unchanged:
// 40 px on the Mac is still one notch.
{
  const s = new PhoneScroll();
  assert.equal(s.wheel(0, 40, 0, 1 / 40).vs, -1);
  assert.equal(s.restY, 0);
  const part = s.wheel(4, 0, 0, 1 / 40); // 4/40 = 0.1 notch = 6.4 steps
  assert.equal(part.hs, -6 * STEP);
  assert.ok(Math.abs(s.restX - (0.1 - 6 * STEP)) < 1e-12);
}

// Each desktop wires the same function. Pinch still returns before it. The iPhone viewer
// never registers this wheel listener (onAndroidPointer bails when screenOS is ios).
function wired(rel, call) {
  const src = fs.readFileSync(path.join(root, rel), 'utf8');
  const pinch = src.indexOf('if (e.ctrlKey)');
  const use = src.indexOf(call);
  const ret = src.indexOf('return;', pinch);
  assert.ok(pinch > 0 && ret > pinch && use > ret, rel);
  assert.ok(src.includes("t: 'scroll'") && src.indexOf("t: 'scroll'") > use, rel);
}
wired('mac/phoneview-renderer.js', 'phoneScroll.wheel(e.deltaX, e.deltaY, e.deltaMode, 1 / 40)');
wired('windows/phoneview-renderer.js', 'phoneScroll.wheel(e.deltaX, e.deltaY, e.deltaMode, 1 / 100)');
wired('linux/phoneview-renderer.js', 'phoneScroll.wheel(e.deltaX, e.deltaY, e.deltaMode, 1 / 100)');
{
  const mac = fs.readFileSync(path.join(root, 'mac/phoneview-renderer.js'), 'utf8');
  assert.match(mac, /function onAndroidPointer\(type, handler, options\) \{\s*if \(!iosScreen\) canvas\.addEventListener\(type, handler, options\);/);
}

console.log('phone-scroll: ok');

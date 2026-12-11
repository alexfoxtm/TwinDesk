// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone-window trackpad scrolls: sub-step pixel notches add up, a line notch stays one notch,
// and the leftover is kept. Mac scale 1/40; Windows and Linux share 1/100.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { PhoneScroll, PHONE_SCROLL_STEP, iosPhoneWindow } = require('../phone-scroll.js');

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
  const back = src.indexOf('return;', pinch);
  const direct = src.indexOf("q.get('phoneOS') === 'ios'", pinch);
  const use = src.indexOf(call);
  assert.ok(pinch > 0 && back > pinch && direct > back && use > direct, rel);
}
wired('mac/phoneview-renderer.js', 'phoneScroll.wheel(e.deltaX, e.deltaY, e.deltaMode, 1 / 40)');
wired('windows/phoneview-renderer.js', 'phoneScroll.wheel(e.deltaX, e.deltaY, e.deltaMode, 1 / 100)');
wired('linux/phoneview-renderer.js', 'phoneScroll.wheel(e.deltaX, e.deltaY, e.deltaMode, 1 / 100)');
{
  const mac = fs.readFileSync(path.join(root, 'mac/phoneview-renderer.js'), 'utf8');
  assert.match(mac, /function onAndroidPointer\(type, handler, options\) \{\s*if \(!iosScreen\) canvas\.addEventListener\(type, handler, options\);/);
}

// A controlled iPhone leaves screenOS unset, so the wheel listener stays. One ordinary pixel
// used to start its USB swipe at once. phoneOS=ios keeps that dispatch; an Android window
// (no phoneOS) still waits for a step.
function openWheel(rel, search) {
  const sent = [];
  const pointers = new Map();
  const el = () => ({
    hidden: false, style: {}, dataset: {}, children: [], parentNode: null,
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {}, addEventListener() {}, append() {}, prepend() {}, replaceChildren() {},
    appendChild(child) { return child; },
    insertBefore(node) { return node; }, focus() {},
  });
  const stage = Object.assign(el(), { clientWidth: 300, clientHeight: 600 });
  const canvas = Object.assign(el(), {
    width: 100, height: 200,
    addEventListener(name, fn) { pointers.set(name, fn); },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 600, right: 300, bottom: 600 }),
    getContext: () => ({ fillRect() {}, drawImage() {} }),
  });
  const nodes = { screen: canvas, stage, status: el(), title: el(), panel: el(), fullBtn: el(), panelBtn: el() };
  const body = el();
  const tools = el();
  const windowObj = {
    phoneview: { on() {}, send(m) { sent.push(m); }, drop() {} },
    PlayerI18n: { translate() {}, text() {}, literal() {}, t: (k) => k, onChange() {} },
    addEventListener() {},
    PhoneScroll,
  };
  vm.runInContext(fs.readFileSync(path.join(root, rel), 'utf8'), vm.createContext({
    window: windowObj,
    document: {
      body,
      getElementById: (id) => nodes[id] || null,
      querySelector: (sel) => (sel === '#bar .tools' ? tools : el()),
      addEventListener() {},
      createElement: () => el(),
    },
    location: { search },
    URLSearchParams, devicePixelRatio: 2,
    VideoDecoder: class {}, EncodedVideoChunk: class {},
    ResizeObserver: class { observe() {} },
    performance: { now: () => 0 }, console,
    setTimeout() { return 0; }, clearTimeout() {},
  }));
  return { sent, wheel: pointers.get('wheel') };
}

function scrolls(sent) {
  return sent.filter((m) => m.t === 'scroll');
}

{
  const mac = openWheel('mac/phoneview-renderer.js', '?kind=screen&phoneOS=ios');
  mac.wheel({ deltaX: 0, deltaY: 0.125, deltaMode: 0, clientX: 10, clientY: 10, preventDefault() {} });
  const first = scrolls(mac.sent);
  assert.equal(first.length, 1, 'a controlled iPhone pixel wheel emits on the first event');
  assert.equal(first[0].vs, -0.125 / 40);
  assert.equal(first[0].hs || 0, 0);
  mac.wheel({ deltaX: 0, deltaY: 0.125, deltaMode: 0, clientX: 10, clientY: 10, preventDefault() {} });
  assert.equal(scrolls(mac.sent).length, 2, 'the second pixel is not held for an Android step');
  assert.equal(scrolls(mac.sent)[1].vs, -0.125 / 40);
  mac.sent.length = 0;
  mac.wheel({ deltaX: 0, deltaY: 1, deltaMode: 1, clientX: 10, clientY: 10, preventDefault() {} });
  assert.equal(scrolls(mac.sent).length, 1);
  assert.equal(scrolls(mac.sent)[0].vs, -1);
  assert.equal(scrolls(mac.sent)[0].hs || 0, 0);
  mac.sent.length = 0;
  mac.wheel({ deltaX: 0, deltaY: 4, deltaMode: 0, ctrlKey: true, clientX: 10, clientY: 10, preventDefault() {} });
  assert.equal(scrolls(mac.sent).length, 0);
  assert.ok(mac.sent.some((m) => m.t === 'touch'));

  const viewOnly = openWheel('mac/phoneview-renderer.js', '?kind=screen&screenOS=ios&phoneOS=ios');
  assert.equal(viewOnly.wheel, undefined, 'a view-only iPhone screen still has no wheel listener');

  const android = openWheel('mac/phoneview-renderer.js', '?kind=screen');
  android.wheel({ deltaX: 0, deltaY: 0.125, deltaMode: 0, clientX: 10, clientY: 10, preventDefault() {} });
  assert.equal(scrolls(android.sent).length, 0, 'an Android pixel below one step still waits');

  for (const rel of ['windows/phoneview-renderer.js', 'linux/phoneview-renderer.js']) {
    const iphone = openWheel(rel, '?kind=screen&phoneOS=ios');
    iphone.wheel({ deltaX: 0, deltaY: 1, deltaMode: 0, clientX: 10, clientY: 10, preventDefault() {} });
    const sent = scrolls(iphone.sent);
    assert.equal(sent.length, 1, rel);
    assert.equal(sent[0].vs, -1 / 100);
    iphone.sent.length = 0;
    iphone.wheel({ deltaX: 0, deltaY: 1, deltaMode: 1, clientX: 10, clientY: 10, preventDefault() {} });
    assert.equal(scrolls(iphone.sent)[0].vs, -1);
    const held = openWheel(rel, '?kind=screen');
    held.wheel({ deltaX: 0, deltaY: 1, deltaMode: 0, clientX: 10, clientY: 10, preventDefault() {} });
    assert.equal(scrolls(held.sent).length, 0, rel);
  }
}

{
  assert.equal(iosPhoneWindow({ usb: 'udid' }), true);
  assert.equal(iosPhoneWindow({ relay: { id: 'ios-phone', host: 'mac' } }), true);
  assert.equal(iosPhoneWindow({ relay: { os: 'android' } }), false);
  assert.equal(iosPhoneWindow({}), false);
  assert.equal(iosPhoneWindow({ native: true, os: 'ios' }), true);
  assert.equal(iosPhoneWindow({ native: true, os: 'android' }), false);
  const sandbox = {};
  vm.runInContext(fs.readFileSync(path.join(root, 'shared/phone-scroll.js'), 'utf8'), vm.createContext(sandbox));
  assert.equal(typeof sandbox.window, 'undefined');
  assert.equal(sandbox.take, undefined);
  assert.equal(sandbox.api, undefined);
  assert.equal(sandbox.PHONE_SCROLL_STEP, undefined);
  const page = { window: {} };
  vm.runInContext(fs.readFileSync(path.join(root, 'shared/phone-scroll.js'), 'utf8'), vm.createContext(page));
  assert.equal(typeof page.window.PhoneScroll, 'function');
  assert.equal(page.take, undefined);
  assert.equal(page.api, undefined);
  assert.equal(page.PHONE_SCROLL_STEP, undefined);
  for (const rel of ['mac/phoneview.js', 'windows/phoneview.js', 'linux/phoneview.js']) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    const at = src.indexOf("phoneview.html");
    assert.match(src.slice(at, at + 800), /phoneOS: P\.OS\.IOS/, rel);
  }
}

console.log('phone-scroll: ok');

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Remote's touchpad with a trackpad attached (iPad, TwinDesk Web): hovering moves the pointer,
// a two-finger scroll arrives as a wheel and scrolls, and the touch path is unchanged.
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = path.join(__dirname, '../../android/app/src/main/assets/web/remote.js');

function stub(id) {
  const listeners = new Map();
  const classes = new Set();
  return {
    id,
    listeners,
    addEventListener(type, fn) {
      const all = listeners.get(type) || [];
      all.push(fn);
      listeners.set(type, all);
    },
    removeEventListener() {},
    dispatch(type, event) {
      for (const fn of listeners.get(type) || []) fn(event);
    },
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      contains: (n) => classes.has(n),
      toggle(n, on) {
        const value = on === undefined ? !classes.has(n) : !!on;
        if (value) classes.add(n); else classes.delete(n);
        return value;
      },
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    style: {},
    dataset: {},
    hidden: false,
    textContent: '',
    value: '',
    append() {},
    querySelector: () => stub('knob'),
    getBoundingClientRect: () => ({ width: 100, height: 100, left: 0, top: 0 }),
    setAttribute() {},
    getAttribute() { return ''; },
    focus() {},
    blur() {},
  };
}

function fixture() {
  const nodes = new Map();
  const sent = [];
  const moves = [];
  const frames = [];
  let now = 1000;
  const node = (id) => {
    if (!nodes.has(id)) nodes.set(id, stub(id));
    return nodes.get(id);
  };
  const document = {
    hidden: false,
    documentElement: {},
    body: stub('body'),
    getElementById: node,
    querySelectorAll: () => [],
    createElement: () => stub('made'),
    addEventListener() {},
  };
  const window = {
    innerWidth: 1024,
    innerHeight: 768,
    orientation: 0,
    addEventListener() {},
    removeEventListener() {},
    localStorage: { getItem: () => null, setItem() {} },
  };
  const TD = {
    lang: () => 'en',
    tr: (text) => text.replace(/^[^|]*\|/, ''),
    send: (m) => sent.push(JSON.parse(m)),
    tick() {},
    event() {},
    move: (...args) => moves.push(args),
    haptic() {},
    pad() {},
    setPad() {},
    setLayout() {},
    motion() {},
    ready() {},
  };
  vm.runInNewContext(readFileSync(SOURCE, 'utf8'), {
    window,
    document,
    TD,
    navigator: { getGamepads: () => [] },
    screen: { orientation: { angle: 0 } },
    location: { protocol: 'https:', pathname: '/' },
    localStorage: window.localStorage,
    performance: { now: () => now },
    setTimeout: () => 0,
    clearTimeout() {},
    setInterval: () => 0,
    requestAnimationFrame: (fn) => frames.push(fn),
    console,
  });
  window.tdRecv({ t: 'opts', mode: 'pad', connected: true, speed: 1, tap: true, smooth: true });
  const pad = node('pad');
  const frame = () => { for (const fn of frames.splice(0)) fn(); };
  const pointer = (type, x, y, extra = {}) => pad.dispatch(type, {
    pointerId: 1, pointerType: 'touch', clientX: x, clientY: y, buttons: type === 'pointerup' ? 0 : 1, preventDefault() {}, ...extra,
  });
  const wheel = (dx, dy) => {
    let prevented = 0;
    pad.dispatch('wheel', { deltaX: dx, deltaY: dy, deltaMode: 0, preventDefault: () => { prevented++; } });
    return prevented;
  };
  return { sent, moves, frame, pointer, wheel, pad, advance: (ms) => { now += ms; } };
}

// Hovering: a pointer with no button down moves the computer's pointer by its own delta, 1:1:
// the first move only records where the pointer is.
{
  const f = fixture();
  f.pointer('pointermove', 100, 100, { pointerType: 'mouse', buttons: 0 });
  f.frame();
  assert.deepEqual(f.moves, [], 'the first hover move has no delta yet');
  f.pointer('pointermove', 130, 120, { pointerType: 'mouse', buttons: 0 });
  f.frame();
  assert.deepEqual(f.moves, [[0, 30, 20, true]], 'a hover moves by its delta, unscaled');
  f.moves.length = 0;
  f.pointer('pointermove', 160, 120, { pointerType: 'mouse', buttons: 1 });
  f.frame();
  assert.deepEqual(f.moves, [], 'a held button does not hover-move (the drag path owns it)');
  f.pointer('pointermove', 190, 120, { pointerType: 'mouse', buttons: 0 });
  f.frame();
  assert.deepEqual(f.moves, [[0, 30, 0, true]], 'after the button, hover resumes from where the pointer is');
  f.moves.length = 0;
  f.pad.dispatch('pointerleave', { pointerId: 1, pointerType: 'mouse' });
  f.pointer('pointermove', 300, 300, { pointerType: 'mouse', buttons: 0 });
  f.frame();
  assert.deepEqual(f.moves, [], 'leaving the pad forgets the last hover point');
}

// A press is a hover held down: after pressing and sliding, the next hover resumes from where
// the press ended, not from where it began (the press travel must not jump the pointer).
{
  const f = fixture();
  f.pointer('pointermove', 100, 100, { pointerType: 'mouse', buttons: 0 });
  f.pointer('pointerdown', 100, 100, { pointerType: 'mouse' });
  f.pointer('pointermove', 200, 150, { pointerType: 'mouse' });
  f.pointer('pointerup', 200, 150, { pointerType: 'mouse' });
  f.frame();
  f.moves.length = 0;
  f.pointer('pointermove', 210, 150, { pointerType: 'mouse', buttons: 0 });
  f.frame();
  assert.deepEqual(f.moves, [[0, 10, 0, true]], 'the hover after a press resumes where the press ended');
}

// A touch press and lift leaves the mouse hover alone: the next hover is not measured from it.
{
  const f = fixture();
  f.pointer('pointermove', 100, 100, { pointerType: 'mouse', buttons: 0 });
  f.pointer('pointerdown', 400, 400);
  f.pointer('pointermove', 500, 450);
  f.pointer('pointerup', 500, 450);
  f.frame();
  f.moves.length = 0;
  f.pointer('pointermove', 110, 100, { pointerType: 'mouse', buttons: 0 });
  f.frame();
  assert.deepEqual(f.moves, [[0, 10, 0, true]], 'a touch between hovers does not move the hover point');
}

// A wheel (the trackpad's two-finger scroll) scrolls the page, and is not left to the browser.
{
  const f = fixture();
  assert.equal(f.wheel(0, 40), 1, 'the wheel is taken');
  f.frame();
  assert.deepEqual(f.moves, [[1, 0, 40, false]], 'a wheel scrolls by its deltas');
  f.moves.length = 0;
  f.wheel(-10, -25);
  f.frame();
  assert.deepEqual(f.moves, [[1, -10, -25, false]], 'both axes');
}

// Touch unchanged: a touch only moves while it is down, with the touch gain; a tap still clicks;
// two fingers still scroll.
{
  const f = fixture();
  f.pointer('pointermove', 400, 400);
  f.frame();
  assert.deepEqual(f.moves, [], 'a touch hovering (never down) moves nothing');
  f.pointer('pointerdown', 200, 200);
  f.pointer('pointermove', 230, 200);
  f.frame();
  assert.deepEqual(f.moves, [[0, 60, 0, true]], 'a touch slide keeps the touch gain (30 px -> 60)');
  f.pointer('pointerup', 230, 200);
  f.moves.length = 0;
  f.pointer('pointerdown', 300, 300);
  f.advance(100);
  f.pointer('pointerup', 300, 300);
  assert.deepEqual(f.sent, [{ t: 'remote.md', b: 0 }, { t: 'remote.mu', b: 0 }], 'a tap still clicks');
  f.pointer('pointerdown', 100, 100, { pointerId: 1 });
  f.pointer('pointerdown', 120, 100, { pointerId: 2 });
  f.pointer('pointermove', 110, 90, { pointerId: 1 });
  f.frame();
  assert.deepEqual(f.moves, [[1, -10, 10, false]], 'two fingers still scroll');
}

console.log('remote-trackpad: hover, wheel and touch passed');

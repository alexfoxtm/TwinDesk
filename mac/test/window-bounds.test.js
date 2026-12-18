// The main window remembers its size and place (#236): a saved frame comes back on the display it
// belongs to, clamped to what is visible now, and a moved or resized window is saved once the
// person stops. Also pins the wiring in both Mac variants, which is the part that fails when the
// window is destroyed after five idle minutes and the next open starts centred at 960x650.
// Run with: node --test mac/test/window-bounds.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { test } = require('node:test');
const { restore, track, overlap } = require('../window-bounds.js');

const MAIN = { x: 0, y: 25, width: 1440, height: 875 }; // a laptop, menu bar taken out
const RIGHT = { x: 1440, y: 0, width: 1920, height: 1080 }; // a display to the right
const SAVED = { x: 300, y: 200, width: 1100, height: 700 };

test('a frame that is still visible comes back as it was', () => {
  assert.deepStrictEqual(restore(SAVED, [MAIN, RIGHT]), SAVED);
});

test('nothing saved: nothing to restore', () => {
  assert.strictEqual(restore(null, [MAIN]), null);
  assert.strictEqual(restore({}, [MAIN]), null);
  assert.strictEqual(restore({ x: 10, y: 10, width: 'wide', height: 400 }, [MAIN]), null);
  assert.strictEqual(restore(SAVED, []), null);
});

test('the display it was on is gone: it comes back fully inside the one that is left', () => {
  const off = { x: 3000, y: 500, width: 900, height: 600 }; // on a display that is now unplugged
  const got = restore(off, [MAIN]);
  assert.deepStrictEqual(got, { x: 540, y: 300, width: 900, height: 600 });
  assert.strictEqual(overlap(got, MAIN), 900 * 600); // all of it visible
});

test('it stays on the display it belongs to when that one is still there', () => {
  const onRight = { x: 2000, y: 100, width: 1000, height: 700 };
  const got = restore(onRight, [MAIN, RIGHT]);
  assert.strictEqual(got.x >= RIGHT.x, true);
  assert.deepStrictEqual(got, onRight);
});

test('a frame hanging off an edge is pulled back in', () => {
  assert.deepStrictEqual(restore({ x: -500, y: 100, width: 900, height: 600 }, [MAIN]),
    { x: 0, y: 100, width: 900, height: 600 });
  assert.deepStrictEqual(restore({ x: 1200, y: 600, width: 900, height: 600 }, [MAIN]),
    { x: 540, y: 300, width: 900, height: 600 });
  assert.deepStrictEqual(restore({ x: 100, y: -200, width: 900, height: 600 }, [MAIN]),
    { x: 100, y: 25, width: 900, height: 600 }); // not under the menu bar
});

test('bigger than the display: it fits the display; smaller than the minimum: the minimum', () => {
  assert.deepStrictEqual(restore({ x: 0, y: 0, width: 3000, height: 2000 }, [MAIN]),
    { x: 0, y: 25, width: 1440, height: 875 });
  assert.deepStrictEqual(restore({ x: 200, y: 100, width: 300, height: 200 }, [MAIN]),
    { x: 200, y: 100, width: 760, height: 520 });
});

test('a partly covered frame keeps the display it shows on most', () => {
  const straddle = { x: 1200, y: 200, width: 1000, height: 700 }; // 240 on MAIN, 760 on RIGHT
  assert.deepStrictEqual(restore(straddle, [MAIN, RIGHT]), { ...straddle, x: RIGHT.x }); // fully on RIGHT
  const mostlyMain = { x: 900, y: 200, width: 1000, height: 700 }; // 540 on MAIN, 460 on RIGHT
  assert.deepStrictEqual(restore(mostlyMain, [MAIN, RIGHT]), { ...mostlyMain, x: 440 }); // pulled into MAIN
});

test('a move or resize is saved once, after it settles', () => {
  const win = new EventEmitter();
  win.bounds = { ...SAVED };
  win.isDestroyed = () => false;
  win.isMinimized = () => false;
  win.isFullScreen = () => false;
  win.getBounds = () => ({ ...win.bounds });
  const timers = [];
  const saved = [];
  track(win, (b) => saved.push(b), { timers: { setTimeout: (fn, ms) => timers.push({ fn, ms }) && timers.length, clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].gone = true; } } });
  assert.strictEqual(timers.length, 0, 'nothing is scheduled until the window moves');
  win.bounds = { ...SAVED, width: 1200 };
  win.emit('resize');
  win.bounds = { ...SAVED, width: 1300 };
  win.emit('resize');
  win.emit('move');
  assert.strictEqual(timers.length, 3);
  assert.strictEqual(timers.filter((t) => !t.gone).length, 1, 'the last one replaces the rest');
  assert.deepStrictEqual(saved, []);
  timers[2].fn();
  assert.deepStrictEqual(saved, [{ ...SAVED, width: 1300 }]);
});

test('a minimized or full-screen window is not the frame to come back to', () => {
  const win = new EventEmitter();
  win.hidden = false;
  win.isDestroyed = () => false;
  win.isMinimized = () => win.hidden === 'min';
  win.isFullScreen = () => win.hidden === 'full';
  win.getBounds = () => ({ ...SAVED });
  const saved = [];
  track(win, (b) => saved.push(b), { timers: { setTimeout: () => 1, clearTimeout() {} } });
  win.emit('hide');
  assert.strictEqual(saved.length, 1, 'hide saves the frame');
  win.hidden = 'min';
  win.emit('close');
  win.hidden = 'full';
  win.emit('close');
  assert.strictEqual(saved.length, 1, 'minimized and full screen save nothing');
});

// The wiring: both Mac variants restore the saved frame and save it. This fails on the old window,
// which always opened at 960x650 centred and never persisted anything.
for (const file of ['main.js', 'mesh/main.js']) {
  test(`${file} restores and saves the window frame`, () => {
    const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.match(src, /windowBounds\.restore\(settings\.ui\.window/, 'restores the saved frame');
    assert.match(src, /windowBounds\.track\(win,/, 'saves the frame after a move or resize');
    assert.match(src, /settings\.ui\.window = /, 'writes it to the settings file');
    assert.match(src, /trafficLightPosition/, 'the traffic lights are placed for the toolbar');
  });
}

// TwinDesk — GPL-3.0, see LICENSE.
// Run with: node --test mac/test/displays-reshape.js
// Slot 0 takes a new phone shape in place: the helper is asked to reshape the live display, the
// display id stays, and nothing is destroyed. Only a display that is not up is made from scratch.
// A size whose mode macOS did not show (the helper's modeApplied: false) is not kept as done.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const Module = require('module');

const screen = new EventEmitter();
let all = [];
screen.getAllDisplays = () => all;
screen.getPrimaryDisplay = () => all[0] || { id: -1 };
const originalLoad = Module._load;
Module._load = function (request) {
  if (request === 'electron') return { screen, desktopCapturer: { getSources: async () => [] },
    systemPreferences: { getMediaAccessStatus: () => 'granted' } };
  return originalLoad.apply(this, arguments);
};
const { Displays } = require('../displays');
Module._load = originalLoad;

const display = (id, width, height) => ({ id, label: 'Display', size: { width, height },
  bounds: { x: 0, y: 0, width, height }, scaleFactor: 2 });

function setup() {
  all = [display(1, 1512, 982)];
  const calls = [];
  let nextId = 5;
  let refuse = false;
  let applied = true; // the helper's modeApplied: macOS shows the asked mode
  const helper = new EventEmitter();
  helper.proc = {};
  helper.request = async (cmd, args = {}) => {
    calls.push({ cmd, args });
    if (cmd === 'destroyDisplay') { all = all.filter((d) => d.id < 5); return {}; }
    if (cmd !== 'createDisplay') return {};
    const live = all.find((d) => d.id >= 5);
    let id;
    // As the helper: in place only when the mode takes, else made again (refused, or not applied).
    if (args.reshape && live && !refuse && applied) {
      id = live.id; // the same display, its new mode
      live.size = { width: args.width, height: args.height };
    } else {
      all = all.filter((d) => d.id < 5);
      id = nextId++;
      all.push(display(id, args.width, args.height));
      screen.emit('display-added', {}, all.at(-1));
    }
    return { displayId: id, pixelWidth: args.width * 2, pixelHeight: args.height * 2,
      ...(args.reshape && !refuse && live && applied ? { reshaped: true } : {}), modeApplied: applied };
  };
  const settings = { sharing: { on: true, displayId: null }, virtual: { enabled: true, width: 1920, height: 1080, hiDPI: false } };
  const displays = new Displays(helper, () => settings);
  return { displays, calls, settings, refuseNext: (on) => { refuse = on; }, modeNotApplied: (on) => { applied = !on; } };
}

function cleanup(displays) {
  clearTimeout(displays.changeTimer);
  clearTimeout(displays.sourceProbeTimer);
  clearTimeout(displays.fallbackStableTimer);
  screen.removeAllListeners();
}

const creates = (calls) => calls.filter((c) => c.cmd === 'createDisplay');

test('a rotation and a fold reshape the same slot 0 in place', async () => {
  const { displays, calls } = setup();
  try {
    displays.setOverride({ width: 2752, height: 2064 }); // iPad 13" landscape
    await displays.applying;
    assert.equal(creates(calls).length, 1);
    assert.equal(creates(calls)[0].args.reshape, undefined, 'the first one is made');
    const id = displays.virtualId;
    assert.equal(id, 5);

    displays.setOverride({ width: 2064, height: 2752 }); // rotated
    await displays.applying;
    displays.setOverride({ width: 2752, height: 2064 }); // rotated back quickly
    await displays.applying;
    assert.equal(creates(calls).length, 3);
    assert.ok(creates(calls).slice(1).every((c) => c.args.reshape === true), 'later shapes ask for in place');
    assert.equal(displays.virtualId, id, 'the display id stays');
    assert.equal(calls.filter((c) => c.cmd === 'destroyDisplay').length, 0, 'nothing is destroyed');
  } finally { cleanup(displays); }
});

test('a refused in-place reshape takes the display the helper made again', async () => {
  const { displays, calls, refuseNext } = setup();
  try {
    displays.setOverride({ width: 1080, height: 2520 });
    await displays.applying;
    refuseNext(true);
    displays.setOverride({ width: 2184, height: 1968 });
    await displays.applying;
    assert.equal(creates(calls).at(-1).args.reshape, true);
    assert.equal(displays.virtualId, 6, 'the new display is the target');
    assert.ok(displays.list().some((d) => d.id === 6 && d.virtual));
  } finally { cleanup(displays); }
});

test('no live display: made, without the reshape flag', async () => {
  const { displays, calls } = setup();
  try {
    displays.setOverride({ width: 1080, height: 2400 });
    await displays.applying;
    all = all.filter((d) => d.id < 5); // macOS removed it (disconnect during a reshape)
    displays.setOverride({ width: 2400, height: 1080 });
    await displays.applying;
    assert.equal(creates(calls).at(-1).args.reshape, undefined);
  } finally { cleanup(displays); }
});

test('a narrow cover screen keeps its shape (no one-side floor)', async () => {
  const { displays, calls } = setup();
  try {
    displays.setOverride({ width: 932, height: 1356 }); // 466 x 678 pt at 2x
    await displays.applying;
    const { width, height, hiDPI } = creates(calls)[0].args;
    assert.deepEqual({ width, height, hiDPI }, { width: 550, height: 800, hiDPI: true });
  } finally { cleanup(displays); }
});

test('a size whose mode macOS did not show is asked again on the next apply', async () => {
  const { displays, calls, modeNotApplied } = setup();
  try {
    modeNotApplied(true); // the asked mode never appeared: the helper kept the default
    displays.setOverride({ width: 2752, height: 2064 });
    await displays.applying;
    assert.equal(creates(calls).length, 1);
    assert.equal(displays.virtualId, 5, 'the display is still the target');
    modeNotApplied(false);
    displays.applyVirtual(); // sharing restarts with the same shape
    await displays.applying;
    assert.equal(creates(calls).length, 2, 'asked again: the display is not at the asked mode');
    assert.equal(creates(calls)[1].args.reshape, true, 'in place, on the same display');
    assert.deepEqual([creates(calls)[1].args.width, creates(calls)[1].args.height], [1376, 1032]);
    assert.equal(displays.virtualId, 5, 'the display id stays');
    displays.applyVirtual();
    await displays.applying;
    assert.equal(creates(calls).length, 2, 'once the mode is applied, the same size is kept as before');
  } finally { cleanup(displays); }
});

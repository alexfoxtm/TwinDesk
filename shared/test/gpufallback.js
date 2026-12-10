// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/gpufallback.js: a Wayland GPU crash loop starts again through XWayland once, then stops;
// an explicit X11 choice, --disable-gpu, an earlier fallback, a machine without DISPLAY, a crash
// that is not a bad GPU one, and a quit in progress are all left alone.
// Run: node shared/test/gpufallback.js
'use strict';

const assert = require('assert');
const { start } = require('../gpufallback.js');

const saved = { DISPLAY: process.env.DISPLAY, APPIMAGE: process.env.APPIMAGE };
function restoreEnv() {
  for (const key of ['DISPLAY', 'APPIMAGE']) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
}

// The smallest app start() reads: switches, listeners, and the two calls it may make.
function fakeApp({ switches = {}, flags = [] } = {}) {
  const listeners = {};
  const relaunched = [];
  const exited = [];
  return {
    app: {
      commandLine: {
        getSwitchValue: (name) => switches[name] || '',
        hasSwitch: (name) => flags.includes(name),
      },
      on(event, fn) { (listeners[event] = listeners[event] || []).push(fn); },
      relaunch: (options) => relaunched.push(options),
      exit: (code) => exited.push(code),
    },
    listeners,
    relaunched,
    exited,
  };
}

function emit(listeners, event, ...args) {
  for (const fn of listeners[event] || []) fn(...args);
}

// A GPU process dying: the shape Electron passes to the child-process-gone listener.
function crash(listeners, details) {
  emit(listeners, 'child-process-gone', {}, details);
}

try {
  // An X11 choice, --disable-gpu, or an earlier fallback: no listener at all, so a crash does nothing.
  for (const [label, options] of [
    ['ozone-platform=x11', { switches: { 'ozone-platform': 'x11' } }],
    ['--disable-gpu', { flags: ['disable-gpu'] }],
    ['--twindesk-gpu-fallback', { flags: ['twindesk-gpu-fallback'] }],
  ]) {
    process.env.DISPLAY = 'wayland-0';
    const h = fakeApp(options);
    start(h.app);
    assert.strictEqual((h.listeners['child-process-gone'] || []).length, 0, `${label}: no crash listener`);
    crash(h.listeners, { type: 'GPU', reason: 'crashed' });
    crash(h.listeners, { type: 'GPU', reason: 'abnormal-exit' });
    assert.deepStrictEqual(h.relaunched, [], `${label}: a later crash does not relaunch`);
    assert.deepStrictEqual(h.exited, [], `${label}: nothing exits`);
  }

  // Wayland only (no DISPLAY): there is no XWayland to fall back to.
  delete process.env.DISPLAY;
  {
    const h = fakeApp();
    start(h.app);
    crash(h.listeners, { type: 'GPU', reason: 'crashed' });
    crash(h.listeners, { type: 'GPU', reason: 'abnormal-exit' });
    assert.deepStrictEqual(h.relaunched, [], 'DISPLAY unset: no relaunch');
  }

  // One bad GPU crash is not a loop. The second one relaunches through X11 and exits 0,
  // with APPIMAGE when an AppImage is running, else the Electron binary.
  for (const appimage of ['/opt/TwinDesk.AppImage', undefined]) {
    process.env.DISPLAY = 'wayland-0';
    if (appimage) process.env.APPIMAGE = appimage;
    else delete process.env.APPIMAGE;
    const h = fakeApp();
    start(h.app);
    crash(h.listeners, { type: 'GPU', reason: 'crashed' });
    assert.deepStrictEqual(h.relaunched, [], 'one GPU crash: no relaunch');
    crash(h.listeners, { type: 'GPU', reason: 'abnormal-exit' });
    assert.deepStrictEqual(h.relaunched, [{
      execPath: appimage || process.execPath,
      args: process.argv.slice(1).concat(['--ozone-platform=x11', '--twindesk-gpu-fallback']),
    }], `${appimage ? 'APPIMAGE' : 'process.execPath'}: the second crash relaunches through X11`);
    assert.deepStrictEqual(h.exited, [0], `${appimage ? 'APPIMAGE' : 'process.execPath'}: then exit(0)`);
  }

  // Two bad crashes more than 15s apart are not one loop.
  {
    const realNow = Date.now;
    let now = 1_000_000;
    Date.now = () => now;
    try {
      process.env.DISPLAY = 'wayland-0';
      const h = fakeApp();
      start(h.app);
      crash(h.listeners, { type: 'GPU', reason: 'crashed' });
      now += 15001;
      crash(h.listeners, { type: 'GPU', reason: 'abnormal-exit' });
      assert.deepStrictEqual(h.relaunched, [], 'crashes more than 15s apart do not relaunch');
    } finally {
      Date.now = realNow;
    }
  }

  // Not a GPU crash, or a reason outside abnormal-exit/crashed/oom/launch-failed/integrity-failure:
  // never a relaunch, however many arrive.
  for (const details of [
    { type: 'Utility', reason: 'crashed' },
    { type: 'GPU', reason: 'killed' },
    { type: 'GPU', reason: 'clean-exit' },
  ]) {
    process.env.DISPLAY = 'wayland-0';
    const h = fakeApp();
    start(h.app);
    crash(h.listeners, details);
    crash(h.listeners, details);
    assert.deepStrictEqual(h.relaunched, [], `${details.type}/${details.reason}: no relaunch`);
  }

  // Quitting: a GPU crash on the way out is not a loop to restart.
  process.env.DISPLAY = 'wayland-0';
  {
    const h = fakeApp();
    start(h.app);
    emit(h.listeners, 'before-quit');
    crash(h.listeners, { type: 'GPU', reason: 'crashed' });
    crash(h.listeners, { type: 'GPU', reason: 'abnormal-exit' });
    assert.deepStrictEqual(h.relaunched, [], 'after before-quit: no relaunch');
  }
} finally {
  restoreEnv();
}

console.log('gpufallback: ok');

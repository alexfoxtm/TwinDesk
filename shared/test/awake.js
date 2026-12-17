// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/awake.js: outside Electron (or in a process without powerSaveBlocker) touch() and release()
// do nothing to sleep and never throw; in the main process a moving file transfer holds
// 'prevent-app-suspension' and lets it go HOLD_MS after the last byte. HOLD_MS is 60000.
// Run: node shared/test/awake.js
'use strict';

const assert = require('assert');
const Module = require('module');

const realNow = Date.now;
const realSetTimeout = global.setTimeout;
const realClearTimeout = global.clearTimeout;

const AWAKE = require.resolve('../awake.js');
const QUIET = require.resolve('../quiet.js');

let clock = 1_000_000_000_000;
let timers; // Set of fake Timeout handles, in the order setTimeout made them
let nextId;

function fakeTimers() {
  clock = 1_000_000_000_000;
  timers = new Set();
  nextId = 1;
  Date.now = () => clock;
  global.setTimeout = (fn, ms) => {
    const t = { id: nextId++, fn, ms, unrefed: false, unref() { this.unrefed = true; } };
    timers.add(t);
    return t;
  };
  global.clearTimeout = (t) => { if (t) timers.delete(t); };
}

function restoreTimers() {
  Date.now = realNow;
  global.setTimeout = realSetTimeout;
  global.clearTimeout = realClearTimeout;
}

// Load awake.js (and a fresh quiet.js) with `electron` resolving to `electron`:
// null means it is not installed, as outside Electron.
function scenario(electron, fn) {
  delete require.cache[AWAKE];
  delete require.cache[QUIET];
  const load = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
      if (electron === null) {
        const e = new Error("Cannot find module 'electron'");
        e.code = 'MODULE_NOT_FOUND';
        throw e;
      }
      return electron;
    }
    return load.call(this, request, parent, isMain);
  };
  try {
    const awake = require('../awake.js');
    const quiet = require('../quiet.js');
    return fn(awake, quiet);
  } finally {
    Module._load = load;
  }
}

fakeTimers();
try {
  // Outside Electron: touch() and release() do nothing, and neither throws, however often it is called.
  scenario(null, (awake, quiet) => {
    assert.strictEqual(awake.HOLD_MS, 60000, 'HOLD_MS stays 60000');
    assert.strictEqual(typeof awake.touch, 'function');
    assert.strictEqual(typeof awake.release, 'function');
    assert.doesNotThrow(() => awake.touch());
    assert.doesNotThrow(() => awake.touch());
    assert.strictEqual(timers.size, 0, 'no hold timer outside Electron');
    assert.deepStrictEqual(quiet.state().holds, [], 'no quiet hold outside Electron');
    assert.doesNotThrow(() => awake.release());
    assert.strictEqual(timers.size, 0);
    assert.deepStrictEqual(quiet.state().holds, []);
    assert.doesNotThrow(() => awake.release()); // already released
    assert.doesNotThrow(() => awake.touch());
    assert.doesNotThrow(() => awake.release());
    assert.strictEqual(timers.size, 0);
    assert.deepStrictEqual(quiet.state().holds, []);
  });

  // Electron without powerSaveBlocker (a renderer or utility process): the same no-op.
  scenario({}, (awake, quiet) => {
    assert.doesNotThrow(() => awake.touch());
    assert.strictEqual(timers.size, 0, 'no hold timer without a blocker');
    assert.deepStrictEqual(quiet.state().holds, []);
    assert.doesNotThrow(() => awake.release());
    assert.strictEqual(timers.size, 0);
    assert.deepStrictEqual(quiet.state().holds, []);
  });

  // The main process: one 'prevent-app-suspension' while bytes move, re-armed by a later touch,
  // stopped by release, and started again by the next transfer.
  {
    const started = [];
    const stopped = [];
    const psb = {
      start(reason) { started.push(reason); return 7; },
      stop(id) { stopped.push(id); },
    };
    scenario({ powerSaveBlocker: psb }, (awake, quiet) => {
      awake.touch();
      assert.deepStrictEqual(started, ['prevent-app-suspension']);
      assert.deepStrictEqual(quiet.state().holds, ['files']);
      assert.strictEqual(timers.size, 1);
      assert.strictEqual([...timers][0].ms, 60000, 'let go HOLD_MS after the last byte');
      assert.strictEqual([...timers][0].unrefed, true, 'the hold timer never keeps the process alive');

      clock += 500;
      awake.touch(); // within the same second: held already, no second blocker
      assert.deepStrictEqual(started, ['prevent-app-suspension']);
      assert.strictEqual(timers.size, 1);

      clock += 600; // over a second since the last one: the hold counts from this byte
      awake.touch();
      assert.deepStrictEqual(started, ['prevent-app-suspension']);
      assert.strictEqual(timers.size, 1, 'the hold timer is re-armed, not duplicated');

      awake.release();
      assert.deepStrictEqual(stopped, [7]);
      assert.deepStrictEqual(quiet.state().holds, []);
      assert.strictEqual(timers.size, 0);

      awake.touch();
      assert.deepStrictEqual(started, ['prevent-app-suspension', 'prevent-app-suspension']);
      awake.release();
      assert.deepStrictEqual(stopped, [7, 7]);
    });
  }

  // The hold timer itself lets go: HOLD_MS after the last byte, the blocker stops and the quiet
  // hold drops, even when nothing calls release().
  {
    const stopped = [];
    const psb = { start: () => 9, stop: (id) => stopped.push(id) };
    scenario({ powerSaveBlocker: psb }, (awake, quiet) => {
      awake.touch();
      const hold = [...timers][0];
      assert.strictEqual(hold.ms, 60000);
      timers.delete(hold);
      hold.fn();
      assert.deepStrictEqual(stopped, [9]);
      assert.deepStrictEqual(quiet.state().holds, []);
    });
  }

  // powerSaveBlocker that fails: touch() still does not throw, and the quiet hold still goes.
  {
    const psb = {
      start() { throw new Error('no blocker'); },
      stop() {},
    };
    scenario({ powerSaveBlocker: psb }, (awake, quiet) => {
      assert.doesNotThrow(() => awake.touch());
      assert.deepStrictEqual(quiet.state().holds, ['files']);
      assert.strictEqual(timers.size, 1);
      assert.doesNotThrow(() => awake.release());
      assert.deepStrictEqual(quiet.state().holds, []);
    });
  }
} finally {
  restoreTimers();
}

console.log('awake: ok');

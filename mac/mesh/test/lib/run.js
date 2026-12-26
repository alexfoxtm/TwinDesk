// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Runs the tests of one file in order; prints "passed: <name>" per test, exits 1 on any failure.
'use strict';

// Advance the fixture and application clocks together. A bounded advance per real timer
// turn leaves the event loop free for TLS, WebSocket, UDP and filesystem callbacks.
// Never catch up after a busy turn: slow I/O must still get its chance to run.
function startClock() {
  const { mock } = require('node:test');
  const { setInterval, clearInterval } = global;
  mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: Date.now() });
  const driver = setInterval(() => {
    // Keep millisecond deadlines distinct (including 0, 3 and 40 ms invites).
    for (let i = 0; i < 10; i++) mock.timers.tick(1);
  }, 1);
  return () => {
    clearInterval(driver);
    mock.timers.reset();
  };
}

async function runTests(tests, { virtualTime = false } = {}) {
  const stop = virtualTime && startClock();
  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`passed: ${name}`);
    } catch (e) {
      failed++;
      console.log(`FAILED: ${name}\n${e.stack || e}`);
    }
  }
  if (stop) stop();
  process.exit(failed ? 1 : 0);
}

module.exports = { runTests, startClock };

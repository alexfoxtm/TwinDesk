// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tests for shared/applog.js: console into the log file, kept to three files, crashes, the link line.
// Run with: node shared/test/applog.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-log-'));
const app = Object.assign(new EventEmitter(), { getPath: () => dir, getVersion: () => '9.9.9' });
const applog = require('../applog.js');
const { KvmMoves } = require('../kvm-moves.js');
// Log writes are synchronous. Drain the simulated pipe errors queued with nextTick.
const drain = () => new Promise((resolve) => setImmediate(resolve));
const read = (f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch (_) { return ''; } };

(async () => {
  const realOut = process.stdout.write.bind(process.stdout);
  const realErr = process.stderr.write.bind(process.stderr);
  process.stdout.write = () => true; // the test's own console stays quiet
  process.stderr.write = () => true;
  try {
    applog.start(app, { maxBytes: 4000, crashBytes: 3000 });
    assert.strictEqual(applog.dir(), dir);
    console.log('hello %s', 'world');
    console.warn('[helper] something');
    let log = read('TwinDesk.log');
    assert.ok(/TwinDesk 9\.9\.9 started/.test(log), 'the start line');
    assert.ok(/Z hello world\n/.test(log), 'console.log, formatted');
    assert.ok(/WARN \[helper\] something/.test(log), 'warn says so');

    // The same line in a loop (#239: 52 GB): once, then counted at 10, 100, and when another line comes.
    for (let i = 0; i < 150; i++) console.log('[phone] connecting: again');
    console.log('[phone] ready');
    log = read('TwinDesk.log');
    assert.strictEqual((log.match(/\[phone\] connecting: again/g) || []).length, 1, 'written once');
    assert.ok(/the line above 10 more times so far/.test(log) && /the line above 100 more times so far/.test(log), 'counted');
    assert.ok(/the line above 149 more times since/.test(log), 'the total when another line comes');
    assert.ok(/\[phone\] ready/.test(log));

    // Past the size: TwinDesk.log -> .1 -> .2, never a fourth.
    for (let i = 0; i < 400; i++) console.log('line %d %s', i, 'x'.repeat(40));
    const files = fs.readdirSync(dir).filter((f) => /^TwinDesk/.test(f)).sort();
    assert.deepStrictEqual(files, ['TwinDesk.1.log', 'TwinDesk.2.log', 'TwinDesk.log'], files.join());
    for (const f of files) assert.ok(fs.statSync(path.join(dir, f)).size <= 4200, `${f} kept small`);
    assert.ok(/line 399 /.test(read('TwinDesk.log')), 'the newest in TwinDesk.log');

    // Crashes: in crash.log at once, and the process goes on.
    process.emit('uncaughtException', new Error('boom'));
    process.emit('unhandledRejection', new Error('nobody caught me'));
    app.emit('render-process-gone', {}, { getURL: () => 'file:///app.html' }, { reason: 'crashed', exitCode: 11 });
    app.emit('child-process-gone', {}, { type: 'GPU', reason: 'clean-exit', exitCode: 0 });
    app.emit('child-process-gone', {}, { type: 'Utility', name: 'Network Service', reason: 'crashed', exitCode: 9 });
    const crash = read('crash.log');
    assert.ok(fs.existsSync(path.join(dir, 'crash.log')), 'crash.log exists');
    assert.ok(/\[crash\] uncaughtException: Error: boom\n\s+at /.test(crash), 'the stack');
    assert.ok(/unhandledRejection: Error: nobody caught me/.test(crash));
    assert.ok(/\[crash\] render-process-gone: crashed \(exit 11\) file:\/\/\/app\.html/.test(crash), 'a renderer crash: ' + crash);
    assert.ok(/\[crash\] child-process-gone: Utility Network Service: crashed \(exit 9\)/.test(crash), 'a helper crash: ' + crash);
    assert.ok(!/GPU/.test(crash), 'a clean exit is no crash');

    // The link line: only while connected, rtt p50/p95/p99/max, moves a second, the most queued.
    // Samples and time are driven by hand: a fixed list of round trips and a clock moved one tick at
    // a time, so every percentile, the rate and the whole line are exact instead of whatever landed
    // in a real 200 ms window. The varied samples matter: with 1..10 twice, p95 and p99 are 10, not
    // the smallest sample, so a percentile that reads sorted[0] fails the exact line below.
    const linkLines = () => read('link-stats.log').split('\n').filter((l) => l.includes('[link]')); // its own file (#143)
    const savedStats = process.env.TWINDESK_LINK_STATS;
    const realNow = Date.now;
    const realSetInterval = global.setInterval;
    const realClearInterval = global.clearInterval;
    const perfHooks = require('perf_hooks');
    const realMonitor = perfHooks.monitorEventLoopDelay;
    const rtts = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    let connected = true;
    let at = 0;
    let clock = realNow();
    let tick = null;
    const handle = { unref() {} };
    let stop = null;
    process.env.TWINDESK_LINK_STATS = '1'; // off by default (no wakeups, no disk)
    const moves = new KvmMoves({ send: () => {} });
    Date.now = () => clock;
    global.setInterval = (fn) => { tick = fn; return handle; };
    global.clearInterval = (h) => { if (h === handle) tick = null; };
    perfHooks.monitorEventLoopDelay = () => ({ enable() {}, disable() {}, reset() {}, count: 1, percentile: () => 12e6, max: 20e6 });
    try {
      stop = applog.linkStats(() => {
        if (!connected) return null;
        const rtt = rtts[at++ % rtts.length];
        return { rtt, lane: 1.5, queued: rtt * 100 };
      }, 200, 10);
      for (let i = 0; i < 100; i++) moves.add(1, 0);
      for (let i = 0; i < 20; i++) { clock += 10; tick(); } // one 200 ms window: 20 samples, 100 moves
      assert.strictEqual(linkLines().length, 1, 'a line after the first window');
      connected = false;
      const after = linkLines().length;
      for (let i = 0; i < 40; i++) { clock += 10; tick(); } // two more windows, not connected
      assert.strictEqual(linkLines().length, after, 'none once not connected');
    } finally {
      if (stop) stop();
      moves.drop();
      Date.now = realNow;
      global.setInterval = realSetInterval;
      global.clearInterval = realClearInterval;
      perfHooks.monitorEventLoopDelay = realMonitor;
      if (savedStats === undefined) delete process.env.TWINDESK_LINK_STATS;
      else process.env.TWINDESK_LINK_STATS = savedStats;
    }
    assert.ok(!read('TwinDesk.log').includes('[link] rtt'), 'TwinDesk.log keeps to events');
    const line = linkLines()[0].slice(linkLines()[0].indexOf('[link]'));
    assert.ok(/^\[link\] rtt p50 6 ms \/ p95 10 ms \/ p99 10 ms \/ max 10 ms, lane p50 1\.5 ms \/ max 1\.5 ms, kvm moves 500\/s, queued max 1000 bytes, loop p99 12\.0 ms \/ max 20\.0 ms$/.test(line), line);

    // Launched from the desktop menu on Linux there is no terminal: the pipe behind stdout is gone.
    // Node reports that EPIPE as an 'error' event on the stream, later, not as a throw — and every
    // console line used to come back through crash(), which wrote to the same dead pipe again.
    let piped = 0;
    process.stdout.write = () => {
      piped++;
      process.nextTick(() => process.stdout.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })));
      return false;
    };
    const crashBefore = read('crash.log');
    console.log('the pipe is dead');
    await drain(); // the EPIPE lands here, after the write returned
    assert.ok(/the pipe is dead/.test(read('TwinDesk.log')), 'the line still reaches the file');
    const pipedOnce = piped;
    for (let i = 0; i < 200; i++) console.log('and %d more', i);
    await drain();
    assert.strictEqual(piped, pipedOnce, 'the dead terminal is written to once, then never again');
    assert.strictEqual(read('crash.log'), crashBefore, 'and none of it crashes anything');

    // The same crash, again and again: one line, then how many times it came back.
    for (let i = 0; i < 12; i++) process.emit('uncaughtException', new Error('same thing again'));
    const dedup = read('crash.log');
    assert.strictEqual((dedup.match(/\[crash\] uncaughtException: Error: same thing again\n/g) || []).length, 1, 'written once');
    assert.ok(/uncaughtException: Error: same thing again \(repeated 10 times since /.test(dedup), dedup.slice(-500));
    process.emit('uncaughtException', new Error('something else'));
    assert.ok(/\[crash\] uncaughtException: Error: something else\n\s+at /.test(read('crash.log')), 'a new one keeps its stack');

    // Different crashes, many of them: crash.log stays capped, one older file kept.
    for (let i = 0; i < 60; i++) process.emit('uncaughtException', new Error(`crash number ${i}`));
    assert.ok(fs.statSync(path.join(dir, 'crash.log')).size <= 3000, 'crash.log capped');
    assert.ok(fs.statSync(path.join(dir, 'crash.1.log')).size <= 3000, 'crash.1.log capped');
    assert.ok(/crash number 59/.test(read('crash.log')), 'the newest is kept');
    assert.ok(!fs.existsSync(path.join(dir, 'crash.2.log')), 'two files at most');

    // Quitting is not a crash: clean-exit and killed during shutdown stay quiet, real crashes still log.
    const beforeQuit = read('crash.log');
    app.emit('before-quit');
    app.emit('render-process-gone', {}, { getURL: () => 'file:///app.html' }, { reason: 'clean-exit', exitCode: 0 });
    app.emit('child-process-gone', {}, { type: 'Utility', name: 'Audio Service', reason: 'killed', exitCode: 15 });
    assert.strictEqual(read('crash.log'), beforeQuit, 'expected quit exits add no crash lines');
    app.emit('render-process-gone', {}, { getURL: () => 'file:///app.html' }, { reason: 'oom', exitCode: 137 });
    assert.ok(/render-process-gone: oom \(exit 137\)/.test(read('crash.log')), 'real crash during shutdown is still logged');
  } finally {
    process.stdout.write = realOut;
    process.stderr.write = realErr;
  }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* Windows: TwinDesk.log is still open */ }
  realOut('applog: ok\n'); // not console.log: its terminal was killed above, on purpose
  process.exit(0);
})().catch((e) => {
  process.stderr.write(`${e && e.stack ? e.stack : e}\n`); // the console may be the dead one above
  process.exit(1);
});

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A laptop's battery in dev.state (shared/devlocal.js, shared/devctl.js): Linux's power_supply files
// (a mouse's battery isn't the computer's), Mac read failures, the range, and what dev.state keeps of it.
// Run with: node shared/test/devlocal-battery.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { battery, linuxBattery } = require('../devlocal.js');

assert.deepStrictEqual(battery(85, true), { battery: 85, charging: true });
assert.deepStrictEqual(battery('100', false), { battery: 100, charging: false });
assert.deepStrictEqual(battery(255, false), {}); // Win32_Battery's "unknown"
assert.deepStrictEqual(battery(NaN, false), {});

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-ps-'));
const dev = (name, files) => { fs.mkdirSync(path.join(root, name)); for (const [k, v] of Object.entries(files)) fs.writeFileSync(path.join(root, name, k), v + '\n'); };
assert.deepStrictEqual(linuxBattery(root), {}, 'a desktop: no battery');
dev('AC', { type: 'Mains', online: '1' });
dev('hidpp_battery_0', { type: 'Battery', scope: 'Device', capacity: '40', status: 'Discharging' }); // a wireless mouse
assert.deepStrictEqual(linuxBattery(root), {});
dev('BAT0', { type: 'Battery', capacity: '57', status: 'Charging' });
assert.deepStrictEqual(linuxBattery(root), { battery: 57, charging: true });
fs.writeFileSync(path.join(root, 'BAT0', 'status'), 'Not charging\n'); // plugged in, held at a limit
assert.deepStrictEqual(linuxBattery(root), { battery: 57, charging: false });
assert.deepStrictEqual(linuxBattery(path.join(root, 'missing')), {});
fs.rmSync(root, { recursive: true, force: true });

// dev.state keeps a battery in range only.
const { EventEmitter } = require('events');
const { DevCtl } = require('../devctl.js');
const ev = new EventEmitter();
const d = new DevCtl({ link: { on: (e, fn) => ev.on(e, fn), send() {}, current: { os: 'win' } }, local: { can: () => ({}), state: async () => ({}), stop() {} } });
ev.emit('welcome');
ev.emit('dev.state', { can: {}, battery: 42, charging: true });
assert.strictEqual(d.view.battery, 42);
assert.strictEqual(d.view.charging, true);
ev.emit('dev.state', { can: {}, battery: 400 });
assert.strictEqual(d.view.battery, undefined);
d.stop();

// Run Darwin state() and batteryNow() with a controlled clock and no host processes.
function mac(readings) {
  const mod = {};
  let reads = 0;
  let now = 1_000_000;
  function execFile(cmd, args, opts, done) {
    if (cmd === 'osascript') return done(null, '30');
    if (cmd === 'pmset' && args.join(' ') === '-g batt') {
      const reading = readings[reads++];
      return typeof reading === 'function' ? reading(done) : done(...reading);
    }
    throw new Error('Unexpected command: ' + cmd);
  }
  const imports = { child_process: { execFile }, fs: { existsSync: () => false, statSync: () => ({ isFile: () => false }) }, path };
  require('vm').runInNewContext(fs.readFileSync(require.resolve('../devlocal.js'), 'utf8'), {
    module: mod, process: { platform: 'darwin', env: {} }, require: (name) => imports[name], Date: { now: () => now },
  });
  return { local: new mod.exports.DevLocal(), reads: () => reads, advance: (ms) => { now += ms; } };
}

(async () => {
  const sample = (n) => `Now drawing from 'Battery Power'\n -InternalBattery-0\t${n}%; discharging;`;
  for (const partial of ['', sample(19)]) {
    const { local, reads } = mac([[null, sample(21)], [new Error('timeout'), partial], [null, sample(14)]]);
    const first = await local.state();
    assert.deepStrictEqual([first.battery, first.charging], [21, false]);
    const failed = await local.state();
    assert.ok(!('battery' in failed) && !('charging' in failed), 'ignore even parseable output on failure');
    assert.strictEqual(reads(), 2, 'no immediate retry');
    const next = await local.state();
    assert.deepStrictEqual([next.battery, next.charging], [14, false], 'the next read recovers');
    assert.strictEqual(reads(), 3);
  }

  const desktop = mac([[null, "Now drawing from 'AC Power'"]]);
  for (let i = 0; i < 2; i++) {
    const state = await desktop.local.state();
    assert.ok(!('battery' in state) && !('charging' in state));
  }
  assert.strictEqual(desktop.reads(), 1, 'a successful desktop read is cached');

  const refresh = 120_000;
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  for (const partial of ['', sample(19)]) {
    const { local, reads, advance } = mac([
      [new Error('timeout'), partial], [null, "Now drawing from 'AC Power'\n -InternalBattery-0\t50%; charging;"],
      [new Error('timeout'), sample(19)], [null, sample(14)],
    ]);
    const roster = () => ({ ...local.batteryNow() });
    assert.deepStrictEqual(roster(), {});
    await flush();
    advance(refresh - 1);
    assert.deepStrictEqual(roster(), {}, 'no partial reading on first failure');
    assert.strictEqual(reads(), 1, 'wait for the refresh interval');
    advance(1);
    roster();
    assert.strictEqual(reads(), 2, 'retry after a failed first read');
    await flush();
    const charging = { battery: 50, charging: true };
    assert.deepStrictEqual(roster(), charging);
    advance(refresh);
    assert.deepStrictEqual(roster(), charging);
    advance(refresh);
    roster();
    assert.strictEqual(reads(), 3, 'no overlapping refresh while busy');
    await flush();
    assert.deepStrictEqual(roster(), charging, 'a failed refresh keeps the last confirmed reading');
    await flush();
    assert.deepStrictEqual(roster(), { battery: 14, charging: false });
  }

  const tower = mac([[null, "Now drawing from 'AC Power'"]]);
  tower.local.batteryNow();
  await flush();
  tower.advance(refresh);
  assert.deepStrictEqual({ ...tower.local.batteryNow() }, {});
  assert.strictEqual(tower.reads(), 1, 'the roster skips a confirmed desktop');

  // Start both pmset reads on the same tick. Finish the older one last.
  for (const rosterFirst of [true, false]) {
    for (const failed of [false, true]) {
      let finishOlder;
      const { local, reads, advance } = mac([
        (done) => { finishOlder = done; },
        failed ? [new Error('timeout'), sample(19)] : [null, "Now drawing from 'AC Power'\n -InternalBattery-0\t51%; charging;"],
        [null, sample(52)],
      ]);
      if (rosterFirst) local.batteryNow();
      const overview = local.state();
      await flush();
      if (!rosterFirst) local.batteryNow();
      await flush();
      assert.strictEqual(reads(), 2);
      advance(1);
      finishOlder(null, sample(50));
      await flush();
      const state = await overview;
      if (rosterFirst && failed) assert.ok(!('battery' in state) && !('charging' in state));
      const expected = failed ? { battery: 50, charging: false } : { battery: 51, charging: true };
      assert.deepStrictEqual({ ...local.batteryNow() }, expected, 'keep the newest successful read by start order');
      if (!failed) {
        advance(refresh - 1);
        local.batteryNow();
        assert.strictEqual(reads(), 3, 'the stale result must not delay the next refresh');
        await flush();
      }
    }
  }
  console.log('devlocal-battery: ok');
})().catch((e) => { console.error(e); process.exitCode = 1; });

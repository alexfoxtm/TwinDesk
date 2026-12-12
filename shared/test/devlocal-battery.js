// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A laptop's battery in dev.state (shared/devlocal.js, shared/devctl.js): Linux's power_supply files
// (a mouse's battery isn't the computer's), Mac read failures, the range, and what dev.state keeps of it.
// Run with: node shared/test/devlocal-battery.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { battery, linuxBattery, macPowerSample, macNoBattery } = require('../devlocal.js');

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

// Run Darwin state() and batteryNow() with a controlled clock and no host processes. onCommand may
// answer a command itself (return true) instead of the defaults.
function mac(readings, onCommand) {
  const mod = {};
  let reads = 0;
  let now = 1_000_000;
  const cmds = [];
  function execFile(cmd, args, opts, done) {
    cmds.push([cmd, ...args]);
    if (onCommand && onCommand(cmd, args, done)) return;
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
  return { local: new mod.exports.DevLocal(), reads: () => reads, advance: (ms) => { now += ms; }, commands: () => cmds };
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
  // The strict low-battery sample: one internal battery, a known source, a consistent state.
  const bat = (n, s = 'discharging') => `Now drawing from 'Battery Power'\n -InternalBattery-0\t${n}%; ${s};`;
  const ac = (n, s = 'charging') => `Now drawing from 'AC Power'\n -InternalBattery-0\t${n}%; ${s};`;
  assert.deepStrictEqual(macPowerSample(bat(20), 1, 2), { level: 20, source: 'battery', charging: false, discharging: true, startedAt: 1, atMs: 2 });
  assert.deepStrictEqual(macPowerSample(ac(50, 'charged'), 1, 2), { level: 50, source: 'ac', charging: false, discharging: false, startedAt: 1, atMs: 2 });
  assert.deepStrictEqual(macPowerSample(ac(50, 'AC attached; not charging'), 1, 2), { level: 50, source: 'ac', charging: false, discharging: false, startedAt: 1, atMs: 2 });
  assert.strictEqual(macPowerSample(bat(20, 'charging'), 1, 2), null, 'battery power but charging');
  assert.strictEqual(macPowerSample(ac(50, 'discharging'), 1, 2), null, 'AC power but discharging');
  assert.strictEqual(macPowerSample("Now drawing from 'AC Power'", 1, 2), null, 'a desktop: no battery');
  assert.strictEqual(macNoBattery("Now drawing from 'AC Power'"), true);
  assert.strictEqual(macNoBattery(bat(20)), false);
  assert.strictEqual(macPowerSample("Now drawing from 'UPS Power'\n -InternalBattery-0\t50%; discharging;", 1, 2), null, 'not a known source');
  assert.strictEqual(macPowerSample(" -InternalBattery-0\t50%; discharging;", 1, 2), null, 'partial: no source');
  assert.strictEqual(macPowerSample(bat(101), 1, 2), null, 'out of range');
  assert.strictEqual(macPowerSample(bat(20) + "\n -InternalBattery-1\t30%; discharging;", 1, 2), null, 'ambiguous: two batteries');
  // Uncertain input is refused, not turned into credible telemetry.
  assert.strictEqual(macPowerSample(bat(20).replace('20%', '95.2%'), 1, 2), null, 'a fraction is not a level');
  assert.strictEqual(macPowerSample(bat(20).replace('20%', '-12%'), 1, 2), null, 'a sign is not a level');
  assert.strictEqual(macPowerSample(bat(20) + ' present: false', 1, 2), null, 'explicitly absent');
  assert.strictEqual(macPowerSample(bat(20).replace('-InternalBattery-0', '-PeripheralInternalBattery-0'), 1, 2), null, 'a peripheral is not the computer');
  assert.strictEqual(macPowerSample(bat(20) + "\nNow drawing from 'AC Power'", 1, 2), null, 'conflicting headers');
  assert.strictEqual(macPowerSample(ac(30, 'unknown'), 1, 2), null, 'an unknown state is not guessed');
  // A Battery Power header alone is not a desktop: a laptop's battery line may be unreadable.
  assert.strictEqual(macNoBattery("Now drawing from 'Battery Power'"), false);
  assert.strictEqual(macNoBattery("Now drawing from 'AC Power'"), true);

  // One start generation across every read, independent of wall time and completion order: a
  // same-millisecond read that started earlier can never win, and a late callback keeps the start.
  {
    let finishRoster, finishOverview;
    const { local } = mac([(done) => { finishRoster = done; }, (done) => { finishOverview = done; }]);
    local.batteryNow(); // roster first
    const overview = local.state(); // Overview second, in the same millisecond
    await flush();
    finishOverview(null, "Now drawing from 'AC Power'\n -InternalBattery-0\t51%; charging;");
    await flush();
    finishRoster(null, sample(19));
    await flush();
    await overview;
    assert.strictEqual(local.batterySnapshot().level, 51, 'the older roster read cannot replace the newer Overview read');
  }
  {
    let finish;
    const { local, advance } = mac([(done) => { finish = done; }]);
    const p = local.state();
    await flush();
    advance(6000);
    finish(null, bat(20));
    await p;
    const snap = local.batterySnapshot();
    assert.strictEqual(snap.atMs, snap.startedAt, 'the read start, not the late callback, is the sample time');
  }
  {
    let finish;
    const { local, advance } = mac([(done) => { finish = done; }]);
    const p = local.state();
    await flush();
    local.powerChanged(); // AC plugged or unplugged
    advance(1);
    finish(null, bat(20));
    await p;
    assert.strictEqual(local.batterySnapshot(), null, 'a source change retires the in-flight read');
  }

  // The watch lease and the minute tick: a gap read only while watched, never on a desktop.
  {
    const { local, reads, advance } = mac([[null, bat(30)], [null, bat(29)], [null, bat(28)]]);
    const state = await local.state(); // read 1: hasBattery, sample at now
    assert.strictEqual(state.battery, 30);
    assert.strictEqual(local.powerSupported(), true);
    const at = local.batterySnapshot().atMs;
    local.batterySnapshot().atMs = -1; // a copy: editing it changes nothing
    assert.strictEqual(local.batterySnapshot().atMs, at);
    advance(60_000);
    local.powerTick(true); await flush();
    assert.strictEqual(reads(), 1, 'unwatched: no battery-only read');
    local.watchPower('route', true, Date.now());
    advance(60_000);
    local.powerTick(true); await flush();
    assert.strictEqual(reads(), 2, 'watched: one gap read');
    assert.strictEqual(local.batterySnapshot().level, 29);
    local.powerTick(true); await flush();
    assert.strictEqual(reads(), 2, 'at most one a minute');
    local.watchPower('route', false);
    advance(60_000);
    local.powerTick(true); await flush();
    assert.strictEqual(reads(), 2, 'the last watch going stops gap reads');
    local.stop();
  }
  {
    const { local, reads, advance } = mac([[null, "Now drawing from 'AC Power'"]]);
    await local.state();
    assert.strictEqual(local.powerSupported(), false, 'a desktop never advertises');
    for (let i = 0; i < 3; i++) { advance(60_000); local.powerTick(true); await flush(); }
    assert.strictEqual(reads(), 1, 'a confirmed desktop is never probed again');
  }
  {
    const { local, reads, advance } = mac([[new Error('timeout'), ''], [null, bat(22)]]);
    const state = await local.state(); // fails: hardware stays unknown
    assert.ok(!('battery' in state));
    advance(60_000);
    local.powerTick(false); await flush();
    assert.strictEqual(reads(), 1, 'no phone: no probe');
    local.powerTick(true); await flush();
    assert.strictEqual(reads(), 2, 'a connected phone retries unknown hardware');
    assert.strictEqual(local.powerSupported(), true);
  }
  {
    const { local, reads, advance } = mac([[null, bat(40)], [null, bat(39)]]);
    await local.state(); // sample starts before the watch
    advance(10);
    local.watchPower('route', true, Date.now());
    advance(60_000);
    local.powerTick(true); await flush();
    assert.strictEqual(reads(), 2, 'a pre-watch read does not satisfy the watch');
    assert.strictEqual(local.batterySnapshot().level, 39);
    local.stop();
  }

  // The parser needs one complete record: an exact internal record (pmset's id is allowed), one
  // level, and complete, consistent states.
  const idLine = (n, st = 'discharging', src = 'Battery') => `Now drawing from '${src} Power'\n -InternalBattery-0 (id=4653155)\t${n}%; ${st}; 0:00 remaining present: true`;
  assert.deepStrictEqual(macPowerSample(idLine(20), 1, 2), { level: 20, source: 'battery', charging: false, discharging: true, startedAt: 1, atMs: 2 }, 'pmset id is allowed');
  assert.strictEqual(macPowerSample(bat(19).replace('-InternalBattery-0', '-InternalBattery-0-Peripheral'), 1, 2), null, 'a suffixed record is not the internal battery');
  assert.strictEqual(macPowerSample(bat(19).replace('discharging', 'discharging unknown'), 1, 2), null, 'a suffixed state is ambiguous');
  assert.strictEqual(macPowerSample(bat(19).replace('discharging', 'charging?'), 1, 2), null, 'a prefixed state is ambiguous');
  assert.strictEqual(macPowerSample(ac(25, 'AC attached; discharging'), 1, 2), null, 'states that disagree');
  assert.strictEqual(macPowerSample("Now drawing from 'Battery Power'\n -InternalBattery-0\t95.2%; discharging; 19%; charging;", 1, 2), null, 'a spliced level');

  // The display roster's latch is not the hardware verdict: an inconclusive read is not a desktop,
  // a later strict sample still advertises, and unknown hardware is retried.
  {
    const { local, reads, advance } = mac([[null, "Now drawing from 'Battery Power'"], [new Error('timeout'), '']]);
    local.batteryNow(); await flush();
    assert.strictEqual(local.powerSupported(), false, 'nothing strict is known yet');
    advance(60_000); local.powerTick(true); await flush();
    assert.strictEqual(reads(), 2, 'unknown hardware is retried with a connected phone');
    local.stop();
  }
  {
    const { local } = mac([[null, "Now drawing from 'Battery Power'"], [null, bat(19)]]);
    local.batteryNow(); await flush();
    await local.state();
    assert.strictEqual(local.powerSupported(), true, 'a strict sample wins over the display latch');
    local.stop();
  }
  {
    const { local, reads, advance } = mac([[null, "Now drawing from 'AC Power'"]]);
    await local.state();
    advance(1);
    local.batteryNow(); await flush();
    assert.strictEqual(reads(), 1, 'the roster skips a desktop Overview confirmed');
  }

  // Eligibility is per recipient: a watch that began after a read waits for its own, while an
  // earlier watch still gets that read.
  {
    const { local, advance } = mac([[null, bat(19)]]);
    advance(10);
    local.watchPower('A', true, Date.now());
    await local.state();
    advance(10);
    local.watchPower('B', true, Date.now());
    assert.ok(local.batterySnapshot('A'), 'an earlier watch still gets the sample');
    assert.strictEqual(local.batterySnapshot('B'), null, 'a newer watch waits for its own read');
    local.stop();
  }

  // A closing owner holds no lease: its route is going, so the tick starts no gap read for it.
  {
    const { local, advance, reads } = mac([[null, bat(19)], [null, bat(18)]]);
    await local.state();
    const closing = { OPEN: 1, readyState: 2 };
    local.watchPower(closing, true, Date.now());
    advance(60_000); local.powerTick(true); await flush();
    assert.strictEqual(reads(), 1, 'a closing owner holds no lease');
    local.stop();
  }

  // The minute tick keeps a watched sample fresh through the next tick: the wire refuses one over
  // 75 s, so a quiet client's due ping must not find a sample about to expire.
  {
    const { local, advance, reads } = mac([[null, bat(30)], [null, bat(29)], [null, bat(28)]]);
    await local.state();
    local.watchPower('A', true, Date.now());
    advance(60_000); local.powerTick(true); await flush();
    assert.strictEqual(reads(), 2, 'a sample that would expire before the next tick is refreshed');
    advance(60_000); local.powerTick(true); await flush();
    assert.strictEqual(reads(), 3, 'and again at the next tick');
    local.stop();
  }

  // The Mesh manager adapter dispatches restart and shutdown through the real power(act) method,
  // before and after a reading. The sample field must never share the method's name.
  {
    const { onHub } = require('../mesh-mgr.js');
    const { local, commands } = mac([[null, bat(19)]], (cmd, args, done) => {
      if (cmd !== 'osascript') return false;
      done(null, /restart|shut down/.test(args[1] || '') ? '' : '30');
      return true;
    });
    const replies = [];
    const bus = { on() {}, onPeer() {}, connectedIds: () => ['A'], send: (_id, msg) => replies.push(msg.ok) };
    const hub = { bus, sessions: new Map(), peers: () => [{ id: 'A', name: 'A', os: 'mac', connected: true }] };
    const settings = () => ({ mgr: { on: true, grants: { A: { power: true } } } });
    const mgr = onHub({ hub, mesh: { peers: () => [] }, selfId: 'B', name: () => 'B', settings, save() {}, devLocal: local, onChange() {} });
    mgr.by.set('A', { mgr: true });
    const queued = [];
    const realSetTimeout = global.setTimeout;
    global.setTimeout = (cb, ms) => { assert.strictEqual(ms, 1500); queued.push(cb); return 0; };
    try {
      await mgr._heardCmd({ do: 'restart', rid: 'r1' }, 'A');
      await local.state(); // a reading between the two actions
      await mgr._heardCmd({ do: 'shutdown', rid: 'r2' }, 'A');
    } finally { global.setTimeout = realSetTimeout; }
    assert.deepStrictEqual(replies, [true, true], 'both actions were acknowledged');
    for (const go of queued.splice(0)) await go();
    assert.strictEqual(typeof local.power, 'function', 'power(act) is still the method');
    const ran = commands().filter((c) => /restart|shut down/.test(c[2] || ''));
    assert.deepStrictEqual(ran.map((c) => c[2]), ['tell application "System Events" to restart', 'tell application "System Events" to shut down'], 'both actions ran');
  }

  console.log('devlocal-battery: ok');
})().catch((e) => { console.error(e); process.exitCode = 1; });

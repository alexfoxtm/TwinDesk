// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/appstart.js: HyperOS gets the app full screen through adb on scrcpy's display; other
// phones, and any failure, go through scrcpy's start_app (#265). A notification's launch names
// its Android user and never falls back to the unbound start_app.
'use strict';
const assert = require('assert');
const a = require('../appstart.js');

(async () => {
  assert.strictEqual(a.displayIdOf(['x', '[server] INFO: New display: 1080x2400/440 (id=12)']), 12);
  assert.strictEqual(a.displayIdOf(['nothing']), null);
  assert.strictEqual(a.component('priority=0\ncom.miui.calculator/.cal.CalculatorActivity\n', 'com.miui.calculator'), 'com.miui.calculator/.cal.CalculatorActivity');
  assert.strictEqual(a.component('No activity found', 'com.x'), '');
  let started = null;
  const s = { log: ['INFO: New display: 1x1/1 (id=7)'], startApp: (x) => (started = x) };
  const cmds = [];
  const adb = { shell: async (_s, c) => (cmds.push(c), c.startsWith('cmd') ? { code: 0, out: 'com.miui.calculator/.Main' } : { code: 0, out: 'Starting: Intent' }) };
  await a.startApp(s, { adb, serial: 'x', maker: 'Xiaomi', app: 'com.miui.calculator' });
  assert.deepStrictEqual(cmds.slice(-1), ['am start --display 7 --windowingMode 1 -n com.miui.calculator/.Main']);
  assert.strictEqual(started, null);
  await a.startApp(s, { adb, serial: 'x', maker: 'samsung', app: 'com.x.y' });
  assert.strictEqual(started, 'com.x.y', 'other phones: scrcpy');
  started = null;
  const bad = { shell: async (_s, c) => (c.startsWith('cmd') ? { code: 0, out: 'com.p.q/.M' } : { code: 0, out: 'Error: Activity not started' }) };
  await a.startApp(s, { adb: bad, serial: 'x', maker: 'Redmi', app: 'com.p.q' });
  assert.strictEqual(started, 'com.p.q', 'am start failed: scrcpy');
  started = null;
  await a.startApp(s, { adb, serial: 'x', maker: 'Xiaomi', app: 'com.p.q; reboot' });
  assert.strictEqual(started, 'com.p.q; reboot', 'never a shell command from an odd name');

  // A notification's user: every command names it, and a failure opens nothing (no fallback).
  started = null;
  cmds.length = 0;
  const boundAdb = { shell: async (_s, c) => (cmds.push(c), c.startsWith('cmd') ? { code: 0, out: 'com.x.y/.Main' } : { code: 0, out: 'Starting: Intent' }) };
  assert.strictEqual(await a.startApp(s, { adb: boundAdb, serial: 'x', maker: 'samsung', app: 'com.x.y', user: 10 }), true);
  assert.deepStrictEqual(cmds, [
    'cmd package resolve-activity --brief --user 10 -a android.intent.action.MAIN -c android.intent.category.LAUNCHER com.x.y',
    'am start --user 10 --display 7 -n com.x.y/.Main',
  ], 'a bound launch names the user in both commands');
  assert.strictEqual(started, null, 'and never uses the unbound scrcpy start');
  // A success that echoes the started component is not a refusal, even when its package says
  // "permission": only Android's diagnostics count.
  cmds.length = 0;
  const echo = { shell: async (_s, c) => (cmds.push(c), c.startsWith('cmd') ? { code: 0, out: 'com.example.permissionviewer/.Main' } : { code: 0, out: 'Starting: Intent { cmp=com.example.permissionviewer/.Main }' }) };
  assert.strictEqual(await a.startApp(s, { adb: echo, serial: 'x', maker: 'samsung', app: 'com.example.permissionviewer', user: 0 }), true,
    'the echoed intent line is not a permission failure');
  const denial = { shell: async (_s, c) => (c.startsWith('cmd') ? { code: 0, out: 'com.example.permissionviewer/.Main' } : { code: 0, out: 'Starting: Intent { cmp=com.example.permissionviewer/.Main }\nError: java.lang.SecurityException: Permission Denial: starting Intent' }) };
  assert.strictEqual(await a.startApp(s, { adb: denial, serial: 'x', maker: 'samsung', app: 'com.example.permissionviewer', user: 0 }), false,
    'a real denial still refuses');
  for (const failing of [
    { shell: async (_s, c) => (c.startsWith('cmd') ? { code: 0, out: 'com.x.y/.Main' } : { code: 0, out: 'java.lang.SecurityException: denied' }) },
    { shell: async (_s, c) => (c.startsWith('cmd') ? { code: 0, out: 'com.x.y/.Main' } : { code: 1, out: '' }) },
    { shell: async (_s, c) => (c.startsWith('cmd') ? { code: 1, out: 'com.x.y/.Main' } : { code: 0, out: 'Starting' }) },
    { shell: async () => { throw new Error('offline'); } },
  ]) {
    started = null;
    assert.strictEqual(await a.startApp(s, { adb: failing, serial: 'x', maker: 'samsung', app: 'com.x.y', user: 10 }), false);
    assert.strictEqual(started, null, 'a bound failure never falls back to scrcpy');
  }
  // No adb (Bluetooth): a bound launch waits rather than opening an unnamed user.
  started = null;
  assert.strictEqual(await a.startApp(s, { adb: null, serial: null, maker: 'samsung', app: 'com.x.y', user: 10 }), false);
  assert.strictEqual(started, null);
  console.log('appstart: ok');
})().catch((e) => { console.error(e); process.exit(1); });

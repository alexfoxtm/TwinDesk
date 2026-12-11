// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: node shared/test/profile-launch.js
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { userBlock, work, clone, users, trust } = require('./lib/profile-launch-fixtures');
const { checkProfile, recheckProfile, startAppAs, sentenceOf, COMMANDS } = require('../profile-launch');
const { displayIdOf } = require('../appstart');

const current = 'am get-current-user';
const dumpUsers = 'dumpsys user';
const dumpTrust = 'dumpsys trust';
const resolve = 'cmd package resolve-activity --brief --user 10 -a android.intent.action.MAIN -c android.intent.category.LAUNCHER com.app';
const start = 'am start --user 10 --display 7 -n com.app/.Main';
const request = { key: '12', pkg: 'com.app', kind: 'managed', comp: 'com.app/.Main', allowKinds: new Set(['managed']), live: () => true };
const expected = [current, dumpUsers, dumpTrust, resolve];
const launch = { user: 10, displayId: displayIdOf(['New display: 1080x2400/440 (id=7)']), comp: request.comp, live: request.live };
const starting = (comp) => `Starting: Intent { cmp=${comp} }\n`;

function fakeShell({ overrides = {}, expireAfter = Infinity } = {}) {
  const replies = { [current]: '0\n', [dumpUsers]: users(work, clone), [dumpTrust]: trust(),
    [resolve]: 'priority=0 match=0x108000\ncom.app/.Main\n', [start]: starting(request.comp), ...overrides };
  const calls = [];
  return {
    calls,
    live: () => calls.length < expireAfter,
    shell: async (command, { timeout }) => {
      calls.push(command);
      assert.equal(timeout, command.startsWith('am start ') ? 8000 : 5000);
      if (!Object.hasOwn(replies, command)) return { code: 99, out: '', err: 'Unexpected fixture command' };
      const reply = replies[command];
      if (reply instanceof Error) throw reply;
      return typeof reply === 'string' ? { code: 0, out: reply, err: '' } : reply;
    },
  };
}

test('matching serial, parent, type, unlocked state and component permit one typed launch', async () => {
  const { calls, shell, live } = fakeShell();
  assert.deepEqual(COMMANDS, {
    current, users: dumpUsers, trust: dumpTrust,
    resolve: 'cmd package resolve-activity --brief --user ${N} -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${pkg}',
    start: 'am start --user ${N} --display ${D}${mode} -n ${comp}',
  });
  const checked = await checkProfile({ ...request, shell, live });
  assert.deepEqual(checked, { result: 'ok', user: 10, parent: 0, comp: 'com.app/.Main' });
  assert.deepEqual(await recheckProfile({ ...request, ...checked, shell, live }), { result: 'ok', user: 10, parent: 0 });
  assert.equal(await startAppAs({ ...launch, shell, live }), 'ok');
  assert.deepEqual(calls, [...expected, ...expected.slice(0, 3), start]);
  assert.ok(calls.every((line) => !/\b12\b/.test(line)));

  const cloneResolve = resolve.replace('--user 10', '--user 11');
  const cloneStart = "am start --user 11 --display 7 --windowingMode 1 -n 'com.app/.App$Launcher'";
  const comp = 'com.app/.App$Launcher';
  const cloneShell = fakeShell({ overrides: { [dumpTrust]: trust(11), [cloneResolve]: comp, [cloneStart]: starting(comp) } });
  assert.deepEqual(await checkProfile({ ...request, key: '95', kind: 'clone', comp, allowKinds: new Set(['clone']), shell: cloneShell.shell }),
    { result: 'ok', user: 11, parent: 0, comp });
  assert.equal(await startAppAs({ ...launch, user: 11, comp, maker: 'Xiaomi', shell: cloneShell.shell }), 'ok');
  assert.deepEqual(cloneShell.calls, [current, dumpUsers, dumpTrust, cloneResolve, cloneStart]);
});

test('refuses policy, stale ownership, ambiguous evidence and unsafe launch arguments without fallback', async () => {
  const failures = [
    [current, '', 'unsupported'], [current, '0\n1', 'unsupported'], [current, new Error('timeout'), 'unsupported'],
    [dumpUsers, users(), 'unsupported'], [dumpUsers, 'garbage', 'unsupported'],
    [dumpUsers, `${users(work)}\n*** SERVICE DUMP TIMEOUT`, 'unsupported'],
    [dumpUsers, users(work, userBlock({ id: 11 })), 'unsupported'],
    [dumpUsers, users(userBlock({ parent: 1 })), 'unsupported'],
    [dumpUsers, users(userBlock({ kind: 'MANAGED_EXAMPLE' })), 'unsupported'],
    [dumpUsers, users(userBlock({ kind: 'PRIVATE' })), 'unsupported'],
    [dumpUsers, users(userBlock({ kind: 'FULL' })), 'unsupported'],
    [dumpUsers, users(userBlock({ kind: '' })), 'unsupported'],
    [dumpUsers, users(work.replace('quietMode=false', '')), 'unsupported'],
    [dumpUsers, users(work.replace('quietMode=false', 'quietMode=false\n    quietMode=unknown')), 'unsupported'],
    [dumpUsers, users(work.replace('profileGroupId=0', 'profileGroupId=0\n    parent=unknown')), 'unsupported'],
    [dumpUsers, users(userBlock({ quiet: true })), 'paused'],
    [dumpUsers, users(userBlock({ state: 'RUNNING_LOCKED' })), 'locked'],
    [dumpUsers, users(userBlock({ restriction: 'no_debugging_features' })), 'denied'],
    [dumpTrust, trust(11), 'locked'], [dumpTrust, trust(10, 1), 'locked'],
    [dumpTrust, trust(10, '0 deviceLocked=1'), 'locked'],
    [resolve, '', 'gone'], [resolve, 'com.app/.Other', 'unsupported'],
    [resolve, 'com.other/.Main\ncom.app/.Main', 'unsupported'],
    [resolve, 'SecurityException: denied', 'denied'], [resolve, { code: 1, out: '' }, 'denied'],
  ];
  for (const [command, response, result] of failures) {
    const { shell, calls } = fakeShell({ overrides: { [command]: response } });
    assert.deepEqual(await checkProfile({ ...request, shell }), { result }, `${command}: ${response}`);
    assert.deepEqual(calls, expected.slice(0, expected.indexOf(command) + 1));
  }
  for (const changes of [{ key: '12; reboot' }, { pkg: 'com.app\n' }, { allowKinds: new Set() }, { comp: 'com.app/.Main;other' }]) {
    const { shell, calls } = fakeShell();
    assert.deepEqual(await checkProfile({ ...request, ...changes, shell }), { result: 'unsupported' });
    assert.deepEqual(calls, []);
  }
  for (let step = 0; step <= expected.length; step++) {
    const { shell, calls, live } = fakeShell({ expireAfter: step });
    assert.deepEqual(await checkProfile({ ...request, shell, live }), { result: 'stale' });
    assert.deepEqual(calls, expected.slice(0, step));
  }
  for (const [overrides, callsExpected] of [
    [{ [current]: '20', [dumpUsers]: users(userBlock({ parent: 20 })) }, [current]],
    [{ [dumpUsers]: users(userBlock({ id: 11 })) }, [current, dumpUsers]],
  ]) {
    const { shell, calls } = fakeShell({ overrides });
    assert.deepEqual(await recheckProfile({ ...request, user: 10, parent: 0, shell }), { result: 'stale' });
    assert.deepEqual(calls, callsExpected);
  }
  for (const [reply, result] of [
    ['', 'failed'], ['Error: launch failed', 'failed'], [{ code: 1, out: starting(request.comp) }, 'failed'],
    ['java.lang.SecurityException: debugging restricted', 'denied'], ['uid not allowed to start profile activity', 'denied'],
    [`${starting(request.comp)}Background activity start denied`, 'denied'],
    [`${starting(request.comp)}Unknown shell diagnostic`, 'failed'],
  ]) {
    const { shell, calls } = fakeShell({ overrides: { [start]: reply } });
    assert.equal(await startAppAs({ ...launch, shell }), result);
    assert.deepEqual(calls, [start]);
  }
  for (const changes of [{ user: 0 }, { user: '10' }, { displayId: null }, { displayId: 0 }, { comp: 'com.app/.Main$(bad)' }]) {
    const { shell, calls } = fakeShell();
    assert.equal(await startAppAs({ ...launch, ...changes, shell }), 'failed');
    assert.deepEqual(calls, []);
  }
  const stale = fakeShell({ expireAfter: 1 });
  assert.equal(await startAppAs({ ...launch, shell: stale.shell, live: stale.live }), 'stale');
  assert.deepEqual(stale.calls, [start]);
  assert.equal(sentenceOf('stale'), '');
  assert.equal(sentenceOf('denied'), "The phone's work policy doesn't allow opening this app from a computer.");
  assert.doesNotMatch(readFileSync(require.resolve('../profile-launch'), 'utf8'), /\bstartApp\s*\(|\bsession\./);
});

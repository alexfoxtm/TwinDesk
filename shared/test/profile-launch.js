// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: node shared/test/profile-launch.js
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { userBlock, work, clone, users, trust } = require('./lib/profile-launch-fixtures');
const { checkProfile, startAppAs, verifyPlaced, sentenceOf, COMMANDS } = require('../profile-launch');
const { displayIdOf } = require('../appstart');
const { makeIdent } = require('../app-window-ident');

const current = 'am get-current-user';
const dumpUsers = 'dumpsys user';
const dumpTrust = 'dumpsys trust';
const resolve = 'cmd package resolve-activity --brief --user 10 -a android.intent.action.MAIN -c android.intent.category.LAUNCHER com.app';
const start = 'am start --user 10 --display 7 -n com.app/.Main';
const ident = makeIdent({ device: 'phone-1', pair: 'apps-pair-1', profile: '12', pkg: 'com.app' });
const request = { ident, kind: 'managed', comp: 'com.app/.Main', allowKinds: new Set(['managed']), live: () => true };
const expected = [current, dumpUsers, dumpTrust, resolve];
const displayId = displayIdOf(['New display: 1080x2400/440 (id=7)']);
const checksBeforeStart = [...expected, ...expected];
const starting = (comp) => `Starting: Intent { cmp=${comp} }\n`;

function fakeShell({ overrides = {}, expireAfter = Infinity } = {}) {
  const replies = { [current]: '0\n', [dumpUsers]: users(work, clone), [dumpTrust]: trust(),
    [resolve]: 'priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=true\ncom.app/.Main\n', [start]: starting(request.comp), ...overrides };
  const calls = [];
  return {
    calls, replies,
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
  const { calls, replies, shell, live } = fakeShell({ overrides: { [dumpUsers]: users(work,
    userBlock({ id: 11, key: '95', kind: 'CLONE', restriction: 'no_debugging_features' })) } });
  assert.deepEqual(COMMANDS, {
    current, users: dumpUsers, trust: dumpTrust,
    resolve: 'cmd package resolve-activity --brief --user ${N} -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${pkg}',
    start: 'am start --user ${N} --display ${D}${mode} -n ${comp}',
    activities: 'dumpsys activity activities ${pkg}',
  });
  const preflight = await checkProfile({ ...request, shell, live });
  assert.deepEqual(preflight, { result: 'ok', ident, kind: 'managed', comp: 'com.app/.Main' });
  assert.ok(Object.isFrozen(preflight) && Object.isFrozen(preflight.ident));
  assert.deepEqual(calls, expected);
  replies[resolve] = 'priority=0 match=0x108000\ncom.app/.Main';
  const launched = startAppAs({ preflight, displayId });
  assert.equal(await startAppAs({ preflight, displayId }), 'failed');
  assert.equal(await launched, 'ok');
  assert.deepEqual(calls, [...checksBeforeStart, start]);
  assert.ok(calls.every((line) => !/\b12\b/.test(line)));

  const cloneResolve = resolve.replace('--user 10', '--user 11');
  const cloneStart = "am start --user 11 --display 7 --windowingMode 1 -n 'com.app/.App$Launcher'";
  const comp = 'com.app/.App$Launcher';
  const cloneShell = fakeShell({ overrides: { [dumpTrust]: trust(11), [cloneResolve]: comp, [cloneStart]: starting(comp) } });
  const cloneIdent = { ...ident, profile: '95' };
  const cloneProfile = await checkProfile({ ...request, ident: cloneIdent, kind: 'clone', comp,
    allowKinds: new Set(['clone']), shell: cloneShell.shell,
    live: (original, kind, component) => original.profile === '95' && kind === 'clone' && component === comp });
  assert.deepEqual(cloneProfile, { result: 'ok', ident: cloneIdent, kind: 'clone', comp });
  cloneIdent.profile = '12';
  assert.equal(await startAppAs({ preflight: cloneProfile, displayId, maker: 'Xiaomi' }), 'ok');
  const cloneChecks = [current, dumpUsers, dumpTrust, cloneResolve];
  assert.deepEqual(cloneShell.calls, [...cloneChecks, ...cloneChecks, cloneStart]);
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
    [dumpUsers, users(work.replace(/\n    Effective restrictions:[^]*$/, '')), 'unsupported'],
    [dumpUsers, users(work.replace(/\n      none$/, '')), 'unsupported'],
    [dumpUsers, users(work.replace('none', 'error')), 'unsupported'],
    [dumpUsers, users(work.replace('    Effective restrictions:', '    Other section:\n      Effective restrictions:')), 'unsupported'],
    [dumpUsers, users(work.replace('none', 'none\n      no_debugging_features')), 'unsupported'],
    [dumpUsers, users(work.replace('none', 'none\n    Effective restrictions:\n      none')), 'unsupported'],
    [dumpUsers, `${users(work.replace(/\n    Effective restrictions:[^]*$/, ''))}\nGlobal state:\n    Effective restrictions:\n      none`, 'unsupported'],
    [dumpTrust, trust().replace('Example profile', 'Example deviceLocked=0 profile').replace(/ deviceLocked=0\n?$/, ''), 'locked'],
    [resolve, 'Error: resolver failed\ncom.app/.Main', 'unsupported'],
    [dumpTrust, 'User 10 (Example deviceLocked=0 profile): trusted=0', 'locked'],
    [dumpUsers, users(userBlock({ quiet: true })), 'paused'],
    [dumpUsers, users(userBlock({ state: 'RUNNING_LOCKED' })), 'locked'],
    [dumpUsers, users(userBlock({ restriction: 'no_debugging_features' })), 'denied'],
    [dumpTrust, trust(11), 'locked'], [dumpTrust, trust(10, 1), 'locked'],
    [dumpTrust, trust(10, '0 deviceLocked=1'), 'locked'],
    [resolve, '', 'gone'], [resolve, 'No activity found', 'gone'], [resolve, 'com.app/.Other', 'unsupported'],
    [resolve, 'com.app/.Main\ncom.app/.Main', 'unsupported'],
    [resolve, 'priority=0 extra=bad\ncom.app/.Main', 'unsupported'],
    [resolve, 'com.other/.Main\ncom.app/.Main', 'unsupported'],
    [resolve, 'SecurityException: denied', 'denied'], [resolve, { code: 1, out: '' }, 'failed'],
  ];
  for (const [command, response, result] of failures) {
    const { shell, calls } = fakeShell({ overrides: { [command]: response } });
    assert.deepEqual(await checkProfile({ ...request, shell }), { result }, `${command}: ${response}`);
    assert.deepEqual(calls, expected.slice(0, expected.indexOf(command) + 1));
  }
  for (const changes of [{ ident: { ...ident, profile: '12x' } }, { ident: { ...ident, pkg: 'com.app\n' } }, { ident: { ...ident, pair: null } }, { allowKinds: new Set() }, { comp: 'com.app/.Main;other' }]) {
    const { shell, calls } = fakeShell();
    assert.deepEqual(await checkProfile({ ...request, ...changes, shell }), { result: 'unsupported' });
    assert.deepEqual(calls, []);
  }
  for (let step = 0; step <= expected.length; step++) {
    const { shell, calls, live } = fakeShell({ expireAfter: step });
    assert.deepEqual(await checkProfile({ ...request, shell, live }), { result: 'stale' });
    assert.deepEqual(calls, expected.slice(0, step));
  }
  for (const [overrides, result, checks] of [
    [{ [current]: '20', [dumpUsers]: users(userBlock({ parent: 20 })) }, 'stale', 1],
    [{ [dumpUsers]: users(userBlock({ id: 11 })) }, 'stale', 2],
    [{ [dumpUsers]: users(work.replace('Effective restrictions:', 'Unreadable restrictions:')) }, 'unsupported', 2],
    [{ [dumpUsers]: users(userBlock({ restriction: 'no_debugging_features' })) }, 'denied', 2],
    [{ [resolve]: 'com.app/.Other' }, 'unsupported', 4],
  ]) {
    const { shell, replies, calls } = fakeShell();
    const preflight = await checkProfile({ ...request, shell });
    Object.assign(replies, overrides);
    assert.equal(await startAppAs({ preflight, displayId }), result);
    assert.deepEqual(calls, [...expected, ...expected.slice(0, checks)]);
  }
  const { shell, calls } = fakeShell();
  const allowKinds = new Set(['managed']);
  const preflight = await checkProfile({ ...request, shell, allowKinds });
  for (const changes of [{ preflight: { ...preflight } }, { displayId: null }, { displayId: 0 }]) {
    assert.equal(await startAppAs({ preflight, displayId, ...changes }), 'failed');
    assert.deepEqual(calls, expected);
  }
  allowKinds.clear();
  assert.equal(await startAppAs({ preflight, displayId }), 'stale');
  assert.deepEqual(calls, expected);

  const rePaired = fakeShell();
  let currentPair = ident.pair;
  const originalPair = await checkProfile({ ...request, shell: rePaired.shell, live: (requested) => requested.pair === currentPair });
  currentPair = 'different-pair';
  assert.equal(await startAppAs({ preflight: originalPair, displayId }), 'stale');
  assert.deepEqual(rePaired.calls, expected);

  const revoked = fakeShell();
  const liveKinds = new Set(['managed']);
  const inFlight = await checkProfile({ ...request, allowKinds: liveKinds, shell: async (command, opts) => {
    const reply = await revoked.shell(command, opts);
    if (revoked.calls.length === checksBeforeStart.length) liveKinds.clear();
    return reply;
  } });
  assert.equal(await startAppAs({ preflight: inFlight, displayId }), 'stale');
  assert.deepEqual(revoked.calls, checksBeforeStart);
  for (const [reply, result] of [
    ['', 'failed'], ['Error: launch failed', 'failed'], [{ code: 1, out: starting(request.comp) }, 'failed'],
    ['java.lang.SecurityException: debugging restricted', 'denied'], ['uid not allowed to start profile activity', 'denied'],
    [`${starting(request.comp)}Background activity start denied`, 'denied'],
    [`${starting(request.comp)}Unknown shell diagnostic`, 'failed'],
  ]) {
    const { shell, calls } = fakeShell({ overrides: { [start]: reply } });
    const preflight = await checkProfile({ ...request, shell });
    assert.equal(await startAppAs({ preflight, displayId }), result);
    assert.deepEqual(calls, [...checksBeforeStart, start]);
  }
  const stale = fakeShell({ expireAfter: checksBeforeStart.length + 1 });
  const pending = await checkProfile({ ...request, shell: stale.shell, live: stale.live });
  assert.equal(await startAppAs({ preflight: pending, displayId }), 'stale');
  assert.deepEqual(stale.calls, [...checksBeforeStart, start]);
  assert.equal(sentenceOf('stale'), '');
  assert.equal(sentenceOf('denied'), "The phone's work policy doesn't allow opening this app from a computer.");
  assert.doesNotMatch(readFileSync(require.resolve('../profile-launch'), 'utf8'), /['"]\.\/appstart['"]|\bSTART_APP\b|\bsession\./);
});

const activities = 'dumpsys activity activities com.app';
const records = (display, user, component, extra = '') =>
  `Display #${display} (activities from top to bottom):\n  * Task{1 #1 type=standard A=10123:com.app u${user}}\n    * ActivityRecord{abc u${user} ${component} t1}\n${extra}`;

test('the placement witness needs the exact app and user on the session display', async () => {
  const { shell, replies } = fakeShell();
  const verify = (options) => verifyPlaced({ waitMs: 20, ...options });
  replies[activities] = records(7, 10, 'com.app/.Main');
  assert.equal(await verify({ ident, kind: 'managed', comp: request.comp, displayId, shell }), 'ok');
  replies[activities] = records(7, 10, 'com.app/com.app.Main'); // the full component spelling
  assert.equal(await verify({ ident, kind: 'managed', comp: request.comp, displayId, shell }), 'ok');
  for (const [out, result] of [
    [records(8, 10, 'com.app/.Main'), 'failed'], // another display
    [records(7, 11, 'com.app/.Main'), 'failed'], // another user
    [records(7, 10, 'com.app/.Other'), 'failed'], // another app
    [records(0, 10, 'com.app/.Main'), 'failed'], // the physical display
    [`Display #7 (activities from top to bottom):\n    * ActivityRecord{a u10 com.app/.Main t1}\n    * ActivityRecord{b u11 com.app/.Main t2}`, 'failed'], // ambiguous
    ['', 'failed'],
  ]) {
    replies[activities] = out;
    assert.equal(await verify({ ident, kind: 'managed', comp: request.comp, displayId, shell }), result, out);
  }
  replies[activities] = records(7, 10, 'com.app/.Main');
  for (const change of [{ displayId: 0 }, { displayId: null }, { kind: 'other' }, { comp: 'com.app/.Main;sh' }, { ident: { ...ident, profile: null } }]) {
    const calls = [];
    assert.equal(await verify({ ident, kind: 'managed', comp: request.comp, displayId, shell: (c, o) => { calls.push(c); return shell(c, o); }, ...change }), 'unsupported');
    assert.deepEqual(calls, []);
  }
  let live = true;
  assert.equal(await verify({ ident, kind: 'managed', comp: request.comp, displayId,
    shell: (c, o) => { const r = shell(c, o); if (c === activities) live = false; return r; }, live: () => live }), 'stale');
});

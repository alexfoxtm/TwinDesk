// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run from the repo root: node shared/test/profile-inventory.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { Phone } = require('../../mac/phone.js');
const { makeIdent } = require('../app-window-ident.js');
const { checkProfile, startAppAs, COMMANDS } = require('../profile-launch.js');
const { work, users, trust, userBlock } = require('./lib/profile-launch-fixtures.js');
const { OS, T } = require('../protocol.js');

const pkg = 'fixture.chat';
const firstRevision = '1'.repeat(32);
const nextRevision = '2'.repeat(32);
const caps = { sdk: 35, caps: ['apps.profiles'], profileRevision: firstRevision };
const profiles = [{ key: '12', kind: 'managed', state: 'ready', apps: [{ id: pkg, name: 'Work Chat', comp: `${pkg}/.Main` }] }];
const personal = [{ id: pkg, name: 'Personal Chat' }];

const flush = () => new Promise((resolve) => setImmediate(resolve));

function fixture(profileInventory = true) {
  const server = new EventEmitter();
  const ws = { readyState: 1 };
  const current = server.current = { ws, deviceId: 'fixture-phone', appsPair: 'fixture-pair',
    appsRequestId: true, os: OS.ANDROID, authed: true };
  const requests = [];
  server.send = (_ctx, msg) => !!requests.push(msg);
  const phone = new Phone({ server, pairing: {}, profileInventory });
  const send = (type, msg, ctx = current, source = ctx.ws) => server.emit(`t:${type}`, msg, ctx, source);
  const info = (msg, ctx, source) => send(T.PHONE_INFO, msg, ctx, source);
  const reply = (request, extra, ctx, source) => send(T.PHONE_APPS,
    { requestId: request.requestId, profileRevision: request.profileRevision, apps: personal, version: 'a'.repeat(64), ...extra }, ctx, source);
  server.emit('client', current);
  const frameReady = () => {
    send(T.SCREEN_POLICY, { accept: true });
    send(T.PHONE_APPS_READY, {});
  };
  return { server, current, phone, requests, info, reply, frameReady };
}

// The production bridge shape: one bound Direct route with a synthetic shell. `live`, `hang` and
// the per-command replies are mutable so a test can change the evidence between replies.
function attachBridge(phone, current, overrides = {}) {
  const replies = { [COMMANDS.current]: '0\n', [COMMANDS.users]: users(work), [COMMANDS.trust]: trust(), ...overrides };
  const calls = [];
  const bridge = Object.assign(new EventEmitter(), {
    state: 'ready', serial: 'fixture-serial', _epoch: 1, live: true, hang: false, replies, calls,
    shell: async (_serial, command, { timeout } = {}) => {
      calls.push(command);
      if (bridge.hang && command === COMMANDS.trust) return new Promise(() => {});
      const out = await replies[command];
      return out === undefined ? { code: 99, out: '' } : { code: 0, out };
    },
    control: {},
    captureProfileRoute(peer) {
      const control = this.control;
      return peer === current && this.live
        ? { adb: { shell: this.shell }, serial: this.serial, live: () => this.live && control === this.control } : null;
    },
  });
  phone.bridge = bridge;
  return bridge;
}

test('Direct accepts only the paired, requested snapshot and resolves the exact ready app', async () => {
  const { current, phone, requests, info, reply, frameReady } = fixture();
  attachBridge(phone, current);
  info(caps);
  assert.equal(requests.length, 0, 'profile negotiation preserves the initial frame gate');
  frameReady();
  assert.equal(requests.at(-1).profileWindows, undefined, 'without a verified filter the request is personal-only');
  await flush();
  const request = requests.at(-1);
  assert.ok(request, 'the verified filter starts one profile request');
  assert.equal(request.profiles, true);
  assert.equal(request.profileWindows, 1);
  assert.equal(request.profileRevision, firstRevision);
  assert.deepEqual(request.profileAccess, [{ key: '12', kind: 'managed' }]);
  assert.equal(request.version, undefined);
  reply(request, { profiles });
  const inventory = phone.profileApps;
  const ident = makeIdent({ device: current.deviceId, pair: current.appsPair, profile: '12', pkg });
  assert.equal(phone.profileApp(inventory, ident).comp, `${pkg}/.Main`);
  assert.ok(Object.isFrozen(inventory.profiles[0].apps[0]));
  assert.equal(phone.profileApp(inventory, { ...ident, profile: '13' }), null);
  assert.equal(phone.profileApp(inventory, { ...ident, pair: 'other' }), null);
  assert.equal(phone.profileApp(inventory, { ...ident, device: 'other' }), null);
  assert.equal(phone.profileApp(inventory, { ...ident, pkg: 'fixture.other' }), null);
  assert.deepEqual(phone.assetsView().apps.map(({ name }) => name), ['Personal Chat']);
  assert.equal(Object.hasOwn(phone.assetsView(), 'profileApps'), false);
});

test('off, unsupported and retired routes cannot restore an old profile snapshot', async () => {
  const { server, current, phone, requests, info, reply, frameReady } = fixture();
  attachBridge(phone, current);
  info(caps, current, { readyState: 1 });
  assert.equal(requests.length, 0);
  info({ ...caps, sdk: 34 });
  assert.equal(requests.length, 0);
  info({ ...caps, profileRevision: 'not-a-revision' });
  info(caps);
  frameReady();
  await flush();
  const oldRequest = requests.at(-1);
  assert.equal(oldRequest.profileWindows, 1, 'only the eligible capability starts the profile request');
  reply(oldRequest, { profiles });
  const inventory = phone.profileApps;
  const ident = makeIdent({ device: current.deviceId, pair: current.appsPair, profile: '12', pkg });
  info({ sdk: 35, caps: [] });
  assert.equal(phone.profileApps, null);
  assert.equal(requests.at(-1).profileWindows, undefined);
  reply(requests.at(-1), { profiles });
  assert.equal(phone.profileApps, null, 'an unrequested profile catalog is ignored');
  info({ ...caps, profileRevision: nextRevision });
  await flush();
  const freshRequest = requests.at(-1);
  assert.equal(freshRequest.profileRevision, nextRevision);
  reply(oldRequest, { profiles });
  reply(freshRequest, { profiles }, current, { readyState: 1 });
  assert.equal(phone.profileApps, null);
  reply(freshRequest, { profiles });
  assert.equal(phone.profileApp(inventory, ident), null, 'a later grant does not revive an old handle');
  const freshInventory = phone.profileApps;
  assert.ok(phone.profileApp(freshInventory, ident));
  current.ws = { readyState: 1 };
  server.emit('transport', current);
  assert.equal(phone.profileApp(freshInventory, ident), null);
  assert.equal(phone.profileApps, null);
  assert.deepEqual(phone.apps.map(({ name }) => name), ['Personal Chat'], 'profile negotiation preserves personal cache');

  const mesh = fixture(false);
  mesh.info(caps);
  assert.equal(mesh.requests.length, 0);
  mesh.phone.captureAppsRefresh()();
  assert.equal(mesh.requests.at(-1).profileWindows, undefined);
  mesh.reply(mesh.requests.at(-1), { profiles });
  assert.equal(mesh.phone.profileApps, null);
});

test('a new consent revision retires the original exact-app preflight without an observed off message', async () => {
  const { current, phone, requests, info, reply, frameReady } = fixture();
  attachBridge(phone, current);
  const app = profiles[0].apps[0];
  const rows = [{ ...profiles[0], kind: 'managed' }];
  info(caps);
  frameReady();
  await flush();
  reply(requests.at(-1), { profiles: rows });
  const inventory = phone.profileApps;
  const ident = makeIdent({ device: current.deviceId, pair: current.appsPair, profile: '12', pkg });
  const calls = [];
  const shell = async (command) => {
    calls.push(command);
    const out = {
      [COMMANDS.current]: '0', [COMMANDS.users]: users(work), [COMMANDS.trust]: trust(),
      [`cmd package resolve-activity --brief --user 10 -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${pkg}`]: app.comp,
    }[command];
    return { code: out === undefined ? 1 : 0, out: out ?? '' };
  };
  const live = (original, kind, comp) => phone.profileApp(inventory, original, { kind, comp }) !== null;
  const request = { ident, kind: 'managed', comp: app.comp, allowKinds: new Set(['managed', 'clone']), shell, live };
  for (const change of [{ kind: 'clone' }, { comp: `${pkg}/.Other` }]) {
    assert.deepEqual(await checkProfile({ ...request, ...change }), { result: 'stale' });
    assert.deepEqual(calls, []);
  }
  const preflight = await checkProfile(request);
  assert.equal(preflight.result, 'ok');
  info(caps);
  assert.equal(phone.profileApps, inventory, 'a repeated announcement does not retire the same grant');
  const requestCount = requests.length;
  info({ ...caps, profileRevision: nextRevision }, current, { readyState: 1 });
  assert.equal(phone.profileApps, inventory, 'a foreign ingress cannot change the revision');
  assert.equal(requests.length, requestCount);
  info({ ...caps, profileRevision: nextRevision });
  assert.equal(phone.profileApps, null);
  await flush();
  const fresh = requests.at(-1);
  assert.equal(fresh.profileRevision, nextRevision);
  reply(fresh, { profiles: rows, profileRevision: firstRevision });
  assert.equal(phone.profileApps, null, 'even the new request ID cannot publish the old revision');
  phone.captureAppsRefresh()();
  await flush();
  reply(requests.at(-1), { profiles: rows });
  assert.equal(phone.profileApp(phone.profileApps, ident, { kind: 'managed', comp: app.comp }).comp, app.comp);
  assert.equal(await startAppAs({ preflight, displayId: 7 }), 'stale');
  assert.equal(calls.length, 4, 'the retired preflight cannot issue another shell command');
});

test('the request carries both markers and the verified filter; losing the route retires the exact catalog', async () => {
  const { current, phone, requests, info, reply, frameReady } = fixture();
  const bridge = attachBridge(phone, current);
  info(caps);
  frameReady();
  await flush();
  const request = requests.at(-1);
  assert.equal(request.profiles, true);
  assert.equal(request.profileWindows, 1);
  assert.equal(request.profileRevision, firstRevision);
  assert.deepEqual(request.profileAccess, [{ key: '12', kind: 'managed' }]);
  assert.deepEqual(bridge.calls, [COMMANDS.current, COMMANDS.users, COMMANDS.trust]);

  reply(request, { profiles });
  const inventory = phone.profileApps;
  assert.ok(inventory);
  let changes = 0;
  phone.on('change', () => changes++);
  const assets = phone.assets;
  assert.equal(phone.retireProfileCatalog({}), false, 'only the exact current catalog is retired');
  assert.equal(phone.retireProfileCatalog(inventory), true);
  assert.equal(phone.profileApps, null);
  assert.equal(phone.profileLive(inventory), false);
  assert.equal(phone.assets, assets + 1);
  assert.equal(changes, 1);
  assert.equal(phone.retireProfileCatalog(inventory), false);

  // The retired filter is verified again before a fresh catalog can use it.
  bridge._epoch = 2;
  bridge.emit('change');
  await flush();
  phone.captureAppsRefresh()();
  await flush();
  reply(requests.at(-1), { profiles });
  assert.ok(phone.profileApps);

  // The bound route goes away: the active exposure is retired.
  bridge.live = false;
  bridge._epoch = 3;
  bridge.emit('change');
  await flush();
  assert.equal(phone.profileApps, null);
  assert.equal(phone.profileAccess, null);

  // The same verified list again changes nothing and starts no new request.
  bridge.live = true;
  bridge._epoch = 4;
  bridge.emit('change');
  await flush();
  const count = requests.length;
  bridge._epoch = 5;
  bridge.emit('change');
  await flush();
  assert.equal(requests.length, count, 'an unchanged filter does not loop');
});

test('a pending profile reply cannot publish after its bound route goes away', async () => {
  const { current, phone, requests, info, reply, frameReady } = fixture();
  const bridge = attachBridge(phone, current);
  info(caps);
  frameReady();
  await flush();
  const request = requests.at(-1);
  assert.equal(request.profileWindows, 1);
  bridge.live = false;
  bridge._epoch = 2;
  bridge.emit('change');
  await flush();
  reply(request, { profiles });
  assert.equal(phone.profileApps, null);
  assert.deepEqual(phone.apps.map(({ name }) => name), ['Personal Chat'], 'personal apps are still accepted');
});

test('a reply with no bound route never exposes profile rows', async () => {
  const { phone, requests, info, reply, frameReady } = fixture();
  info(caps);
  frameReady();
  const request = requests.at(-1);
  assert.equal(request.profileWindows, undefined);
  reply(request, { profiles });
  assert.equal(phone.profileApps, null);
  assert.deepEqual(phone.apps.map(({ name }) => name), ['Personal Chat']);
});

test('each retry and refresh needs its own access read while personal inventory stays available', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { current, phone, requests, info, reply, frameReady } = fixture();
  const bridge = attachBridge(phone, current);
  info(caps);
  frameReady();
  await flush();
  assert.equal(requests.at(-1).profileAccess.length, 1);
  bridge.replies[COMMANDS.trust] = trust(10, 1);
  for (const attempt of [2, 3]) {
    t.mock.timers.tick(8000);
    assert.equal(requests.at(-1).profileWindows, undefined);
    await flush();
    assert.deepEqual(requests.at(-1).profileAccess, []);
    assert.equal(!!requests.at(-1).compact, attempt === 3);
  }
  t.mock.timers.tick(8000);
  await flush();
  assert.equal(phone.appsSession.status, 'timeout');
  const exhausted = requests.length;
  bridge.emit('change');
  bridge.emit('change');
  t.mock.timers.tick(90000);
  await flush();
  assert.equal(requests.length, exhausted, 'unchanged controls cannot restart exhausted retries');
  for (const refresh of [() => phone.retryApps(current.deviceId), phone.captureAppsRefresh(), () => phone.refreshApps()]) {
    const held = Promise.withResolvers();
    bridge.replies[COMMANDS.trust] = held.promise;
    const previous = requests.at(-1);
    refresh();
    assert.equal(phone.profileApps, null);
    t.mock.timers.tick(4000);
    await flush();
    const immediate = requests.at(-1);
    assert.notEqual(immediate.requestId, previous.requestId);
    assert.equal(immediate.profileAccess, undefined);
    reply(immediate, { profiles });
    assert.equal(phone.profileApps, null);
    assert.equal(phone.apps[0].name, 'Personal Chat');
    held.resolve(trust());
    await flush();
    assert.deepEqual(requests.at(-1).profileAccess, [{ key: '12', kind: 'managed' }]);
    reply(requests.at(-1), { profiles });
    assert.ok(phone.profileLive());
  }
  const stale = Promise.withResolvers();
  bridge.replies[COMMANDS.trust] = stale.promise;
  phone.retryApps(current.deviceId);
  await flush();
  bridge.replies[COMMANDS.trust] = trust(10, 1);
  phone.captureAppsRefresh()();
  await flush();
  const latest = requests.at(-1);
  assert.deepEqual(latest.profileAccess, []);
  stale.resolve(trust());
  await flush();
  assert.equal(requests.at(-1), latest, 'a superseded read cannot replace the locked filter');
  reply(latest, { profiles });
  assert.equal(phone.profileApps, null);
});

test('control replacement, loss and expiry cannot renew the previous request or snapshot', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { current, phone, requests, info, reply, frameReady } = fixture();
  const bridge = attachBridge(phone, current);
  info(caps);
  frameReady();
  await flush();
  for (const announceLoss of [true, false]) {
    const old = requests.at(-1);
    if (announceLoss) {
      bridge.live = false;
      bridge.emit('change');
      bridge.live = true;
    }
    bridge.control = {};
    bridge.emit('change');
    await flush();
    reply(old, { profiles });
    assert.equal(phone.profileApps, null);
    assert.notEqual(requests.at(-1).requestId, old.requestId);
  }
  reply(requests.at(-1), { profiles });
  const original = phone.profileApps;
  assert.ok(phone.profileLive(original));
  const count = requests.length;
  bridge.live = false;
  bridge.emit('change');
  bridge.live = true;
  bridge.emit('change');
  await flush();
  assert.equal(requests.length, count + 1);
  reply(requests.at(-1), { profiles });
  assert.equal(phone.profileLive(original), false);
  const restored = phone.profileApps;
  assert.ok(phone.profileLive(restored));
  t.mock.timers.tick(30000);
  await flush();
  assert.equal(requests.length, count + 1);
  assert.ok(phone.profileLive(restored));
  const held = Promise.withResolvers();
  bridge.replies[COMMANDS.trust] = held.promise;
  t.mock.timers.tick(30000);
  await flush();
  t.mock.timers.setTime(phone._accessExpires);
  assert.equal(phone.profileLive(restored), false);
  held.resolve(trust());
  await flush();
  assert.equal(phone.profileLive(restored), false);
  assert.equal(phone.profileApps, null);
});

test('a new revision never reuses old access, and a changed verified set reconciles once', async () => {
  const { current, phone, requests, info, reply, frameReady } = fixture();
  const bridge = attachBridge(phone, current);
  info(caps);
  frameReady();
  await flush();
  reply(requests.at(-1), { profiles });
  assert.ok(phone.profileApps);

  // The separate challenge locks and the phone announces a new revision.
  bridge.replies[COMMANDS.trust] = trust(10, 1);
  info({ ...caps, profileRevision: nextRevision });
  const immediate = requests.at(-1);
  assert.equal(immediate.profileRevision, undefined, 'the old filter is not sent for the new revision');
  await flush();
  const locked = requests.at(-1);
  assert.equal(locked.profileRevision, nextRevision);
  assert.deepEqual(locked.profileAccess, [], 'the new, empty verified set replaces the old row');
  reply(locked, { profiles });
  assert.equal(phone.profileApps, null, 'an uncovered ready row is discarded');

  // Unlock and rotate again: the empty-to-ready gain starts exactly one fresh request.
  bridge.replies[COMMANDS.trust] = trust();
  info({ ...caps, profileRevision: firstRevision });
  await flush();
  const recovered = requests.at(-1);
  assert.equal(recovered.profileRevision, firstRevision);
  assert.deepEqual(recovered.profileAccess, [{ key: '12', kind: 'managed' }]);
  const count = requests.length;
  info({ ...caps, profileRevision: firstRevision });
  await flush();
  assert.equal(requests.length, count, 'an unchanged verified set starts nothing new');
  reply(recovered, { profiles });
  assert.ok(phone.profileApps);
});

test('a deferred first request keeps its frame gate while availability completes', async () => {
  const { current, phone, requests, info, frameReady } = fixture();
  attachBridge(phone, current);
  info(caps);
  assert.equal(requests.length, 0);
  await flush();
  assert.equal(requests.length, 0, 'access completion does not send past Apps Ready');
  frameReady();
  const request = requests.at(-1);
  assert.equal(request.profileWindows, 1);
  assert.deepEqual(request.profileAccess, [{ key: '12', kind: 'managed' }]);
});

test('a live catalog is rechecked and retired when a separate lock appears', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { current, phone, requests, info, reply, frameReady } = fixture();
  const bridge = attachBridge(phone, current);
  info(caps);
  frameReady();
  await flush();
  reply(requests.at(-1), { profiles });
  const inventory = phone.profileApps;
  assert.ok(phone.profileLive(inventory));
  bridge.replies[COMMANDS.trust] = trust(10, 1);
  t.mock.timers.tick(30000);
  await flush();
  assert.equal(phone.profileApps, null);
  assert.equal(phone.profileLive(inventory), false);
});

test('unrenewed evidence expires even when a check never answers', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { current, phone, requests, info, reply, frameReady } = fixture();
  const bridge = attachBridge(phone, current);
  info(caps);
  frameReady();
  await flush();
  reply(requests.at(-1), { profiles });
  assert.ok(phone.profileApps);
  bridge.hang = true;
  t.mock.timers.tick(30000); // the bounded check starts and never answers
  await flush();
  t.mock.timers.tick(60001); // the hard expiry retires the evidence anyway
  await flush();
  assert.equal(phone.profileApps, null);
});

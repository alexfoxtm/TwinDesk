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
const profiles = [{ key: '12', kind: 'clone', state: 'ready', apps: [{ id: pkg, name: 'Work Chat', comp: `${pkg}/.Main` }] }];
const personal = [{ id: pkg, name: 'Personal Chat' }];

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

test('Direct accepts only the paired, requested snapshot and resolves the exact ready app', () => {
  const { current, phone, requests, info, reply, frameReady } = fixture();
  info(caps);
  assert.equal(requests.length, 0, 'profile negotiation preserves the initial frame gate');
  frameReady();
  const request = requests.at(-1);
  assert.ok(request, 'the authenticated capability starts a profile inventory request');
  assert.equal(request.profileWindows, 1);
  assert.equal(request.profileRevision, firstRevision);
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

test('off, unsupported and retired routes cannot restore an old profile snapshot', () => {
  const { server, current, phone, requests, info, reply, frameReady } = fixture();
  info(caps, current, { readyState: 1 });
  assert.equal(requests.length, 0);
  info({ ...caps, sdk: 34 });
  assert.equal(requests.length, 0);
  info({ ...caps, profileRevision: 'not-a-revision' });
  info(caps);
  frameReady();
  const oldRequest = requests.at(-1);
  assert.ok(oldRequest, 'only the eligible capability starts the request');
  reply(oldRequest, { profiles });
  const inventory = phone.profileApps;
  const ident = makeIdent({ device: current.deviceId, pair: current.appsPair, profile: '12', pkg });
  info({ sdk: 35, caps: [] });
  assert.equal(phone.profileApps, null);
  assert.equal(requests.at(-1).profileWindows, undefined);
  reply(requests.at(-1), { profiles });
  assert.equal(phone.profileApps, null, 'an unrequested profile catalog is ignored');
  info({ ...caps, profileRevision: nextRevision });
  const freshRequest = requests.at(-1);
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
  const app = profiles[0].apps[0];
  const rows = [{ ...profiles[0], kind: 'managed' }];
  info(caps);
  frameReady();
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
  const fresh = requests.at(-1);
  assert.equal(fresh.profileRevision, nextRevision);
  reply(fresh, { profiles: rows, profileRevision: firstRevision });
  assert.equal(phone.profileApps, null, 'even the new request ID cannot publish the old revision');
  phone.captureAppsRefresh()();
  reply(requests.at(-1), { profiles: rows });
  assert.equal(phone.profileApp(phone.profileApps, ident, { kind: 'managed', comp: app.comp }).comp, app.comp);
  assert.equal(await startAppAs({ preflight, displayId: 7 }), 'stale');
  assert.equal(calls.length, 4, 'the retired preflight cannot issue another shell command');
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('the request carries both markers and the verified filter; losing the route retires the exact catalog', async () => {
  const { current, phone, requests, info, reply, frameReady } = fixture();
  let lives = true;
  const shellCalls = [];
  const shell = async (_serial, command, { timeout }) => {
    shellCalls.push(command);
    assert.equal(timeout, 5000);
    const out = { [COMMANDS.current]: '0', [COMMANDS.users]: users(work), [COMMANDS.trust]: trust() }[command];
    return out === undefined ? { code: 99, out: '' } : { code: 0, out };
  };
  const bridge = Object.assign(new EventEmitter(), {
    state: 'ready', serial: 'fixture-serial', _epoch: 1,
    captureProfileRoute: (peer) => peer === current && lives
      ? { adb: { shell }, serial: 'fixture-serial', live: () => lives } : null,
  });
  phone.bridge = bridge;
  info(caps);
  frameReady();
  await tick();
  const request = requests.at(-1);
  assert.equal(request.profiles, true);
  assert.equal(request.profileWindows, 1);
  assert.equal(request.profileRevision, firstRevision);
  assert.deepEqual(request.profileAccess, [{ key: '12', kind: 'managed' }]);
  assert.deepEqual(shellCalls, [COMMANDS.current, COMMANDS.users, COMMANDS.trust]);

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

  // A fresh catalog, then the bound route goes away: the active exposure is retired.
  phone.captureAppsRefresh()();
  reply(requests.at(-1), { profiles });
  assert.ok(phone.profileApps);
  lives = false;
  bridge._epoch = 2;
  bridge.emit('change');
  await tick();
  assert.equal(phone.profileApps, null);
  assert.equal(phone.profileAccess, null);

  // The same verified list again changes nothing and starts no new request.
  lives = true;
  bridge._epoch = 3;
  bridge.emit('change');
  await tick();
  const count = requests.length;
  bridge._epoch = 4;
  bridge.emit('change');
  await tick();
  assert.equal(requests.length, count, 'an unchanged filter does not loop');
});

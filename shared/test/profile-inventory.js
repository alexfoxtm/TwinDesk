// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run from the repo root: node shared/test/profile-inventory.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { Phone } = require('../../mac/phone.js');
const { makeIdent } = require('../app-window-ident.js');
const { OS, T } = require('../protocol.js');

const pkg = 'fixture.chat';
const caps = { sdk: 35, caps: ['apps.profiles'] };
const profiles = [{ key: '12', kind: 'clone', state: 'ready', apps: [{ id: pkg, comp: `${pkg}/.Main` }] }];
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
    { requestId: request.requestId, apps: personal, version: 'a'.repeat(64), ...extra }, ctx, source);
  server.emit('client', current);
  return { server, current, phone, requests, info, reply };
}

test('Direct accepts only the paired, requested snapshot and resolves the exact ready app', () => {
  const { current, phone, requests, info, reply } = fixture();
  info(caps);
  const request = requests.at(-1);
  assert.ok(request, 'the authenticated capability starts a profile inventory request');
  assert.equal(request.profiles, true);
  assert.equal(request.version, undefined);
  reply(request, { profiles });
  const inventory = phone.profileApps;
  const ident = makeIdent({ device: current.deviceId, pair: current.appsPair, profile: '12', pkg });
  assert.equal(phone.profileApp(inventory, ident).comp, `${pkg}/.Main`);
  assert.ok(Object.isFrozen(inventory.profiles[0].apps[0]));
  assert.equal(phone.profileApp(inventory, { ...ident, profile: '13' }), null);
  assert.equal(phone.profileApp(inventory, { ...ident, pair: 'other' }), null);
  assert.deepEqual(phone.assetsView().apps.map(({ name }) => name), ['Personal Chat']);
  assert.equal(Object.hasOwn(phone.assetsView(), 'profileApps'), false);
});

test('off, unsupported and retired routes cannot restore an old profile snapshot', () => {
  const { server, current, phone, requests, info, reply } = fixture();
  info(caps, current, { readyState: 1 });
  assert.equal(requests.length, 0);
  info({ ...caps, sdk: 34 });
  assert.equal(requests.length, 0);
  info(caps);
  const oldRequest = requests.at(-1);
  assert.ok(oldRequest, 'only the eligible capability starts the request');
  reply(oldRequest, { profiles });
  const inventory = phone.profileApps;
  const ident = makeIdent({ device: current.deviceId, pair: current.appsPair, profile: '12', pkg });
  info({ sdk: 35, caps: [] });
  assert.equal(phone.profileApps, null);
  assert.equal(requests.at(-1).profiles, undefined);
  reply(requests.at(-1), { profiles });
  assert.equal(phone.profileApps, null, 'an unrequested profile catalog is ignored');
  info(caps);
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
  assert.equal(mesh.requests.at(-1).profiles, undefined);
  mesh.reply(mesh.requests.at(-1), { profiles });
  assert.equal(mesh.phone.profileApps, null);
});

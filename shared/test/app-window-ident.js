// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: node shared/test/app-window-ident.js
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { makeIdent, identKey, sameIdent, identLive, stubId, acceptApps, acceptProfiles, acceptProfileAccess, accessCovers, findProfileApp } = require('../app-window-ident');

const fields = { device: 'fixture-phone', pair: 'fixture-pair', profile: '12', pkg: 'com.app' };
const current = { os: 'android', deviceId: fields.device, appsPair: fields.pair, authed: true };
const row = { id: fields.pkg, name: 'A'.repeat(101), comp: 'com.app/.Launcher' };
const profile = { key: fields.profile, kind: 'managed', state: 'ready', apps: [row] };

test('frozen app identities distinguish profiles, devices, and pairing lifetimes', () => {
  const work = makeIdent(fields);
  const personal = makeIdent({ ...fields, profile: undefined });
  assert.deepEqual(work, fields);
  assert.ok(Object.isFrozen(work));
  assert.notEqual(identKey(work), identKey(personal));
  assert.equal(stubId(personal), 'phone:com.app');
  assert.equal(stubId(work), 'phone:com.app#12');
  assert.equal(sameIdent(work, makeIdent(fields)), true);
  assert.equal(sameIdent(work, makeIdent({ ...fields, device: 'other-phone' })), false);
  assert.equal(sameIdent(work, makeIdent({ ...fields, pair: 'new-pair' })), false);
  assert.equal(identLive(work, { ...current }), true);
  assert.equal(identLive(makeIdent({ ...fields, profile: null, pair: null }), { ...current, appsPair: undefined }), true);

  const extras = Array.from({ length: 2001 }, (_, index) => ({ id: `com.app${index}`, name: `App ${index}`, comp: `com.app${index}/.Main` }));
  const profiles = acceptProfiles([{ ...profile, apps: [row, ...extras] }, ...Array.from({ length: 8 },
    (_, index) => ({ ...profile, key: String(21 + index), state: 'paused' }))]);
  assert.equal(profiles.length, 8);
  assert.equal(profiles[0].apps.length, 2000);
  assert.equal(profiles[1].apps.length, 0);
  const inv = { device: fields.device, pair: fields.pair, profiles };
  assert.deepEqual(findProfileApp(inv, work), { ...row, name: 'A'.repeat(100), icon: '' });
});

test('malformed inventory, stale identities, and ineligible rows grant no profile app', () => {
  for (const profile of ['12; reboot', '-3', '010', '1e3', '0', '', '12345678901', '12\n', 12]) {
    assert.equal(makeIdent({ ...fields, profile }), null, String(profile));
  }
  for (const pkg of ['a', 'com..x', 'com.a/b', 'com.a#10', 'com.app\n']) assert.equal(makeIdent({ ...fields, pkg }), null);
  assert.equal(makeIdent({ ...fields, pair: null }), null);
  assert.equal(makeIdent({ ...fields, device: 'fixture\0phone' }), null);
  const work = makeIdent(fields);
  for (const changes of [{ released: true }, { authed: false }, { os: 'ios' }, { deviceId: 'other' }, { appsPair: 'new' }]) {
    assert.equal(identLive(work, { ...current, ...changes }), false);
  }
  const profiles = acceptProfiles([
    profile, { ...profile, key: '13', kind: 'private' }, { ...profile, key: '14', kind: 'unknown' },
    { ...profile, key: '15', state: 'unknown' }, { ...profile, key: '16' }, { key: '16' },
    { ...profile, key: '17', state: 'paused' },
    { ...profile, key: '18', apps: [{ ...row, comp: 'com.other/.Launcher' }] },
    { ...profile, key: '19', apps: [row, { ...row, comp: 'com.app/.Other' }] },
    { ...profile, key: '20', apps: [{ ...row, icon: 'data:image/png;base64,<script>' }] },
  ]);
  assert.deepEqual(profiles.map(({ key, apps }) => [key, apps.length]), [['12', 1], ['17', 0], ['18', 0], ['19', 0], ['20', 1]]);
  assert.equal(profiles[4].apps[0].icon, '');
  const inv = { device: fields.device, pair: fields.pair, profiles };
  for (const changes of [{ device: 'other' }, { pair: 'new' }, { profile: '95' }, { profile: '17' }, { pkg: 'com.other' }]) {
    assert.equal(findProfileApp(inv, makeIdent({ ...fields, ...changes })), null);
  }
});

test('an unnamed profile row is stripped rather than named by its package', () => {
  const profiles = acceptProfiles([
    { ...profile, key: '12', apps: [{ ...row, name: '' }, { ...row, id: 'com.named', name: 'Named', comp: 'com.named/.Main' },
      { ...row, id: 'com.fallback', name: 'com.fallback', comp: 'com.fallback/.Main' }] },
    { ...profile, key: '13', apps: [{ ...row, name: undefined }] },
  ]);
  assert.deepEqual(profiles.map(({ key, apps }) => [key, apps.map(({ id }) => id)]), [['12', ['com.named']], ['13', []]]);
  // The personal inventory keeps its package fallback.
  assert.equal(acceptApps([{ id: 'com.app', name: '', comp: 'com.app/.Main' }])[0].name, 'com.app');
  assert.equal(acceptApps([{ id: 'com.app', name: 'com.app', comp: 'com.app/.Main' }])[0].name, 'com.app');
});

test('the availability filter is normalized, cannot duplicate a serial and covers only listed rows', () => {
  assert.deepEqual(acceptProfileAccess([{ key: '12', kind: 'managed' }, { key: '95', kind: 'clone' }]),
    [{ key: '12', kind: 'managed' }, { key: '95', kind: 'clone' }]);
  assert.deepEqual(acceptProfileAccess([{ key: '12', kind: 'managed' }, { key: '12', kind: 'managed' }]),
    [{ key: '12', kind: 'managed' }]);
  assert.deepEqual(acceptProfileAccess([{ key: '12', kind: 'managed' }, { key: '12', kind: 'clone' }]), []);
  assert.deepEqual(acceptProfileAccess([{ key: '012', kind: 'managed' }, { key: '0', kind: 'managed' },
    { key: '12', kind: 'private' }, { key: 12, kind: 'managed' }]), []);
  assert.equal(accessCovers(null, [{ key: '12', kind: 'managed', apps: [row] }]), false);
  assert.equal(accessCovers(acceptProfileAccess([{ key: '12', kind: 'managed' }]), [{ key: '12', kind: 'managed', apps: [row] }]), true);
  assert.equal(accessCovers(acceptProfileAccess([{ key: '12', kind: 'clone' }]), [{ key: '12', kind: 'managed', apps: [row] }]), false);
  assert.equal(accessCovers(acceptProfileAccess([{ key: '12', kind: 'managed' }]), [{ key: '12', kind: 'managed', apps: [] }]), true);
});

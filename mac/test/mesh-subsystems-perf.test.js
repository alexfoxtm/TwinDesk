// TwinDesk — GPL-3.0, see LICENSE.
// Run with: node mac/test/mesh-subsystems-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const LayoutSync = require('../mesh/layout-sync.js');
const { Notifs } = require('../mesh/notifs.js');

test('one display snapshot per editor refresh, with live remote blocks and fresh drop targets', () => {
  let reads = 0, width = 1920, offline = false;
  const peers = ['B', 'C'];
  const screen = { id: '1', x: 0, y: 0, w: 1920, h: 1080 };
  const sync = new LayoutSync({
    selfId: 'A', bus: { on() {}, onPeer() {} }, storage: { get: () => null },
    knownIds: () => peers, online: (id) => id !== 'C' || !offline,
    myDisplays: () => { reads++; return [{ ...screen, w: width }]; },
    displaysStorage: { get: () => ({ B: [screen], C: [screen] }) },
  });
  const first = sync.state();
  assert.equal(reads, 1);
  assert.deepEqual(first.map.blocked, []);
  first.targets.A.length = 0;
  width = 1440;
  offline = true;
  const next = sync.state();
  assert.equal(reads, 2);
  assert.deepEqual(next.targets.A, ['1,-1', '2,-1', '3,0', '1,1', '2,1']);
  assert.deepEqual(next.map.blocked, [{ side: 'right', from: 0, to: 1080, at: 3360, dev: 'C', by: 'B' }]);
  peers.pop(); // same stored revision, different grid
  const last = sync.state();
  assert.deepEqual(last.targets.A, ['1,-1', '2,0', '1,1']);
  assert.deepEqual(last.map.blocked, []);
});

test('notification refreshes isolate rows and follow renames, equal names and per-peer hides', () => {
  const fromApps = {};
  const n = Object.assign(Object.create(Notifs.prototype), {
    getSettings: () => ({ notifs: { fromApps } }), bus: { connectedIds: () => [] },
    apps: new Map(), echoes: [], guard: { repeat: () => false },
    nativePermission: {}, otp: {}, otpShortcut: {},
  });
  n._local({ app: 'local', appName: 'First' });
  n._seen('A', { app: 'mail', appName: 'Mail' });
  n._seen('A', { app: 'news', appName: 'Mail' });
  const first = n.view;
  first.apps.pop();
  first.appsFrom.A[0].name = 'edited';
  assert.equal(n.view.apps[0].appName, 'First');
  assert.equal(n.view.appsFrom.A[0].name, 'Mail');
  n._local({ app: 'local', appName: 'Second' });
  n._seen('A', { app: 'mail', appName: 'Mail' });
  assert.equal(n.view.apps[0].appName, 'Second');
  assert.deepEqual(n.view.appsFrom.A.map((a) => a.app), ['news', 'mail']);
  fromApps.A = { mail: 'Old', extra: 'Extra' };
  n._seen('A', { app: 'mail', appName: 'Inbox' });
  assert.deepEqual(n.view.appsFrom.A, [
    { app: 'extra', name: 'Extra', hidden: true },
    { app: 'mail', name: 'Inbox', hidden: true },
    { app: 'news', name: 'Mail', hidden: false },
  ]);
  delete fromApps.A;
  assert.deepEqual(n.view.appsFrom.A, [
    { app: 'mail', name: 'Inbox', hidden: false },
    { app: 'news', name: 'Mail', hidden: false },
  ]);
});

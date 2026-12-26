// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const P = require('../../../shared/protocol');
const { Kvm } = require('../kvm');
const { StreamSet } = require('../streams');

test('portal passes each read one fresh display map and only retain unchanged offline rules', () => {
  const display = { id: '1', x: 0, y: 0, w: 1440, h: 900 };
  const source = { display: '1', side: 'right', from: 0, to: 1 };
  const rule = { id: 'edge', source, target: { ...source, side: 'left' }, modifiers: [], key: '' };
  const settings = { kvm: { mouse: true, driveOther: true, portalsOn: true, portalsByPeer: { a: [rule] } } };
  const sessions = new Map(['a', 'b', 'phone'].map(id => [id, {
    connected: true, peerOs: id === 'phone' ? P.OS.IOS : P.OS.MAC,
  }]));
  let reads = 0;
  const displays = { me: [display], a: [display] };
  const kvm = Object.assign(Object.create(Kvm.prototype), {
    mode: 'home', helperPortalVersion: 3, getSettings: () => settings,
    hub: { sessions, bus: { connectedIds: () => [...sessions.keys()] } },
    layoutSync: { selfId: 'me', allDisplays() { reads++; return { ...displays }; } },
  });
  const view = kvm.portalView();
  assert.equal(reads, 1);
  assert.deepEqual(view.peers.map(p => [p.id, p.displays, p.rules]), [['a', [display], [rule]], ['b', [], []]]);
  assert.deepEqual(kvm._portalList(), [{ ...rule, id: '0-edge' }]);
  assert.equal(reads, 2);
  delete displays.a;
  assert.deepEqual(kvm._portalList(), []);
  assert.equal(reads, 3);
  assert.equal(kvm.setPortals([rule], 'a'), true);
  assert.equal(reads, 4);
  assert.equal(kvm.setPortals([{ ...rule, key: 'KeyA' }], 'a'), false);
  assert.deepEqual(settings.kvm.portalsByPeer.a, [rule]);
});

test('extra screens are fresh per target and keep mirror channel order and stream identity', () => {
  const set = Object.assign(Object.create(StreamSet.prototype), { extras: new Map() });
  const first = { choice: { mode: 'mirror', displayId: 7 } };
  const second = { choice: { mode: 'mirror', displayId: 8 } };
  assert.deepEqual(set.extrasOf('a'), []);
  set.extras.set('a', new Map([[3, first], [2, { choice: null }], [1, second]]));
  const rows = set.extrasOf('a');
  assert.deepEqual(rows.map(r => r.ch), [3, 1]);
  assert.equal(rows[0].stream, first);
  assert.equal(rows[0].choice, first.choice);
  first.choice = { mode: 'none' };
  assert.deepEqual(set.extrasOf('a'), [{ ch: 1, choice: second.choice, stream: second }]);
  assert.deepEqual(set.extrasOf('b'), []);
});

// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInContext } = require('node:vm');
const { makeContext, REPO, STATE } = require('../../../shared/test/mac-window-refresh');

function connection() {
  const calls = [];
  const record = (action) => (id) => calls.push([action, id]);
  const { context, counters } = makeContext({
    pairWith: record('pair'), forgetPeer: record('forgetPeer'), wakePeer: record('wake'), forget: record('forget'),
  });
  for (const file of ['shared/lang/en.js', 'shared/i18n.js', 'mac/i18n.js', 'shared/protocol.js',
    'mac/control.js', 'shared/ui-kinds.js', 'shared/ui-look.js', 'shared/ui-adb.js', 'shared/ui-hub.js', 'mac/mesh/ui-overview.js']) {
    runInContext(readFileSync(join(REPO, file), 'utf8'), context, { filename: file });
  }
  const { UI, document } = context;
  UI.selectMeshPeer = record('use');
  const render = UI.tabs.find((tab) => tab.id === 'connection').build(document.body);
  const push = (s) => {
    UI.state = structuredClone(s);
    render(UI.state);
    return document.body.querySelectorAll('.row.with-ico');
  };
  return { push, calls, counters, UI };
}

test('live hints keep the same controls, including separate host and guest ages', () => {
  const { push, calls, counters, UI } = connection();
  const now = Date.now();
  const s = structuredClone(STATE);
  s.peers = [{ id: 'a', name: 'Mac', connected: true, rtt: 5 }];
  s.found = [{ id: 'b', name: 'Air', os: 'mac', address: '192.0.2.1' }];
  s.paired = [{ id: 'c', name: 'Book', lastSeen: now }];
  s.guest.hosts = [{ id: 'c', name: 'Host', lastSeen: now }];
  s.wake.peers.c = {};
  const rows = push(s);
  s.peers[0].rtt = 42;
  s.peers[0].direct = ['b'];
  s.found[0].address = '192.0.2.9';
  s.paired[0].lastSeen = now - 120000;
  s.guest.hosts[0].lastSeen = now - 180000;
  s.wake.last = { id: 'c', at: now };
  counters.on = true;
  const next = push(s);
  assert.equal(counters.created, 0);
  assert.equal(counters.removed, 0);
  next.forEach((row, i) => assert.ok(row === rows[i]));
  assert.deepEqual(next.map((r) => r.hint.textContent),
    ['192.0.2.9', '42 ms, 1 direct link', 'Last seen 2 min ago', 'Last seen 3 min ago']);
  assert.equal(rows[2].querySelector('button').textContent, 'Waking…');
  for (const row of rows.slice(0, 3)) for (const b of row.querySelectorAll('button')) b.onclick();
  assert.deepEqual(calls, [['pair', 'b'], ['use', 'a'], ['forgetPeer', 'a'], ['wake', 'c'], ['forget', 'c']]);
  UI.state.peers[0].rtt = 9;
  UI.paintRtt(UI.state);
  assert.equal(rows[1].hint.textContent, '9 ms, 1 direct link');
  s.wake.last = null;
  push(s);
  assert.equal(rows[2].querySelector('button').textContent, 'Wake');
  assert.equal(rows[1].hint.textContent, '42 ms, 1 direct link');
});

test('changed owners, routes and available actions invalidate the corresponding controls', () => {
  const { push, calls } = connection();
  const s = structuredClone(STATE);
  const device = { id: 'old', name: '{me}', os: 'mac' };
  s.peers = s.paired = s.found = [device];
  push(s);
  const next = { ...device, id: 'new' };
  s.peers = s.paired = s.found = [next];
  const rows = push(s);
  for (const r of rows) for (const b of r.querySelectorAll('button')) b.onclick();
  assert.deepEqual(calls, [['pair', 'new'], ['forgetPeer', 'new'], ['pair', 'new'], ['forget', 'new']]);
  s.peers = [{ ...next, state: 'via', via: ['Bridge'], tv: true }];
  s.paired = [];
  s.found = [{ ...next, invited: true, address: '192.0.2.8' }];
  const [near, peer] = push(s);
  assert.equal(near.label.textContent, '{me}');
  assert.equal(near.hint.textContent, '192.0.2.8, wants to connect');
  assert.equal(near.querySelector('button.primary').textContent, 'Pair');
  assert.equal(peer.querySelector('.os-ico').getAttribute('aria-label'), 'TV');
  assert.equal(peer.querySelector('button'), null);
  assert.equal(peer.querySelector('.pill').textContent, 'via Bridge');
});

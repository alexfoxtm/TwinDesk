// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Pool } = require('../mesh.js');
const { codexSession } = require('../deck-agents.js');
const { entryPoint, usableSource, usableTarget } = require('../cursor-portals.js');

test('a legacy recipient before a Mesh recipient gets the same redacted notification without stamps', () => {
  const sent = [];
  const peers = ['sender', 'direct', 'legacy', 'next'].map((id) => ({
    id, mesh: id !== 'legacy', send(m) { sent.push([id, m]); return true; },
  }));
  const pool = new Pool({ selfId: 'here', peers: () => peers });
  const plain = { t: 'notif', id: 'n', title: 'Update' };
  const stamps = { o: 'sender', s: 1, d: ['here', 'direct'], h: 0 };
  const incoming = Object.freeze({ ...plain, ...stamps, messagePeer: 'local', messageAt: 1, messagePhone: 'phone', replyVersion: 'v' });
  assert.equal(pool.receive('sender', incoming).msg, incoming);
  assert.deepEqual(sent, [['legacy', plain], ['next', { ...plain, ...stamps, h: 1 }]]);
});

test('escaped Codex event types still update the project and state among unrelated records', () => {
  const session = codexSession([], [
    '{"type":"turn_\\u0063ontext","payload":{"cwd":"/work/fixture"}}',
    '{"type":"event_\\u006dsg","payload":{"type":"task_complete"}}',
    '{"type":"response_item","payload":{"type":"task_started"}}',
  ], Date.now());
  assert.equal(session.project, 'fixture');
  assert.equal(session.state, 'waiting');
});

test('a held shortcut never makes an invalid display usable at either end of a portal', () => {
  const edge = { display: 'a', side: 'left', from: 0, to: 1 };
  const rule = { source: edge, modifiers: ['Alt'] };
  const display = { id: 'a', x: -4, y: 0, w: 4, h: 4 };
  assert.deepEqual(entryPoint([display], edge, 0), { x: -2, y: 2 });
  for (const bad of [{ x: NaN }, { y: Infinity }, { w: 3 }, { h: '4' }]) {
    const displays = [{ ...display, ...bad }, display];
    assert.equal(entryPoint(displays, edge, 0), null);
    assert.equal(usableSource(displays, rule), false);
    assert.equal(usableTarget(displays, edge), false);
  }
});

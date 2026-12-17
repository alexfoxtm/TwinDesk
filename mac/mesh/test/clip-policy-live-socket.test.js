// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// A clip.policy that arrives on a replaced socket changes nothing (#28): the mesh entry, the
// pictures policy, the away queue and the view all stay as they were. A policy with no carried
// socket (inject, an in-process caller) still runs as before. No main.js, no real links.
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../../../shared/protocol.js');
const { Clip } = require('../clipboard.js');
const { runTests } = require('./lib/run.js');

// A Clip over one peer, with the bus, the mesh entry and the clipboard faked. live: the peer's
// live reply socket (null: none). policy(m, from, source, ws) is the bus message as delivered.
function makeClip({ live = 'live-socket' } = {}) {
  const bus = new EventEmitter();
  bus.sent = [];
  bus.send = (id, msg) => {
    bus.sent.push([id, msg]);
    return true;
  };
  bus.connectedIds = () => ['peer'];
  bus.selectedId = () => 'peer';
  bus.replySocket = (id) => (id === 'peer' ? live : null);
  bus.onPeer = () => {};

  const entries = new Map([['peer', { id: 'peer', name: 'Peer', pool: true, mesh: {}, send: () => true }]]);
  const mesh = { selfId: 'self', peers: () => [...entries.values()], get: (id) => entries.get(id) };
  const settings = {
    clipboard: {
      enabled: true, send: true, receive: true, mode: 'instant', skipConcealed: true,
      maxKB: 256, historySize: 20, images: false, skipApps: [],
    },
  };
  const clipboard = {
    text: '',
    readText() { return this.text; },
    writeText(text) { this.text = String(text); },
  };
  const session = (id) => (id === 'peer' ? { outbound: () => live, connected: true } : null);

  const clip = new Clip({ bus, mesh, getSettings: () => settings, clipboard, session });
  const calls = { images: [], away: [], changed: 0 };
  clip.images.policy = (m, id) => calls.images.push([m, id]);
  clip.away.policy = (id, m) => calls.away.push([id, m]);
  clip.on('change', () => { calls.changed++; });

  const policy = (m, from = 'peer', source, ws) => bus.emit(P.T.CLIP_POLICY, m, from, source, ws);
  return { clip, bus, entries, calls, policy };
}

const POLICY = { accept: false, images: true, queue: true };

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('a carried socket that was replaced changes nothing', () => {
  const { entries, calls, policy } = makeClip({ live: 'new-socket' });
  const lines = [];
  const log = console.log;
  console.log = (...a) => lines.push(a.join(' '));
  try {
    policy(POLICY, 'peer', 'old-socket', 'old-socket');
  } finally {
    console.log = log;
  }
  assert.deepStrictEqual(lines, [], 'nothing is logged for a replaced socket');
  assert.strictEqual(entries.get('peer').pool, true, 'the mesh entry keeps its pool');
  assert.deepStrictEqual(calls.images, [], 'the pictures policy is not written');
  assert.deepStrictEqual(calls.away, [], 'the away queue is not told');
  assert.strictEqual(calls.changed, 0, 'the view does not change');
});

test('a carried socket with no live socket is dropped too', () => {
  const { entries, calls, policy } = makeClip({ live: null });
  policy(POLICY, 'peer', 'old-socket', 'old-socket');
  assert.strictEqual(entries.get('peer').pool, true, 'the mesh entry keeps its pool');
  assert.deepStrictEqual(calls.images, [], 'the pictures policy is not written');
  assert.deepStrictEqual(calls.away, [], 'the away queue is not told');
  assert.strictEqual(calls.changed, 0, 'the view does not change');
});

test('the source is the carried socket when no ws is given', () => {
  const { entries, calls, policy } = makeClip({ live: 'new-socket' });
  policy(POLICY, 'peer', 'old-socket');
  assert.strictEqual(entries.get('peer').pool, true, 'the mesh entry keeps its pool');
  assert.deepStrictEqual(calls.images, [], 'the pictures policy is not written');
  assert.strictEqual(calls.changed, 0, 'the view does not change');
});

test('the live socket\'s policy is applied', () => {
  const { entries, calls, policy } = makeClip({ live: 'new-socket' });
  policy(POLICY, 'peer', 'new-socket', 'new-socket');
  assert.strictEqual(entries.get('peer').pool, false, 'the mesh entry takes the policy');
  assert.deepStrictEqual(calls.images, [[POLICY, 'peer']], 'the pictures policy is written');
  assert.deepStrictEqual(calls.away, [['peer', POLICY]], 'the away queue is told');
  assert.strictEqual(calls.changed, 1, 'the view changes once');
});

test('a missing socket runs the previous body', () => {
  const { entries, calls, policy } = makeClip();
  policy(POLICY, 'peer');
  assert.strictEqual(entries.get('peer').pool, false, 'the mesh entry takes the policy');
  assert.deepStrictEqual(calls.images, [[POLICY, 'peer']], 'the pictures policy is written');
  assert.deepStrictEqual(calls.away, [], 'the away queue is not told without a socket');
  assert.strictEqual(calls.changed, 1, 'the view changes once');
});

test('a null socket runs the previous body', () => {
  const { entries, calls, policy } = makeClip();
  policy(POLICY, 'peer', null, null);
  assert.strictEqual(entries.get('peer').pool, false, 'the mesh entry takes the policy');
  assert.deepStrictEqual(calls.images, [[POLICY, 'peer']], 'the pictures policy is written');
  assert.deepStrictEqual(calls.away, [], 'the away queue is not told without a socket');
  assert.strictEqual(calls.changed, 1, 'the view changes once');
});

runTests(tests);

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tests for the socket guard on MeshView's mesh.dev, mesh.ask and mesh.do bus listeners
// (shared/mesh-view.js): a carried ws must be the session's live outbound socket.
// Run with: node shared/test/mesh-view-socket.test.js
'use strict';

const assert = require('assert');
const { MeshView } = require('../mesh-view.js');

const OPEN = 1;

// A fake hub bus, one session (peer1) and a MeshView over them. outboundLive: whether that
// session's outbound() returns the open socket or null. phone: whether peer1 counts as a phone.
function setup({ outboundLive = true, phone = false } = {}) {
  const handlers = new Map();
  const peerHandlers = new Map();
  const sent = [];
  const bus = {
    on: (type, fn) => {
      if (!handlers.has(type)) handlers.set(type, []);
      handlers.get(type).push(fn);
    },
    onPeer: (event, fn) => {
      if (!peerHandlers.has(event)) peerHandlers.set(event, []);
      peerHandlers.get(event).push(fn);
    },
    send: (id, msg) => { sent.push({ id, msg }); return true; },
  };
  const socket = { readyState: OPEN };
  const stale = { readyState: OPEN }; // another open socket, not this session's outbound
  const session = { outbound: () => (outboundLive ? socket : null) };
  const sessions = new Map([['peer1', session]]);
  const phones = new Set(phone ? ['peer1'] : []);
  const mesh = { peers: () => [] };
  const view = new MeshView({
    bus, mesh, selfId: 'me', name: () => 'Me', os: 'mac',
    sessions,
    isPhone: (id) => phones.has(id),
    devices: () => [],
    battery: () => null,
  });
  const emit = (type, msg, from, ws) => {
    for (const fn of handlers.get(type) || []) fn(msg, from, undefined, ws);
  };
  return { view, emit, sent, socket, stale };
}

const devMsg = () => ({ t: 'mesh.dev', o: 'origin1', s: 1, batt: { level: 50, charging: true } });
const doneOf = (h) => h.sent.filter((x) => x.msg.t === 'mesh.done');

// mesh.dev: handled means the battery from origin1 was recorded.
{
  const h = setup();
  h.emit('mesh.dev', devMsg(), 'peer1', h.socket);
  assert.ok(h.view.batts.has('origin1'), 'mesh.dev on the live socket is handled');
}
{
  const h = setup();
  h.emit('mesh.dev', devMsg(), 'peer1');
  assert.ok(h.view.batts.has('origin1'), 'mesh.dev without a carried socket still runs');
}
{
  const h = setup();
  h.emit('mesh.dev', devMsg(), 'peer1', h.stale);
  assert.ok(!h.view.batts.has('origin1'), 'mesh.dev on another socket is dropped');
}
{
  const h = setup({ outboundLive: false });
  h.emit('mesh.dev', devMsg(), 'peer1', h.socket);
  assert.ok(!h.view.batts.has('origin1'), 'mesh.dev is dropped when the session has no outbound socket');
}

// mesh.ask: handled means the phone got a mesh.view.
{
  const h = setup({ phone: true });
  h.emit('mesh.ask', {}, 'peer1', h.socket);
  assert.strictEqual(h.sent.length, 1, 'mesh.ask on the live socket is handled');
  assert.strictEqual(h.sent[0].id, 'peer1');
  assert.strictEqual(h.sent[0].msg.t, 'mesh.view');
}
{
  const h = setup({ phone: true });
  h.emit('mesh.ask', {}, 'peer1');
  assert.strictEqual(h.sent.length, 1, 'mesh.ask without a carried socket still runs');
}
{
  const h = setup({ phone: true });
  h.emit('mesh.ask', {}, 'peer1', h.stale);
  assert.strictEqual(h.sent.length, 0, 'mesh.ask on another socket is dropped');
}
{
  const h = setup({ phone: true, outboundLive: false });
  h.emit('mesh.ask', {}, 'peer1', h.socket);
  assert.strictEqual(h.sent.length, 0, 'mesh.ask is dropped when the session has no outbound socket');
}

// mesh.do: handled means the phone got its mesh.done reply.
{
  const h = setup({ phone: true });
  h.emit('mesh.do', { rid: 'r1' }, 'peer1', h.socket);
  assert.deepStrictEqual(doneOf(h)[0] && doneOf(h)[0].msg, { t: 'mesh.done', rid: 'r1', ok: false, why: 'off' },
    'mesh.do on the live socket is handled');
}
{
  const h = setup({ phone: true });
  h.emit('mesh.do', { rid: 'r1' }, 'peer1');
  assert.deepStrictEqual(doneOf(h)[0] && doneOf(h)[0].msg, { t: 'mesh.done', rid: 'r1', ok: false, why: 'off' },
    'a phone with no carried socket still gets mesh.done');
}
{
  const h = setup({ phone: true });
  h.emit('mesh.do', { rid: 'r1' }, 'peer1', h.stale);
  assert.strictEqual(doneOf(h).length, 0, 'a phone on another socket does not get mesh.done');
}
{
  const h = setup({ phone: true, outboundLive: false });
  h.emit('mesh.do', { rid: 'r1' }, 'peer1', h.socket);
  assert.strictEqual(doneOf(h).length, 0, 'mesh.do is dropped when the session has no outbound socket');
}

console.log('mesh-view-socket: ok');

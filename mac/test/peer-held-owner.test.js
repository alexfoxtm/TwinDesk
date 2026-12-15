// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A held file message goes only to the exact session context that held it: the same object across
// a socket promotion, never a replacement. Synthetic contexts and a stub server: no device or file.
// Run: node --test mac/test/peer-held-owner.test.js
'use strict';

process.env.TWINDESK_NO_FX2 = '1';
process.env.TWINDESK_NO_IL = '1';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { Peer } = require('../peer.js');

function fixture() {
  const server = Object.assign(new EventEmitter(), {
    current: null,
    https: { on() {} },
    tls: { key: 'k', cert: 'c' },
    sent: [],
    send(ctx, m) { this.sent.push({ ctx, m }); return true; },
  });
  const link = Object.assign(new EventEmitter(), { poke() {} });
  const peer = new Peer(server, link);
  const held = [];
  peer.hold = (m, ctx) => { held.push({ m, ctx }); return true; };
  return { server, peer, held };
}

const ctx = (name) => ({ name, authed: true, ws: { readyState: 1, OPEN: 1 } });

test('a held message is delivered only by the exact context that held it', () => {
  const { server, peer, held } = fixture();
  const A = ctx('A');
  server.current = A;
  peer.send(A, { t: 'file.offer', id: 'a' });
  assert.equal(held.length, 1);
  assert.equal(held[0].ctx, A, 'the hold carries its context');

  const B = ctx('B');
  server.current = B; // B replaced A
  assert.equal(peer.sendHeld(held[0].m, held[0].ctx), false);
  assert.deepEqual(server.sent, [], 'nothing of A goes to B');

  server.current = A; // A itself, moved to another socket
  assert.equal(peer.sendHeld(held[0].m, held[0].ctx), true);
  assert.deepEqual(server.sent.map((x) => [x.ctx, x.m.id]), [[A, 'a']]);
});

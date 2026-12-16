// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Each credential has its own pairing lifetime, and a grant always makes a new one. The receiver
// proves continuity itself in the first hello with the new credential: an optional HMAC keyed by the
// last credential it let in. A right proof moves the credential back, once; a wrong, missing or
// replayed one leaves the new lifetime. The real mac/mesh/pairing.js, memory storage, no socket.
// Run with: node mac/mesh/test/lifetime-proof.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../../../shared/protocol.js');
const { Pairing } = require('../pairing.js');

function memoryStorage() {
  const files = new Map();
  return { read: (n, d) => (files.has(n) ? JSON.parse(files.get(n)) : d), write: (n, o) => files.set(n, JSON.stringify(o)), files };
}

function host() {
  const server = new EventEmitter();
  server.clients = new Map();
  server.ok = [];
  server.failed = [];
  server.fail = (ctx, code) => server.failed.push(code);
  server.authenticate = (ctx) => server.ok.push(ctx);
  server.closeDevice = () => {};
  const pairing = new Pairing(server, { macId: 'host-1', macName: 'Host', fp: 'ab'.repeat(32) }, { storage: memoryStorage() });
  return { server, pairing };
}

const hello = (server, token, pl) => {
  const ctx = { address: '127.0.0.1' };
  server.emit('preauth', ctx, { t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: 'guest-1', name: 'Guest', os: P.OS.LINUX, token, ...(pl ? { pl } : {}) });
  return ctx;
};

const record = (pairing) => pairing.paired.find((x) => x.id === 'guest-1');
const proof = (lastHash, token, hostId = 'host-1', guestId = 'guest-1') => ({ v: 1, of: '', h: P.pairProof(lastHash, hostId, guestId, token) });

{
  const { server, pairing } = host();
  const t1 = pairing.grantFor({ id: 'guest-1', name: 'Guest', os: P.OS.LINUX }).token;
  const h1 = P.sha256Hex(t1);
  const l1 = record(pairing).lifetime;
  const t2 = pairing.grantFor({ id: 'guest-1', name: 'Guest', os: P.OS.LINUX }).token;
  const l2 = record(pairing).lifetime;
  assert.notStrictEqual(l2, l1, 'a grant always makes a new lifetime for the new credential');
  assert.deepStrictEqual(record(pairing).oldLifetimes, [l1], 'the old credential keeps the old one');
  assert.strictEqual(record(pairing).lastIn[l1], h1, 'the last credential let in is remembered for the old lifetime');

  const right = (tok = t2, base = l1, key = h1) => hello(server, tok, { v: 1, of: base, h: P.pairProof(key, 'host-1', 'guest-1', tok) });

  // Missing: the new lifetime stays.
  assert.strictEqual(hello(server, t2).pairId, l2, 'missing proof: the new lifetime');
  // Wrong: a flipped proof.
  {
    const pl = proof(h1, t2); pl.of = l1; pl.h = (pl.h[0] === 'a' ? 'b' : 'a') + pl.h.slice(1);
    assert.strictEqual(hello(server, t2, pl).pairId, l2, 'wrong proof: the new lifetime');
  }
  // Replayed for another host, or made for another credential.
  {
    const pl = proof(h1, t2); pl.of = l1;
    const otherHost = { ...pl, h: P.pairProof(h1, 'host-2', 'guest-1', t2) };
    assert.strictEqual(hello(server, t2, otherHost).pairId, l2, 'another host’s proof is refused');
    const otherCred = { ...pl, h: P.pairProof(h1, 'host-1', 'guest-1', 'ff'.repeat(32)) };
    assert.strictEqual(hello(server, t2, otherCred).pairId, l2, 'another credential’s proof is refused');
  }
  // Right: moved back, and saved.
  assert.strictEqual(right().pairId, l1, 'the right proof moves it to the old lifetime');
  assert.strictEqual(record(pairing).lifetime, l1, 'and the record says so');
}

// A grant lost on its way, then two more grants, then the proof: the old lifetime is remembered even
// though its credential is no longer among the retained hashes.
{
  const { server, pairing } = host();
  const t1 = pairing.grantFor({ id: 'guest-1', name: 'Guest', os: P.OS.LINUX }).token;
  const h1 = P.sha256Hex(t1);
  const l1 = record(pairing).lifetime;
  let last = null;
  for (let i = 0; i < 3; i++) last = pairing.grantFor({ id: 'guest-1', name: 'Guest', os: P.OS.LINUX }).token;
  assert.ok(!record(pairing).oldHashes.includes(h1), 'the first credential is no longer retained');
  assert.strictEqual(record(pairing).lastIn[l1], h1, 'its lifetime still remembers the last credential');
  const pl = { v: 1, of: l1, h: P.pairProof(h1, 'host-1', 'guest-1', last) };
  assert.strictEqual(hello(server, last, pl).pairId, l1, 'the proof still joins the old lifetime');
}

// The list is bounded where it grows, not only when it loads: many grants keep the limit, and
// never drop the live lifetime or the one a hello last let a credential in under.
{
  const { server, pairing } = host();
  const first = pairing.grantFor({ id: 'guest-1', name: 'Guest', os: P.OS.LINUX }).token;
  hello(server, first);
  for (let i = 0; i < 40; i++) pairing.grantFor({ id: 'guest-1', name: 'Guest', os: P.OS.LINUX });
  const rec = record(pairing);
  assert.ok(Object.keys(rec.lastIn).length <= 8, 'bounded while it grows, not only at load');
  assert.ok(rec.lastIn[rec.lifetime], 'the live lifetime stays');
  assert.strictEqual(rec.lastIn[rec.lastUsed], P.sha256Hex(first), 'the credential last let in stays');
}

console.log('lifetime-proof: all passed');

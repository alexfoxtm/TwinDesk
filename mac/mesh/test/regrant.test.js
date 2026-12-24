// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An introduction again for a pair that is already linked: this Mac, the host, makes a new token each
// time; the guest's earlier ones (the last two) still let it in, so a grant lost on its way doesn't lock
// it out (it said BAD_TOKEN and the guest forgot this Mac for good: 'via Ryzen9' on nitro, 2026-11-23).
// The guest side (links.addGrant keeps the new token) is in autojoin.test.js.
// Run with: node mac/mesh/test/regrant.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../../../shared/protocol.js');
const { Pairing } = require('../pairing.js');

function memoryStorage() {
  const files = new Map();
  return { read: (n, d) => (files.has(n) ? JSON.parse(files.get(n)) : d), write: (n, o) => files.set(n, JSON.stringify(o)), remove: (n) => files.delete(n) };
}

const server = new EventEmitter();
server.failed = [];
server.authed = [];
server.fail = (ctx, code) => server.failed.push(code);
server.authenticate = (ctx, who) => server.authed.push(who.deviceId);
server.closeDevice = () => {};
const pairing = new Pairing(server, { macId: 'mac-1', macName: 'Mac', fp: 'ab'.repeat(32) }, { storage: memoryStorage() });
const GUEST = 'cd'.repeat(16); // a device id: 32 lowercase hex
const hello = (token) => server.emit('preauth', {}, { t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: GUEST, name: 'Guest', os: P.OS.LINUX, token });
const grant = () => pairing.grantFor({ id: GUEST, name: 'Guest', os: P.OS.LINUX }).token;

assert.strictEqual(pairing.grantFor({ id: 'guest-1', name: 'Guest' }), null, 'a short id is not a device id');
assert.strictEqual(pairing.paired.length, 0, 'and is not stored');

const t1 = grant(), t2 = grant(), t3 = grant(), t4 = grant();
for (const t of [t2, t3, t4]) hello(t);
assert.strictEqual(server.authed.length, 3, 'the new token and the two before it');
hello(t1);
assert.deepStrictEqual(server.failed, [P.E.BAD_TOKEN], 'three grants old');
pairing.forget(GUEST);
hello(t4);
assert.strictEqual(server.failed.length, 2, 'forgotten: none of them');

// The Tailscale node of a phone paired through TwinDesk Network stays bound: without it the phone's
// kept token was refused there, and the new token could have bound any node.
const PHONE = 'ef'.repeat(16);
const NODE = 'node-1';
const phoneToken = '42'.repeat(32);
pairing.paired.push({ id: PHONE, name: 'Phone', os: P.OS.ANDROID, diagnosticOs: P.OS.ANDROID, tokenHash: P.sha256Hex(phoneToken), tailNode: NODE });
const { token: newToken } = pairing.grantFor({ id: PHONE, name: 'Phone', os: P.OS.ANDROID });
const entry = pairing.paired.find((x) => x.id === PHONE);
assert.strictEqual(entry.tailNode, NODE);
assert.strictEqual(entry.diagnosticOs, undefined, 'the introducer saw this token: it carries no diagnostic role (docs/debug.md)');
const embedded = (embeddedPeer, token) => {
  const before = server.authed.length;
  server.emit('preauth', { embeddedPeer }, { t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: PHONE, name: 'Phone', os: P.OS.ANDROID, token });
  return server.authed.length > before;
};
assert.strictEqual(embedded(NODE, phoneToken), true, 'its own node, the token it still has');
assert.strictEqual(embedded('node-2', newToken), false, 'another node with the new token');
assert.strictEqual(entry.tailNode, NODE);
pairing.grantFor({ id: GUEST, name: 'Guest', os: P.OS.LINUX });
assert.strictEqual('tailNode' in pairing.paired.find((x) => x.id === GUEST), false, 'none for a device that has none');
console.log('regrant: all passed');

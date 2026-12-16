// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A peer's device id is checked where a new one is taken: the Direct host (mac/pairing.js
// pair.start), the Mac as guest (mac/link.js pair.ok), and the Mesh guest (mac/mesh/link.js
// pair.ok). Every released app sends 32 lowercase hex or a lowercase UUID, and a pairing
// already saved under any id keeps working.
// Run: node mac/test/pairing-id.js
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { Pairing } = require('../pairing.js');
const { Link } = require('../link.js');
const store = require('../store.js');
const P = require('../../shared/protocol.js');

store.init(fs.mkdtempSync(path.join(os.tmpdir(), `twindesk-pairing-id-${process.pid}-`)));

const ctxOf = () => ({ ws: { close() {} }, address: '10.0.0.2' });
const start = (id) => ({ t: P.T.PAIR_START, v: P.PROTOCOL_VERSION, id, name: 'Peer', os: P.OS.ANDROID, commit: 'a'.repeat(64) });

function host(saved = []) {
  store.write('paired.json', saved);
  const server = new EventEmitter();
  server.failed = [];
  server.sent = [];
  server.authed = [];
  server.current = null;
  server.phoneGrace = null;
  server.phoneHolds = () => false;
  server.closeDevice = () => {};
  server.send = (ctx, m) => server.sent.push([ctx, m]);
  server.fail = (ctx, code, message) => server.failed.push({ ctx, code, message });
  server.authenticate = (ctx, who, welcome) => { ctx.authed = true; ctx.deviceId = who.deviceId; server.authed.push({ ctx, who, welcome }); };
  const pairing = new Pairing(server, { macId: crypto.randomUUID(), macName: 'Host Mac', fp: 'ab'.repeat(32) });
  return { server, pairing };
}

// ---- a new pairing: only the forms a released app sends are taken ----
const bad = [
  '', // empty
  'a'.repeat(31), 'a'.repeat(33), // odd length
  'A'.repeat(32), // uppercase was never sent
  'a'.repeat(32) + 'b', // one id as another's prefix
  'a'.repeat(32) + '\n', // a newline, as in a key comment or marker
  'a'.repeat(16) + '/../' + 'a'.repeat(11), // a path separator
  'a'.repeat(10000), // huge
  crypto.randomUUID().slice(0, 35), // a cut UUID
];
for (const id of bad) {
  const f = host();
  f.pairing._onMessage(ctxOf(), start(id));
  assert.equal(f.pairing.pending, null, `refused: ${JSON.stringify(id.slice(0, 40))}`);
  assert.equal(f.server.failed.length, 1);
  assert.equal(f.server.failed[0].code, P.E.BAD_MESSAGE);
  assert.deepEqual(store.read('paired.json', []), [], 'nothing saved');
}
for (const id of ['a'.repeat(32), crypto.randomUUID()]) {
  const f = host();
  f.pairing._onMessage(ctxOf(), start(id));
  assert.equal(f.server.failed.length, 0, `taken: ${id}`);
  assert.equal(f.pairing.pending.id, id);
  f.pairing._clear();
}

// ---- a saved pairing under an older or odd id still connects: hello does not re-check it ----
{
  const token = P.randomHex(32);
  const saved = [{ id: 'odd\nid/../kept', name: 'Old app', os: P.OS.ANDROID, tokenHash: P.sha256Hex(token), pairedAt: 1, lastSeen: 1 }];
  const f = host(saved);
  const ctx = ctxOf();
  f.pairing._onMessage(ctx, { t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: saved[0].id, token, os: P.OS.ANDROID });
  assert.equal(f.server.failed.length, 0, 'a saved id is not refused');
  assert.equal(f.server.authed.length, 1);
  assert.equal(f.server.authed[0].who.deviceId, saved[0].id);
}

// ---- the Mac as guest: the host's id in pair.ok is checked the same way ----
{
  const link = new Link({ macId: crypto.randomUUID(), macName: 'Guest Mac' });
  link.mode = 'pair';
  link.pairState = { phase: 'waiting', address: '127.0.0.1', port: 47800, name: 'Host', code: '123456', error: '' };
  link.ws = { readyState: 1, close() {}, terminate() {} };
  link._onPairOk({ token: 'f'.repeat(64), macId: 'bad\nid', macName: 'Host' });
  assert.equal(link.hosts.length, 0, 'a host id with a newline is not saved');
  assert.equal(link.pairState.phase, 'failed');
}

// ---- the mesh host: the same id form at pair.start and in a mesh introduction ----
{
  const { Pairing: MeshPairing } = require('../mesh/pairing.js');
  const server = new EventEmitter();
  server.failed = [];
  server.sent = [];
  server.current = null;
  server.send = (ctx, m) => server.sent.push([ctx, m]);
  server.fail = (ctx, code, message) => server.failed.push({ ctx, code, message });
  const data = {};
  const storage = { read: (n, f) => (n in data ? data[n] : f), write: (n, v) => { data[n] = v; }, filePath: (n) => path.join(os.tmpdir(), n) };
  const pairing = new MeshPairing(server, { macId: crypto.randomUUID(), macName: 'Host Mac', fp: 'ab'.repeat(32) }, { storage });
  pairing._onMessage(ctxOf(), start('a'.repeat(32) + '\n'));
  assert.equal(pairing.pending, null, 'mesh pair.start with a newline is refused');
  assert.equal(server.failed.length, 1);
  assert.equal(server.failed[0].code, P.E.BAD_MESSAGE);
  assert.equal(pairing.grantFor({ id: 'a'.repeat(32) + '/x', name: 'X', os: P.OS.ANDROID }), null, 'a mesh introduction with a path is refused');
  const made = pairing.grantFor({ id: 'a'.repeat(32), name: 'X', os: P.OS.ANDROID });
  assert.ok(made && made.token, 'a released form is introduced');
}

// ---- the mesh guest: pair.ok uses the same id form as the Direct guest ----
{
  const { Link: MeshLink } = require('../mesh/link.js');
  const saved = [];
  const mesh = new MeshLink({
    device: { id: crypto.randomUUID(), name: 'Guest Mac' },
    store: { load: () => null, save: (e) => { saved.push(JSON.parse(JSON.stringify(e))); }, clear() {} },
  });
  mesh.ws = { readyState: 1, send() {}, close() {}, terminate() {} };
  mesh.seenFp = 'ab'.repeat(32);
  const waiting = () => { mesh.mode = 'pair'; mesh.pairState = { phase: 'waiting', address: '127.0.0.1', port: 47800, macName: 'Host', code: '', error: '' }; };
  waiting();
  mesh._onPairOk({ token: 'f'.repeat(64), macId: 'bad\nid/../x', macName: 'Host' });
  assert.equal(saved.length, 0, 'a mesh host id with a newline or a path is not saved');
  assert.equal(mesh.mode, 'pair', 'it does not enter the session');
  assert.equal(mesh.pairState.phase, 'failed');
  waiting();
  const okId = crypto.randomUUID();
  mesh._onPairOk({ token: 'f'.repeat(64), macId: okId, macName: 'Host' });
  assert.equal(saved.length, 1, 'a lowercase UUID is saved');
  assert.equal(saved[0].macId, okId);
  assert.equal(mesh.mode, 'session');
  const odd = new MeshLink({
    device: { id: crypto.randomUUID(), name: 'Guest Mac' },
    store: { load: () => ({ macId: 'odd\nid/../kept', macName: 'Old', address: '10.0.0.2', port: 1, fp: 'ab'.repeat(32), token: 'aa'.repeat(32) }), save() {}, clear() {} },
  });
  assert.equal(odd.pairing.macId, 'odd\nid/../kept', 'a saved odd host id is still loaded; hello does not re-check it');
}

console.log('pairing id: 32 hex and UUID taken; empty, odd, uppercase, prefixed, multiline, path, huge and cut ids refused in Direct and Mesh, and in pair.ok; a saved pairing still connects');

// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// A hello waiting for the files engine is still a socket of its device: Forget closes it, and its
// deferred welcome rechecks the pairing (forgotten, or re-paired with a new token). The real Mesh
// server (mac/mesh/server.js + pairing.js) on loopback sockets, with the engine's readiness held
// by the test.
// Run with: node mac/mesh/test/pending-forget.test.js
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { test } = require('node:test');
const WebSocket = require('ws');
const { Server } = require('../server.js');
const { Pairing } = require('../pairing.js');
const P = require('../../../shared/protocol.js');
const { loadTestCert, memoryStorage, waitFor } = require('./lib/mesh.js');

function dial(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`wss://127.0.0.1:${port}`, { rejectUnauthorized: false });
    const seen = [];
    ws.on('message', (data) => { try { seen.push(JSON.parse(String(data))); } catch {} });
    ws.on('open', () => resolve({ ws, seen }));
    ws.on('error', reject);
  });
}

// The real hub, one paired device, and an engine that stays cold until release().
async function hub(t) {
  const tls = loadTestCert();
  const server = new Server({ keyPem: tls.keyPem, certPem: tls.certPem, port: 0, tick: false });
  await once(server, 'listening');
  const storage = memoryStorage();
  const pairing = new Pairing(server, { macId: crypto.randomUUID(), macName: 'Hub Mac', fp: tls.fp }, { storage });
  const deviceId = crypto.randomUUID();
  let token = P.randomHex(32);
  const save = () => {
    pairing.paired = [{ id: deviceId, name: 'Phone', os: P.OS.MAC, tokenHash: P.sha256Hex(token), pairedAt: Date.now(), lastSeen: Date.now() }];
    storage.write('paired.json', pairing.paired);
  };
  save();
  t.after(async () => {
    server.close();
    await waitFor(() => server.sockets.size === 0, 'the hub sockets to close', 5000);
  });
  let release = () => {};
  server.fx2Port = () => 4712;
  server.fx2Wait = () => new Promise((resolve) => { release = resolve; });
  return {
    server, pairing, deviceId, token: () => token,
    setToken: (v) => { token = v; }, save, release: () => release(),
  };
}

async function waitingHello(h) {
  const { ws, seen } = await dial(h.server.port);
  ws.send(JSON.stringify({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: h.deviceId, name: 'Phone', os: P.OS.MAC, token: h.token(), fx: 1, fx2: 1 }));
  await waitFor(() => [...h.server.sockets].some((ctx) => !ctx.authed && ctx.pendingId === h.deviceId && ctx.fx2Waited), 'the hello to wait for the files engine');
  assert.strictEqual(seen.length, 0, 'no welcome before the engine is ready');
  return { ws, seen };
}

test('Forget closes a Mesh hello still waiting for its welcome', async (t) => {
  const h = await hub(t);
  const { ws, seen } = await waitingHello(h);
  h.pairing.forget(h.deviceId);
  await waitFor(() => seen.some((m) => m.t === P.T.ERROR), 'the refusal before the engine is ready');
  assert.strictEqual(seen.find((m) => m.t === P.T.ERROR).code, P.E.BAD_TOKEN, 'the same code an unknown token gets');
  h.release();
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(seen.some((m) => m.t === P.T.WELCOME), false, 'the deferred welcome never commits');
  assert.strictEqual(h.server.clients.size, 0, 'no client was registered');
  ws.close();
});

test('a re-pair with a new token under the same id refuses the waiting Mesh hello', async (t) => {
  const h = await hub(t);
  const { ws, seen } = await waitingHello(h);
  h.setToken(P.randomHex(32));
  h.save();
  h.release();
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(seen.some((m) => m.t === P.T.WELCOME), false, 'no welcome after a re-pair');
  assert.strictEqual(h.server.clients.size, 0, 'no client was registered');
  ws.close();
});

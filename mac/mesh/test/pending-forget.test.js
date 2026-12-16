// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// A hello waiting for the files engine is still a socket of its device: Forget closes it, and its
// deferred welcome rechecks the pairing (forgotten, or re-paired with a new token). The real Mesh
// server (mac/mesh/server.js + pairing.js) on loopback sockets, with the engine's readiness held
// by the test.
// Run with: node mac/mesh/test/pending-forget.test.js
'use strict';

process.env.TWINDESK_NO_FX2 = '1'; // the fast-file session, not the files engine

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { test } = require('node:test');
const WebSocket = require('ws');
const { Server } = require('../server.js');
const { Pairing } = require('../pairing.js');
const { Sessions } = require('../session.js');
const MeshFx = require('../../../shared/meshfx.js');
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
  await closed(ws);
  assert.strictEqual(ws.readyState, 3, 'the socket is closed');
});

test('a re-pair with a new token under the same id refuses the waiting Mesh hello', async (t) => {
  const h = await hub(t);
  const { ws, seen } = await waitingHello(h);
  h.setToken(P.randomHex(32));
  h.save();
  h.release();
  await waitFor(() => seen.some((m) => m.t === P.T.ERROR), 'the refusal');
  assert.strictEqual(seen.find((m) => m.t === P.T.ERROR).code, P.E.BAD_TOKEN, 'the same code an unknown token gets');
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(seen.some((m) => m.t === P.T.WELCOME), false, 'no welcome after a re-pair');
  assert.strictEqual(h.server.clients.size, 0, 'no client was registered');
  await closed(ws);
  assert.strictEqual(ws.readyState, 3, 'the socket is closed');
});

const closed = (ws) => new Promise((resolve) => {
  if (ws.readyState === 3) return resolve();
  ws.on('close', resolve);
});
const resumed = (seen) => seen.some((m) => m.t === P.T.WELCOME && m.resumed === true);
const badToken = (seen) => seen.some((m) => m.t === P.T.ERROR && m.code === P.E.BAD_TOKEN);

// An authenticated session, and a second socket the session can move onto.
async function openSession(h) {
  const { ws, seen } = await dial(h.server.port);
  ws.send(JSON.stringify({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: h.deviceId, name: 'Phone', os: P.OS.MAC, token: h.token(), fx: 1, fx2: 1 }));
  await waitFor(() => [...h.server.sockets].some((ctx) => !ctx.authed && ctx.pendingId === h.deviceId && ctx.fx2Waited), 'the hello to wait for the files engine');
  h.release();
  await waitFor(() => seen.some((m) => m.t === P.T.WELCOME), 'the welcome');
  const ctx = h.server.clients.get(h.deviceId);
  assert.ok(ctx, 'the session is live');
  return { ws, seen, ctx };
}
async function newSocket(h) {
  const before = new Set(h.server.sockets);
  const c = await dial(h.server.port);
  await waitFor(() => [...h.server.sockets].some((ctx) => !before.has(ctx) && !ctx.authed), 'the moving socket');
  return { ...c, ctx: [...h.server.sockets].find((ctx) => !before.has(ctx) && !ctx.authed) };
}
const resume = (h, move, key) => h.server._resume(move.ctx, { t: P.T.HELLO, id: h.deviceId, resume: key });
async function settle(h, sockets) {
  for (const ws of sockets) { if (ws.readyState === 1) ws.close(); await closed(ws); }
  await waitFor(() => h.server.sockets.size === 0, 'the sockets to go');
}

test('a Mesh session that lost its pairing is not resumed', async (t) => {
  const h = await hub(t);
  const session = await openSession(h);
  const move = await newSocket(h);
  const resumeKey = session.ctx.resumeKey;
  try {
    h.pairing.forget(h.deviceId);
    assert.strictEqual(h.server.clients.has(h.deviceId), false, 'out of the registry synchronously');
    resume(h, move, resumeKey);
    await waitFor(() => move.seen.some((m) => m.t === P.T.ERROR), 'the refusal on the moving socket');
    assert.strictEqual(resumed(move.seen), false, 'no resumed welcome');
    await waitFor(() => badToken(session.seen), 'BAD_TOKEN to the forgotten device');
    assert.strictEqual(h.server.clients.size, 0, 'the authority is gone before the close event');
  } finally {
    await settle(h, [move.ws, session.ws]);
  }
});

test('a Mesh re-pair with a new token cannot resume the old session', async (t) => {
  const h = await hub(t);
  const session = await openSession(h);
  const move = await newSocket(h);
  const resumeKey = session.ctx.resumeKey;
  try {
    h.setToken(P.randomHex(32));
    h.save();
    resume(h, move, resumeKey);
    await waitFor(() => move.seen.some((m) => m.t === P.T.ERROR), 'the refusal on the moving socket');
    assert.strictEqual(resumed(move.seen), false, 'no resumed welcome');
    assert.strictEqual(badToken(move.seen), true, 'the same refusal an unknown token gets');
  } finally {
    await settle(h, [move.ws, session.ws]);
  }
});

test('a Mesh token rotation with a retained hash still resumes', async (t) => {
  const h = await hub(t);
  h.pairing.paired = h.pairing.paired.map((x) => ({ ...x, lifetime: 'life-old' }));
  h.pairing._save();
  const session = await openSession(h);
  assert.strictEqual(session.ctx.pairId, 'life-old');
  const move = await newSocket(h);
  const resumeKey = session.ctx.resumeKey;
  try {
    const before = h.pairing.paired.find((x) => x.id === h.deviceId);
    const oldHash = before.tokenHash;
    const oldLifetime = before.lifetime;
    h.setToken(P.randomHex(32));
    h.save();
    h.pairing.paired = h.pairing.paired.map((x) => (x.id === h.deviceId ? { ...x, lifetime: 'life-new', oldHashes: [oldHash], oldLifetimes: [oldLifetime] } : x));
    h.pairing._save();
    resume(h, move, resumeKey);
    await waitFor(() => move.seen.some((m) => m.t === P.T.WELCOME && m.resumed === true), 'the resumed welcome');
  } finally {
    await settle(h, [move.ws, session.ws]);
  }
});

test('a Mesh rotation during the wait sets pairId at the commit', async (t) => {
  const h = await hub(t);
  h.pairing.paired = h.pairing.paired.map((x) => ({ ...x, lifetime: 'life-old' }));
  h.pairing._save();
  const { ws } = await dial(h.server.port);
  ws.send(JSON.stringify({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: h.deviceId, name: 'Phone', os: P.OS.MAC, token: h.token(), fx: 1, fx2: 1 }));
  await waitFor(() => [...h.server.sockets].some((ctx) => !ctx.authed && ctx.pendingId === h.deviceId && ctx.fx2Waited), 'the hello to wait for the files engine');
  h.pairing.paired = h.pairing.paired.map((x) => ({ ...x, lifetime: 'life-old' }));
  h.pairing._save();
  const before = h.pairing.paired.find((x) => x.id === h.deviceId);
  const oldHash = before.tokenHash;
  const oldLifetime = before.lifetime;
  h.setToken(P.randomHex(32));
  h.save();
  h.pairing.paired = h.pairing.paired.map((x) => (x.id === h.deviceId ? { ...x, lifetime: 'life-new', oldHashes: [oldHash], oldLifetimes: [oldLifetime] } : x));
  h.pairing._save();
  h.release();
  await waitFor(() => h.server.clients.get(h.deviceId), 'the welcome');
  const ctx = h.server.clients.get(h.deviceId);
  assert.strictEqual(ctx.pairId, oldLifetime, 'pairId is the lifetime of the credential that opened it');
  assert.notStrictEqual(ctx.pairId, h.pairing.pairIdOf(h.deviceId), 'not the record’s newest lifetime');
  ws.close();
  await closed(ws);
});

test('a Mesh re-pair retires the session that was already live', async (t) => {
  const h = await hub(t);
  const session = await openSession(h);
  const sessions = new Sessions({ server: h.server });
  const view = sessions.get(h.deviceId);
  const fxToken = view.ctx.fx;
  const pair = await dial(h.server.port);
  try {
    const nonce = P.randomHex(16);
    pair.ws.send(JSON.stringify({ t: P.T.PAIR_START, v: P.PROTOCOL_VERSION, id: h.deviceId, name: 'Phone', os: P.OS.MAC, commit: P.commitOf(nonce) }));
    await waitFor(() => h.pairing.pending, 'the pairing request');
    pair.ws.send(JSON.stringify({ t: P.T.PAIR_REVEAL, nonce }));
    await waitFor(() => h.pairing.pending && h.pairing.pending.code, 'the pairing code');
    h.pairing.respond(true);
    pair.ws.send(JSON.stringify({ t: P.T.PAIR_CONFIRM }));
    await waitFor(() => pair.seen.some((m) => m.t === P.T.PAIR_OK), 'the pairing to finish');
    await waitFor(() => badToken(session.seen), 'the old session revoked');
    assert.strictEqual(h.server.clients.size, 0, 'no live session survives the new credential');
    assert.strictEqual(view.ctx, null, 'the fast-file session is retired');
    assert.strictEqual(MeshFx.route([view], { headers: { 'x-twindesk-fx': fxToken } }, {}), false, 'its token is refused');
  } finally {
    await settle(h, [pair.ws, session.ws]);
  }
});

test('Forget retires a Mesh fast-file session at once', async (t) => {
  const h = await hub(t);
  const sessions = new Sessions({ server: h.server });
  const session = await openSession(h);
  const view = sessions.get(h.deviceId);
  const fxToken = view.ctx.fx;
  try {
    h.pairing.forget(h.deviceId);
    assert.strictEqual(h.server.clients.has(h.deviceId), false, 'out of the registry synchronously');
    assert.strictEqual(view.ctx, null, 'the fast-file session is retired');
    assert.strictEqual(MeshFx.route([view], { headers: { 'x-twindesk-fx': fxToken } }, {}), false, 'its token is refused');
  } finally {
    await settle(h, [session.ws]);
  }
});

test('a released Mesh session cannot resume', async (t) => {
  const h = await hub(t);
  const session = await openSession(h);
  const move = await newSocket(h);
  const resumeKey = session.ctx.resumeKey;
  try {
    h.server.release(session.ctx);
    assert.strictEqual(h.server.clients.has(h.deviceId), true, 'release keeps the entry until its close');
    resume(h, move, resumeKey);
    await waitFor(() => move.seen.some((m) => m.t === P.T.ERROR), 'the refusal on the moving socket');
    assert.strictEqual(resumed(move.seen), false, 'no resumed welcome');
  } finally {
    await settle(h, [move.ws, session.ws]);
  }
});

test('a Mesh reconnect under the same id finishes the old session once', async (t) => {
  const h = await hub(t);
  const a = await openSession(h);
  a.ctx.ws.close = () => {}; // the old close stays pending
  let closedEvents = 0;
  h.server.on('closed', (ctx) => { if (ctx === a.ctx) closedEvents += 1; });
  const b = await dial(h.server.port);
  try {
    b.ws.send(JSON.stringify({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: h.deviceId, name: 'Phone', os: P.OS.MAC, token: h.token(), fx: 1, fx2: 1 }));
    await waitFor(() => [...h.server.sockets].some((ctx) => ctx !== a.ctx && !ctx.authed && ctx.pendingId === h.deviceId && ctx.fx2Waited), 'the new hello waiting');
    h.release();
    await waitFor(() => h.server.clients.get(h.deviceId) && h.server.clients.get(h.deviceId) !== a.ctx, 'the replacement session');
    assert.strictEqual(h.server.sockets.has(a.ctx), false, 'the old session is finished synchronously');
    h.server._onSocketClose(a.ctx.ws); // the real close, arriving late
    assert.strictEqual(closedEvents, 1, 'one close event for the old session');
  } finally {
    b.ws.close();
    await closed(b.ws);
    a.ws.terminate();
    await waitFor(() => h.server.sockets.size === 0, 'the sockets to go');
  }
});

test('a released Mesh session takes no queued message', async (t) => {
  const h = await hub(t);
  const session = await openSession(h);
  const got = [];
  h.server.on('message', (m) => got.push(m));
  try {
    h.server.release(session.ctx);
    h.server._onMessage(session.ctx, Buffer.from(JSON.stringify({ t: P.T.CLIP, text: 'after release' })), false, session.ctx.ws);
    assert.deepStrictEqual(got, [], 'no feature saw the queued message');
  } finally {
    await settle(h, [session.ws]);
  }
});

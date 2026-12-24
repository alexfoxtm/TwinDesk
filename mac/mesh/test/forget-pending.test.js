// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Forget during the fast-files wait ends a Mesh hello that has not committed: no welcome, no client.
// Run with: node mac/mesh/test/forget-pending.test.js
'use strict';

process.env.TWINDESK_NO_FX2 = '1'; // the files engine is not the subject, and its idle stop keeps the process 30 s

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const P = require('../../../shared/protocol');
const { Pairing } = require('../pairing');
const { Server } = require('../server');

const ID = 'a'.repeat(32);
const OTHER = 'b'.repeat(32);
const TOKEN = 'test-token';

// Files in memory, as JSON (a copy each time, like the disk).
function memoryStorage() {
  const files = new Map();
  return {
    read: (name, fallback) => (files.has(name) ? JSON.parse(files.get(name)) : fallback),
    write: (name, obj) => files.set(name, JSON.stringify(obj)),
    remove: (name) => files.delete(name),
  };
}

// The real Server.prototype methods, without a listener, and the real Pairing host side.
function host() {
  const server = Object.assign(Object.setPrototypeOf(new EventEmitter(), Server.prototype), {
    sockets: new Set(), clients: new Map(), busyFlags: new Map(), authSeq: 0, _now: Date.now,
    ilPool: { drop() {}, offer() { return null; } },
  });
  const storage = memoryStorage();
  storage.write('paired.json', [ID, OTHER].map((id) => ({ id, name: id, os: P.OS.WIN, tokenHash: P.sha256Hex(TOKEN) })));
  const pairing = new Pairing(server, { macId: 'mac', macName: 'Mac', fp: 'ab'.repeat(32) }, { storage });
  const clients = [];
  server.on('client', (ctx) => clients.push(ctx));
  return { server, pairing, clients };
}

// A guest socket: enough of `ws` for the real send, fail and close.
function socket(server) {
  const sent = [];
  const ws = {
    OPEN: 1, readyState: 1,
    send(raw) { sent.push(JSON.parse(raw)); },
    close() { this.readyState = 2; },
    terminate() { this.readyState = 3; },
  };
  const ctx = { ws, authed: false, address: '127.0.0.1', transport: 'ip', connectedAt: Date.now(), lastRx: Date.now(), released: false, alt: null };
  ws.ctx = ctx;
  server.sockets.add(ctx);
  return { ws, ctx, sent };
}

function hello(server, id = ID) {
  const sock = socket(server);
  const msg = { t: P.T.HELLO, v: P.PROTOCOL_VERSION, id, name: id, os: P.OS.WIN, token: TOKEN, fx: 1, fx2: 1 };
  server._onMessage(sock.ctx, Buffer.from(JSON.stringify(msg)), false, sock.ws);
  return sock;
}

const of = (sock, type) => sock.sent.filter((m) => m.t === type);

// Hold every hello on the fast-files v2 wait, so Forget can land while it is still connecting.
function deferred(server) {
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  server.fx2Wait = () => wait;
  return async () => { release(); await wait; await new Promise(setImmediate); };
}

test('Forget during the wait ends the pending hello', async () => {
  const h = host();
  const flush = deferred(h.server);
  const sock = hello(h.server, ID);
  assert.equal(sock.ctx.authed, false);
  assert.equal(sock.sent.length, 0);
  h.pairing.forget(ID);
  await flush();
  assert.equal(of(sock, P.T.WELCOME).length, 0, 'no welcome');
  assert.equal(of(sock, P.T.ERROR).length, 1, 'one error');
  assert.equal(of(sock, P.T.ERROR)[0].code, P.E.BAD_TOKEN);
  assert.equal(sock.ctx.authed, false);
  assert.equal(sock.ctx.released, true);
  assert.equal(h.server.clients.has(ID), false);
  assert.equal(h.clients.length, 0, 'no client event');
  assert.equal(h.pairing.paired.some((x) => x.id === ID), false);
});

test('Forgetting another device leaves the waiting hello to commit', async () => {
  const h = host();
  const flush = deferred(h.server);
  const sock = hello(h.server, ID);
  h.pairing.forget(OTHER);
  await flush();
  assert.equal(sock.sent[sock.sent.length - 1].t, P.T.WELCOME);
  assert.equal(of(sock, P.T.ERROR).length, 0);
  assert.equal(sock.ctx.authed, true);
  assert.ok(!sock.ctx.released);
  assert.equal(h.server.clients.get(ID), sock.ctx);
  assert.equal(h.clients.length, 1);
});

test('two parked hellos for the forgotten id are both refused', async () => {
  const h = host();
  const flush = deferred(h.server);
  const a = hello(h.server, ID);
  const b = hello(h.server, ID);
  h.pairing.forget(ID);
  await flush();
  for (const sock of [a, b]) {
    assert.equal(of(sock, P.T.WELCOME).length, 0, 'no welcome');
    assert.equal(sock.ctx.released, true);
  }
  assert.equal(h.server.clients.has(ID), false);
});

test('Forget of an authenticated device still ends it', async () => {
  const h = host();
  const sock = hello(h.server, ID);
  assert.equal(sock.ctx.authed, true);
  assert.equal(of(sock, P.T.WELCOME).length, 1);
  h.pairing.forget(ID);
  const last = sock.sent[sock.sent.length - 1];
  assert.equal(last.t, P.T.ERROR);
  assert.equal(last.code, P.E.BAD_TOKEN);
  assert.equal(sock.ctx.released, true);
});

// The old socket stays in `clients` until its close event, up to 30 s on a dead path. close() here
// never brings that event, like a peer that is gone.
for (const [why, end, os] of [
  ['forgotten', (h) => h.pairing.forget(ID), P.OS.WIN],
  ['disconnected', (h, ctx) => h.server.release(ctx), P.OS.WIN],
  ['disconnected phone', (h) => h.server.releasePhone(), P.OS.ANDROID],
]) {
  test(`a ${why} device cannot resume while its old socket is closing`, () => {
    const h = host();
    h.pairing.paired.find((x) => x.id === ID).os = os;
    h.server.fx2Wait = null;
    const old = socket(h.server);
    const say = (sock, msg) => h.server._onMessage(sock.ctx, Buffer.from(JSON.stringify(msg)), false, sock.ws);
    say(old, { t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: ID, name: ID, os, token: TOKEN });
    const { resume } = of(old, P.T.WELCOME)[0];
    const back = () => { const s = socket(h.server); say(s, { t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: ID, resume }); return s; };

    const moved = back();
    assert.equal(of(moved, P.T.WELCOME)[0].resumed, true, 'a live session still moves');

    end(h, old.ctx);
    const late = back();
    assert.equal(of(late, P.T.WELCOME).length, 0, 'no way back in');
    assert.equal(of(late, P.T.ERROR)[0].code, P.E.BAD_MESSAGE);
    h.server._onSocketClose(moved.ws, 1006, '');
    assert.equal(h.server.clients.has(ID), false, 'nothing is left of it');
  });
}

// ---- messages after Forget, over a real socket ----

// A device that ignores the close frame keeps its socket open, and can still send.
for (const [why, end] of [
  ['forgotten', (n, id) => n.hub.forgetPeer(id)],
  ['disconnected', (n, id) => n.server.release(n.server.clients.get(id))],
]) {
  test(`a ${why} device's messages reach nobody, and its socket ends within a second or so`, async () => {
    const { node, close, hello, waitFor } = require('./lib/mesh.js');
    const storage = memoryStorage();
    storage.write('paired.json', [{ id: ID, name: 'PC', os: P.OS.WIN, tokenHash: P.sha256Hex(TOKEN) }]);
    const n = await node('mac', { storage });
    const { client, reply } = await hello(n.port, { id: ID, name: 'PC', token: TOKEN });
    try {
      assert.equal(reply.t, P.T.WELCOME);
      const got = [];
      n.server.on('message', (m) => got.push(m.n));
      client.send({ t: 'test.note', n: 'before' });
      await waitFor(() => got.length === 1, 'a message while paired');
      const ctx = n.server.clients.get(ID);

      client.ws.pause(); // it never reads the close frame, so it never answers it
      end(n, ID);
      const at = Date.now();
      const rx = ctx.lastRx;
      await new Promise((r) => setTimeout(r, 20));
      client.send({ t: 'test.note', n: 'after' });
      client.send({ t: P.T.PING, ts: 1 });
      await waitFor(() => ctx.lastRx > rx, 'the late frames to arrive');
      await waitFor(() => !n.server.clients.has(ID) && !n.server.sockets.has(ctx), 'the socket to end', 1500);
      assert.ok(Date.now() - at < 2000);
      assert.deepEqual(got, ['before'], 'nothing sent after it is delivered');
    } finally {
      client.close();
      close(n);
    }
  });
}

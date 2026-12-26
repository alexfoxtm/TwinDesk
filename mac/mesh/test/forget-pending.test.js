// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Forget during the fast-files wait ends a Mesh hello that has not committed: no welcome, no client.
// Forget and Disconnect end the device's input lane and fast-files token at once, and cut its files on
// their way (fast files, TwinDesk Drive); another device's go on.
// Run with: node mac/mesh/test/forget-pending.test.js
'use strict';

process.env.TWINDESK_NO_FX2 = '1'; // the files engine is not the subject, and its idle stop keeps the process 30 s

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const https = require('node:https');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { test, after, describe } = require('node:test');
const { startClock } = require('./lib/run.js');
const { InputLane } = require('../../../shared/inputlane');
const { attachServer } = require('../../../shared/meshfx');
const { MeshFx2 } = require('../../../shared/meshfx2');
const P = require('../../../shared/protocol');
const { Pairing } = require('../pairing');
const { Server } = require('../server');
const { hubAdapter } = require('../../../shared/drive-host');
const { DriveLink } = require('../../../shared/drive-link');

const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { shell: { showItemInFolder() {} }, screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) } };
  return load.call(this, id, ...args);
};
const { Drop } = require('../../drop');
Module._load = load;
const { ScopedPhonePeer } = require('../phones');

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

after(startClock());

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

test('Forget takes the device\'s token from the files engine, and no other device\'s', () => {
  const h = host();
  h.server.https = new EventEmitter();
  let engine = null;
  const fx2 = Object.assign(Object.create(MeshFx2.prototype), {
    tokens: new Map([['1', 'one'], ['2', 'two']]), fx2: { listen() {}, setTokens(list) { engine = list; } },
  });
  attachServer({ fx2 }, h.server);
  h.server.fx2Wait = null;
  hello(h.server, ID).ctx.fx = 'one';
  hello(h.server, OTHER).ctx.fx = 'two';
  h.pairing.forget(ID);
  assert.deepEqual(engine, ['2=two']);
});

// ---- after Forget, over a real socket ----

function put(port, token, id) {
  return new Promise((resolve, reject) => {
    const req = https.request({ host: '127.0.0.1', port, method: 'PUT', path: `/twindesk/fx/${id}`, rejectUnauthorized: false, agent: false, headers: { 'x-twindesk-fx': token, 'content-length': 4 } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end('late');
  });
}

// Each socket case creates a private server, storage and temporary files.
const socketCases = [];
const socketTest = (name, fn) => socketCases.push([name, fn]);

// A device that ignores the close frame keeps its socket open, and can still send: there, on its input
// lane (UDP, beside the socket) and with its fast-files token (HTTPS).
for (const [why, end, os, code] of [
  ['forgotten', (n, id) => n.hub.forgetPeer(id), P.OS.WIN, P.E.BAD_TOKEN],
  ['disconnected', (n, id) => n.server.release(n.server.clients.get(id)), P.OS.WIN, P.E.RELEASED],
  ['disconnected phone', (n) => n.server.releasePhone(), P.OS.ANDROID, P.E.RELEASED],
]) {
  socketTest(`a ${why} device's lane and token end at once, and its socket within a second or so`, async (t) => {
    const { node, close, rawConnect, waitFor } = require('./lib/mesh.js');
    const storage = memoryStorage();
    storage.write('paired.json', [{ id: ID, name: 'PC', os, tokenHash: P.sha256Hex(TOKEN) }]);
    const n = await node('mac', { storage });
    const lane = new InputLane();
    t.after(() => { lane.close(); close(n); });
    await lane.bind();
    await waitFor(() => n.server.ilPool.spare.port, 'our lane');
    const client = await rawConnect(n.port);
    t.after(() => client.close());
    client.send({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: ID, name: 'PC', os, token: TOKEN, mesh: 1, fx: 1, il: lane.helloField() });
    const welcome = await client.until((m) => m.t === P.T.WELCOME);
    assert.ok(lane.accept(welcome.il, '127.0.0.1'), 'the lane starts');
    const got = [];
    const keys = [];
    const ctx = n.server.clients.get(ID);
    n.server.on('message', (m) => got.push(m.n));
    ctx.ilLane.on('event', (m) => keys.push(m.es));
    const key = (es) => lane.sendEvent({ t: P.T.K_KEY_DOWN, es, code: 'KeyA' });
    client.send({ t: 'test.note', n: 'before' });
    key(1);
    await waitFor(() => got.length === 1 && keys.length, 'a message and a key while paired');
    assert.equal(await put(n.port, welcome.fx, 'before'), 200, 'its token works while connected');
    keys.length = 0;

    let late = 0;
    ctx.ws.on('message', () => late++);
    client.ws.pause(); // it never reads the close frame, so it never answers it
    end(n, ID);
    const wall = performance.now();
    const at = Date.now();
    key(2);
    client.send({ t: 'test.note', n: 'after' });
    client.send({ t: P.T.PING, ts: 1 });
    const status = await put(n.port, welcome.fx, 'after');
    await waitFor(() => late === 2, 'the late frames to arrive');
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual({ keys, status }, { keys: [], status: 403 }, 'no key after it, and its token is refused');
    assert.deepEqual(got, ['before'], 'nothing sent after it is delivered');

    await waitFor(() => !n.server.clients.has(ID) && !n.server.sockets.has(ctx), 'the socket to end', 2000);
    assert.ok(Date.now() - at < 2000);
    assert.ok(performance.now() - wall < 2000);
    assert.equal(n.events.filter(([e]) => e === 'client-closed').length, 1, 'closed only once');
    client.ws.resume();
    assert.equal((await client.until((m) => m.t === P.T.ERROR)).code, code, 'it was told why');
  });
}

// ---- files on their way ----

function openPut(t, port, url, headers) {
  const r = { done: null };
  r.req = https.request({ host: '127.0.0.1', port, method: 'PUT', path: url, rejectUnauthorized: false, agent: false, headers }, (res) => { res.resume(); r.done = res.statusCode; });
  r.req.on('error', () => { r.done = r.done || 'cut'; });
  t.after(() => r.req.destroy());
  return r;
}

// Two devices on a real node, each with its own Drop (as dropset.js makes them) and its own Drive link.
async function two(t) {
  const { node, close, rawConnect, waitFor } = require('./lib/mesh.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-mesh-end-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const storage = memoryStorage();
  storage.write('paired.json', [ID, OTHER].map((id) => ({ id, name: id[0], os: P.OS.WIN, tokenHash: P.sha256Hex(TOKEN) })));
  const n = await node('mac', { storage });
  t.after(() => close(n));
  const drives = hubAdapter(n.hub, () => n.server);
  const links = new Map();
  drives.setRequest((req, res) => {
    for (const [id, l] of links) if (drives.session(id)?.token === req.headers['x-twindesk-drive']) return l.request(req, res);
    res.writeHead(403);
    res.end();
    return true;
  });
  const device = async (id) => {
    const d = { id, dir: path.join(dir, id[0]), part: path.join(dir, `${id[0]}.part`), adopted: [], wants: [] };
    fs.mkdirSync(d.dir);
    const peer = new ScopedPhonePeer(n.hub, n.server, id);
    d.drop = new Drop({ server: peer, helper: Object.assign(new EventEmitter(), { request: async () => ({}), send() {} }), displays: { target: () => null }, getSettings: () => ({ files: { acceptDrops: true, folder: d.dir } }) });
    d.client = await rawConnect(n.port);
    t.after(() => d.client.close());
    d.client.send({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id, name: id[0], os: P.OS.WIN, token: TOKEN, mesh: 1, fx: 1 });
    d.fx = (await d.client.until((m) => m.t === P.T.WELCOME)).fx;
    await waitFor(() => peer.current, 'its route');
    const engine = Object.assign(new EventEmitter(), {
      cursor: () => ({ e: 'e', n: 0 }), entries: () => [], entriesSince: () => [], release() {},
      merge: async () => [{ p: 'f', h: 'h', s: 8 }], tempPath: () => d.part, open: async () => null,
      adopt: async (pull, tmp) => { d.adopted.push(fs.readFileSync(tmp, 'utf8')); fs.rmSync(tmp); return true; },
    });
    const link = new DriveLink({ drive: engine, send: (m) => { if (m.t === P.T.DRIVE_WANT) d.wants.push(m.id); }, session: () => drives.session(id) });
    links.set(id, link);
    t.after(() => link.destroy());
    link.onMessage({ t: P.T.DRIVE_HELLO, v: 1 });
    link.onMessage({ t: P.T.DRIVE_INDEX, entries: [], last: true });
    await waitFor(() => d.wants.length, 'Drive to ask');
    return d;
  };
  return { n, waitFor, a: await device(ID), b: await device(OTHER) };
}

for (const [why, end] of [
  ['forgotten', (n) => n.hub.forgetPeer(ID)],
  ['disconnected', (n) => n.server.release(n.server.clients.get(ID))],
]) {
  socketTest(`a ${why} device's files on their way are cut at once, another device's go on`, async (t) => {
    const { n, waitFor, a, b } = await two(t);
    for (const d of [a, b]) {
      d.client.send({ t: P.T.FILE_OFFER, id: 'f', name: 'late.txt', size: 8 });
      await waitFor(() => d.drop.active.has('f'), 'the offer');
      d.file = openPut(t, n.port, '/twindesk/fx/f', { 'x-twindesk-fx': d.fx, 'content-length': 8 });
      d.drive = openPut(t, n.port, `/twindesk/drive/u?id=${d.wants[0]}`, { 'x-twindesk-drive': d.fx });
      d.file.req.write('half');
      d.drive.req.write('half');
      const fx = n.hub.sessions.get(d.id).fx;
      await waitFor(() => fx.arriving.get('f')?.size === 4 && fs.existsSync(d.part) && fs.statSync(d.part).size === 4, 'both halves');
      d.client.send({ t: P.T.FILE_END, id: 'f', sha256: P.sha256Hex('halfhalf') });
      await waitFor(() => fx.arriving.get('f').held, 'the end of the fast file');
    }
    a.client.ws.pause(); // it never answers the close
    end(n);
    await waitFor(() => a.file.done && a.drive.done, 'both to be cut', 700);
    assert.deepEqual([a.file.done, a.drive.done], ['cut', 'cut']);
    assert.equal(n.events.length, 0, 'before its socket has closed');
    for (const d of [a, b]) { d.file.req.end('half'); d.drive.req.end('half'); }
    await waitFor(() => b.file.done && b.drive.done, 'the other device\'s');
    assert.deepEqual([b.file.done, b.drive.done, b.adopted], [200, 200, ['halfhalf']]);
    await waitFor(() => fs.readdirSync(b.dir).join() === 'late.txt', 'the other device\'s file');
    await waitFor(() => !n.server.clients.has(ID), 'the socket to end', 2000);
    await waitFor(() => !fs.readdirSync(a.dir).length && !fs.existsSync(a.part), 'nothing left of the cut ones', 2000);
    assert.deepEqual([a.adopted, a.drop.active.size], [[], 0]);
  });
}

for (const [what, away, saved] of [
  ['leaves', (d) => d.client.ws.terminate(), false],
  ['is replaced by its own new connection', () => {}, false],
  ['stays', null, true],
]) {
  socketTest(`a device that ${what} while Finder answers ${saved ? 'has its file taken' : 'leaves nothing in Receiving'}`, async (t) => {
    const { n, waitFor, a } = await two(t);
    let found;
    a.drop._destination = () => new Promise((r) => { found = () => r(a.dir); }); // Finder is slow to answer
    a.client.send({ t: P.T.FILE_OFFER, id: 's', name: 's.bin', size: 4 });
    await waitFor(() => found, 'the offer');
    const old = n.server.clients.get(ID);
    if (away) {
      away(a);
      if (what !== 'leaves') {
        const c = await require('./lib/mesh.js').rawConnect(n.port);
        t.after(() => c.close());
        c.send({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: ID, name: 'a', os: P.OS.WIN, token: TOKEN, mesh: 1, fx: 1 });
        await c.until((m) => m.t === P.T.WELCOME);
      }
      await waitFor(() => n.server.clients.get(ID) !== old, 'the old session to end');
    }
    found();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(a.drop.active.size, saved ? 1 : 0);
    assert.equal(fs.readdirSync(a.dir).length, saved ? 1 : 0);
  });
}

describe('Ending Mesh sessions', { concurrency: 3 }, () => {
  for (const [name, fn] of socketCases) test(name, fn);
});

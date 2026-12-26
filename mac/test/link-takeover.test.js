// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Take over ends another device's session on the host, so it belongs to one Connect press: it goes to
// the host that press was for, shortly after it, and to nobody else. Real Direct servers on loopback
// with a phone on them; the wall clock is moved instead of waited for.
// main.js's invite and ipc.js's Connect name that host too.
// Also here: an address Connect was given is saved only once the host has proven to be there.
// Run with: node --test mac/test/link-takeover.test.js
'use strict';

const assert = require('node:assert/strict');
const { makeCa } = require('../../shared/web/x509.js');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs');
const https = require('node:https');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const { WebSocketServer } = require('ws');
const P = require('../../shared/protocol.js');
const store = require('../store.js');
const { Server } = require('../server.js');
const { Pairing } = require('../pairing.js');
const { Link } = require('../link.js');
const { Link: MeshLink } = require('../mesh/link.js');
const { startClock } = require('../mesh/test/lib/run.js');
const { loadTestCert, closeDirect, hello, waitFor } = require('../mesh/test/lib/mesh.js');

const ME = 'cccccccc-0000-4000-8000-000000000009';
const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const PHONE = 'dddddddd-0000-4000-8000-000000000003';
const LATER = 60 * 1000; // well past the time a press counts for
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-link-takeover-'));
store.init(profile);
test.after(() => fs.rmSync(profile, { recursive: true, force: true }));

// A Mac in Direct mode that knows this Mac and a phone; the phone holds its session.
async function busyHost(t, id, port = 0) {
  store.write('paired.json', [
    { id: ME, name: 'me', os: P.OS.MAC, tokenHash: P.sha256Hex('tok') },
    { id: PHONE, name: 'Phone', os: P.OS.ANDROID, tokenHash: P.sha256Hex('ph') },
  ]);
  const tls = loadTestCert();
  const server = new Server(tls, { hold: true });
  server.https.listen(port, '127.0.0.1');
  await once(server.https, 'listening');
  t.after(() => closeDirect(server));
  const pairing = new Pairing(server, { macId: id, macName: id[0], fp: tls.fp }, {});
  const at = server.https.address().port;
  const { client } = await hello(at, { id: PHONE, name: 'Phone', os: P.OS.ANDROID, token: 'ph' });
  t.after(() => client.close());
  assert.equal(server.current.deviceId, PHONE);
  return { id, server, pairing, port: at, user: () => server.current && server.current.deviceId };
}

async function freePort() {
  const s = https.createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

const entry = (id, port) => ({
  id, macId: id, name: id[0], macName: id[0], os: P.OS.MAC, address: '127.0.0.1', port, fp: loadTestCert().fp, token: 'tok', lastSeen: 1,
});

// Every hello the link sends: which host it went to, and whether it asked to take over.
function watched(t, link, hostOf) {
  const hellos = [];
  const raw = link._raw;
  link._raw = function (m) { if (m.t === P.T.HELLO) hellos.push([hostOf(), !!m.takeover]); return raw.call(this, m); };
  // Finish the close on the clock that armed its timer, before the next test can switch clocks.
  t.after(async () => {
    const ws = link.ws;
    const closed = ws && ws.readyState !== ws.CLOSED && new Promise(resolve => ws.once('close', resolve));
    if (link.destroy) link.destroy();
    else link.stop();
    await closed;
  });
  return hellos;
}

function direct(t, hosts, opts) {
  store.write('hosts.json', hosts);
  const link = new Link({ macId: ME, macName: 'me' }, opts);
  return { link, hellos: watched(t, link, () => link.host.id) };
}

function mesh(t, host, opts = {}) {
  const saved = [];
  const link = new MeshLink({ device: { id: ME, name: 'me' }, store: { load: () => ({ ...host }), save: (p) => saved.push({ ...p }), clear() {} }, ...opts });
  return { link, saved, hellos: watched(t, link, () => link.pairing.macId) };
}

// The wall clock, moved ahead as a sleep of this Mac moves it.
function clock(t) {
  const real = Date.now;
  let ahead = 0;
  t.mock.method(Date, 'now', () => real() + ahead);
  return { pass: (ms) => { ahead += ms; } };
}

const failed = (link) => waitFor(() => !link.ws && link.lastError, 'the dial to fail', 4000);
const answered = (link, hellos, n = 1) => waitFor(() => hellos.length >= n && (link.authed || !link.ws), 'the host to answer', 4000);
const retry = (link) => link._scheduleReconnect(0); // the automatic one, without its backoff

// Only for address selection cases. Keep real automatic retries and loopback
// handshakes. Tests of retry pacing and races with other dials use the real delays.
function fastRetries(t) {
  t.mock.property(P, 'RECONNECT_MS', P.RECONNECT_MS.map(ms => ms / 100));
}

// A cancelled invite must not even start a dial. Check that synchronously too,
// so a late socket open cannot hide behind the end of the observation window.
function cancelledInvite(t, link) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const connect = t.mock.method(link, 'connect');
  return async () => {
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(1700);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(connect.mock.callCount(), 0, 'no follow-up dial');
  };
}

test('Direct: Connect to a host that is off never takes over another saved one', async (t) => {
  const time = clock(t);
  const b = await busyHost(t, B);
  const dead = await freePort();
  const { link, hellos } = direct(t, [entry(B, b.port), entry(A, dead)]);
  link.connect(true, { id: A, address: '127.0.0.1', port: dead });
  await failed(link);
  for (let i = 0; i < 3; i++) {
    link.lastError = '';
    retry(link);
    await waitFor(() => hellos.length || (!link.ws && link.lastError), 'the retry to end', 4000);
    assert.deepEqual(hellos, [], 'nobody else is asked');
    assert.equal(link.host.id, A, 'the pressed host is the one tried meanwhile');
  }
  time.pass(LATER);
  retry(link); // the press is long over: any host, as a guest that asks
  await answered(link, hellos);
  assert.deepEqual(hellos, [[B, false]]);
  assert.equal(b.user(), PHONE, 'the phone keeps its session');
});

test('Direct: when the first host dialled gives no answer, one in sight is asked, never taken over', async (t) => {
  const b = await busyHost(t, B);
  let seen = null;
  const { link, hellos } = direct(t, [entry(A, await freePort()), entry(B, b.port)], { resolve: (id) => (id === B ? seen : null) });
  link.connect(true);
  await failed(link);
  seen = { address: '127.0.0.1', port: b.port }; // B comes into sight, and would be picked first
  link.lastError = '';
  retry(link);
  await waitFor(() => hellos.length || (!link.ws && link.lastError), 'the retry to end', 4000);
  assert.deepEqual(hellos, [[B, false]]);
  assert.equal(link.pressedId, A, 'the press stays with the first one');
  assert.equal(b.user(), PHONE);
});

test('Direct: a free host in sight is reached when the pressed one is off, and the pressed one is dialled first', async (t) => {
  fastRetries(t);
  const b = await busyHost(t, B);
  b.server.release();
  await waitFor(() => !b.user(), 'the phone to be gone');
  const { link, hellos } = direct(t, [entry(B, b.port), entry(A, await freePort())], { resolve: (id) => (id === B ? { address: '127.0.0.1', port: b.port } : null) });
  const dials = [];
  const connect = link._connect;
  link._connect = function (mode, host, ...rest) { dials.push(host.id); return connect.call(this, mode, host, ...rest); };
  link.connect(true, A);
  await waitFor(() => link.authed, 'the session', 4000);
  assert.deepEqual(dials, [A, B]);
  assert.deepEqual(hellos, [[B, false]]);
});

test('Direct: the pressed host is still taken over after another one was only asked', async (t) => {
  const a = await busyHost(t, A);
  const b = await busyHost(t, B);
  const { link, hellos } = direct(t, [entry(A, a.port), entry(B, b.port)]);
  link._connect('session', link.hosts[1]);
  link.connect(true, A); // B's dial was under way
  await answered(link, hellos);
  retry(link);
  await answered(link, hellos, 2);
  assert.deepEqual(hellos, [[B, false], [A, true]]);
  assert.equal(b.user(), PHONE);
});

test('Direct: a host back a moment after Connect is taken over', async (t) => {
  const time = clock(t);
  const port = await freePort();
  const { link, hellos } = direct(t, [entry(A, port)]);
  link.connect(true);
  await failed(link);
  time.pass(8000); // a handshake that timed out and a retry
  const a = await busyHost(t, A, port);
  retry(link);
  await answered(link, hellos);
  assert.deepEqual(hellos, [[A, true]]);
  await waitFor(() => a.user() === ME, 'the session to be ours');
});

for (const [name, make] of [
  ['Direct', (t, port) => direct(t, [entry(A, port)])],
  ['Multi-device', (t, port) => mesh(t, entry(A, port))],
]) {
  test(`${name}: a host back long after Connect is only asked`, async (t) => {
    const time = clock(t);
    const port = await freePort();
    const { link, hellos } = make(t, port);
    link.connect(true);
    await failed(link);
    time.pass(LATER); // this Mac slept, or the host was away
    const a = await busyHost(t, A, port);
    retry(link);
    await answered(link, hellos);
    assert.deepEqual(hellos, [[A, false]]);
    assert.equal(a.user(), PHONE);
  });

  test(`${name}: a clock set back does not make the press count again`, async (t) => {
    const time = clock(t);
    const port = await freePort();
    const { link, hellos } = make(t, port);
    link.connect(true);
    await failed(link);
    time.pass(-LATER);
    await busyHost(t, A, port);
    retry(link);
    await answered(link, hellos);
    assert.deepEqual(hellos, [[A, false]]);
  });

  test(`${name}: a press that is over stays over when the clock is set back into it`, async (t) => {
    const time = clock(t);
    const port = await freePort();
    const { link, hellos } = make(t, port);
    link.connect(true, name === 'Direct' ? { id: A, address: '127.0.0.1', port } : { address: '127.0.0.1', port });
    await failed(link);
    time.pass(LATER);
    link.lastError = '';
    retry(link);
    await failed(link);
    time.pass(1000 - LATER);
    const a = await busyHost(t, A, port);
    retry(link);
    await answered(link, hellos);
    assert.deepEqual(hellos, [[A, false]]);
    assert.equal(a.user(), PHONE);
  });

  test(`${name}: Take over on a busy host retries at the normal pace, inside its time`, async (t) => {
    const { link } = make(t, await freePort());
    link.busyBy = 'In use by Phone';
    link.connect(true);
    await failed(link);
    clearTimeout(link.timers.reconnect);
    const delays = [];
    const real = global.setTimeout;
    t.mock.method(global, 'setTimeout', (fn, ms, ...rest) => { delays.push(ms); return real(fn, ms, ...rest); });
    link._scheduleReconnect();
    assert.ok(delays[0] < 10000, `${delays[0]} ms`);
  });

  test(`${name}: a given address where nothing answers gives way to the known one`, async (t) => {
    fastRetries(t);
    const a = await busyHost(t, A);
    const { link, hellos } = make(t, a.port);
    const at = { address: '127.0.0.1', port: await freePort() };
    link.connect(true, name === 'Direct' ? { id: A, ...at } : at);
    await answered(link, hellos);
    assert.deepEqual(hellos, [[A, true]]);
    await waitFor(() => a.user() === ME, 'the session to be ours');
  });

  test(`${name}: a host that was asleep is only asked when it wakes`, async (t) => {
    const a = await busyHost(t, A);
    const { link, hellos } = make(t, a.port);
    link.connect(true);
    link._onError({ t: P.T.ERROR, code: P.E.ASLEEP });
    clearTimeout(link.timers.reconnect);
    link._closeSocket();
    link.wake();
    await answered(link, hellos);
    assert.deepEqual(hellos, [[A, false]]);
    assert.equal(a.user(), PHONE);
  });
}

test('Multi-device: a host back a moment after Connect is taken over', async (t) => {
  const time = clock(t);
  const port = await freePort();
  const { link, hellos } = mesh(t, entry(A, port));
  link.connect(true);
  await failed(link);
  time.pass(8000); // a handshake that timed out and a retry
  const a = await busyHost(t, A, port);
  retry(link);
  await answered(link, hellos);
  assert.deepEqual(hellos, [[A, true]]);
  await waitFor(() => a.user() === ME, 'the session to be ours');
});

test('Direct: after a slow phone is let go, the chosen host is dialled, not the first one', async (t) => {
  const a = await busyHost(t, A);
  const b = await busyHost(t, B);
  const state = { held: { deviceId: PHONE, released: true } };
  const { link, hellos } = direct(t, [entry(A, a.port), entry(B, b.port)], { canConnect: () => !state.held, inbound: () => state.held });
  link.connect(true, { id: B, address: '127.0.0.1', port: b.port });
  await waitFor(() => link.status.state === 'standby', 'standby');
  state.held = null;
  link.poke(); // that phone's socket closed (mac/peer.js)
  await answered(link, hellos);
  assert.deepEqual(hellos, [[B, true]]);
  assert.equal(a.user(), PHONE);
});

test('Direct: a dial to another host already under way does not carry the Take over', async (t) => {
  const a = await busyHost(t, A);
  const { link, hellos } = direct(t, [entry(A, a.port), entry(B, await freePort())]);
  link._connect('session', link.hosts[0]);
  link.connect(true, B); // pressed before that socket opened
  await answered(link, hellos);
  assert.deepEqual(hellos, [[A, false]]);
  assert.equal(a.user(), PHONE);
});

test('Direct: a new pairing says hello without a Take over left from before', (t) => {
  const { link, hellos } = direct(t, [entry(A, 9)]);
  link.connect(true, A);
  clearTimeout(link.timers.reconnect);
  for (const id of [B, A]) { // a third Mac, and the pressed one paired anew
    link.takeover = true;
    Object.assign(link, { mode: 'pair', seenFp: 'f'.repeat(64), pairState: { phase: 'waiting', address: '127.0.0.1', port: 9, name: 'x' } });
    link._onPairOk({ t: P.T.PAIR_OK, macId: id, macName: 'x', token: 'new' });
    clearTimeout(link.timers.hello);
  }
  assert.deepEqual(hellos, [[B, false], [A, false]]);
});

// Something with another certificate, as a device that got the host's old address or a forged beacon.
async function stranger(t) {
  const { keyPem: key, certPem: cert } = makeCa({ cn: 'Other', days: 2, constrain: false });
  const srv = https.createServer({ key, cert }).listen(0, '127.0.0.1');
  const wss = new WebSocketServer({ server: srv });
  await once(srv, 'listening');
  t.after(() => { for (const c of wss.clients) c.terminate(); srv.close(); });
  return srv.address().port;
}

test('Direct: a given address where something else answers is not saved, and the known one is tried', async (t) => {
  t.after(startClock()); // Keep the full backoff between the failed and stored addresses.
  const a = await busyHost(t, A);
  const wrong = await stranger(t);
  const { link, hellos } = direct(t, [entry(A, a.port)]);
  const states = [];
  link.on('change', () => states.push(link.status.state));
  link.connect(true, { id: A, address: 'localhost', port: wrong });
  await waitFor(() => link.badAt.size, 'the wrong certificate');
  assert.deepEqual(store.read('hosts.json', []).map((h) => [h.address, h.port]), [['127.0.0.1', a.port]]);
  await answered(link, hellos);
  assert.deepEqual(hellos, [[A, true]]);
  assert.ok(!states.includes('identity_changed'));
});

for (const inSight of [true, false]) {
  test(`Direct: something else at the pressed host's own address ${inSight ? 'does not hold back a host in sight, which is only asked' : 'is reported when no other host is in sight'}`, async (t) => {
    fastRetries(t);
    const b = await busyHost(t, B);
    const wrong = await stranger(t);
    const { link, hellos } = direct(t, [entry(A, wrong), entry(B, b.port)], { resolve: (id) => (inSight && id === B ? { address: '127.0.0.1', port: b.port } : null) });
    link.connect(true, A);
    if (inSight) await answered(link, hellos);
    else await waitFor(() => link.status.state === 'identity_changed', 'the report', 4000);
    assert.deepEqual(hellos, inSight ? [[B, false]] : []);
    assert.equal(b.user(), PHONE);
  });
}

test('Direct: a dial under way that meets something else leaves the given address to be tried', async (t) => {
  fastRetries(t);
  const a = await busyHost(t, A);
  const wrong = await stranger(t);
  const { link, hellos } = direct(t, [entry(A, await freePort())]);
  link._connect('session', link.hosts[0], '', { address: '127.0.0.1', port: wrong }); // a stale beacon's
  link.connect(true, { id: A, address: '127.0.0.1', port: a.port });
  await answered(link, hellos);
  assert.deepEqual(hellos, [[A, true]]);
  await waitFor(() => a.user() === ME, 'the session to be ours');
});

test('Direct: a given address is saved once the host has answered there', async (t) => {
  const a = await busyHost(t, A);
  const { link } = direct(t, [{ ...entry(A, 9), address: '127.0.0.2' }]);
  link.badAt.add('127.0.0.1:' + a.port); // something else had answered there earlier
  link.connect(true, { id: A, address: '127.0.0.1', port: a.port });
  await waitFor(() => link.authed, 'the session', 4000);
  assert.deepEqual(store.read('hosts.json', []).map((h) => [h.address, h.port]), [['127.0.0.1', a.port]]);
});

test('Multi-device: a given address outlives the wait for an inbound link, and is saved at the welcome', async (t) => {
  const a = await busyHost(t, A);
  let blocked = true;
  const { link, saved } = mesh(t, { ...entry(A, 9), address: '127.0.0.2' }, { blocked: () => blocked });
  link.connect(true, { address: '127.0.0.1', port: a.port });
  assert.equal(link.ws, null);
  assert.deepEqual(saved, []);
  blocked = false;
  retry(link);
  await waitFor(() => link.authed, 'the session', 4000);
  assert.deepEqual([saved.at(-1).address, saved.at(-1).port], ['127.0.0.1', a.port]);
});

// main.js needs Electron, so its invite handler is sliced out of the source and run on a real Link.
function invited(link, server) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const code = /discovery\.on\('invite', (\(d\) => \{[\s\S]*?\n {2}\})\);/.exec(src);
  assert.ok(code, 'the invite handler is in main.js');
  return new Function('link', 'server', `return ${code[1]};`)(link, server);
}

test('main.js: an invite only asks to connect to the host that sent it, never Take over', async (t) => {
  const a = await busyHost(t, A);
  const b = await busyHost(t, B);
  const at = { [A]: a.port, [B]: b.port };
  const { link, hellos } = direct(t, [entry(A, a.port), entry(B, b.port)], { resolve: (id) => ({ address: '127.0.0.1', port: at[id] }) });
  const calls = [];
  const connect = link.connect;
  link.connect = function (...args) { calls.push(args); return connect.apply(this, args); };
  const server = { current: null, release() { throw new Error('invite must not release'); } };
  invited(link, server)({ id: B, address: '127.0.0.9', port: 9 });
  await answered(link, hellos);
  assert.deepEqual(hellos, [[B, false]]);
  assert.equal(b.user(), PHONE, 'an unauthenticated invite cannot evict a busy host');
  assert.equal(a.user(), PHONE);
  assert.deepEqual(calls, [[false, B]], 'the id only, and no takeover: the address a beacon gives is not one a person gave');
});

for (const how of ['free', 'expected']) {
  test(`main.js: an invite still connects when the host is ${how === 'free' ? 'free (e.g. just woke)' : 'expecting this Mac'}`, async (t) => {
    const a = await busyHost(t, A);
    const b = await busyHost(t, B);
    if (how === 'free') {
      b.server.release();
      await waitFor(() => !b.user(), 'the phone to be gone');
    } else b.pairing.expect(ME);
    const at = { [A]: a.port, [B]: b.port };
    const { link, hellos } = direct(t, [entry(A, a.port), entry(B, b.port)], { resolve: (id) => ({ address: '127.0.0.1', port: at[id] }) });
    invited(link, { current: null, release() { throw new Error('invite must not release'); } })({ id: B, address: '127.0.0.9', port: 9 });
    await waitFor(() => link.authed, 'the session', 4000);
    assert.deepEqual(hellos, [[B, false]]);
    assert.equal(b.user(), ME);
    assert.equal(a.user(), PHONE);
  });
}

test('main.js: an invite never releases our own session, undoes a local Disconnect, or interrupts an active link or manual Take over', async (t) => {
  const { link } = direct(t, [entry(A, 9), entry(B, 9)]);
  const calls = [];
  link.connect = (...args) => calls.push(args);

  // Hosting a phone or computer on this Mac: leave it alone.
  let released = false;
  const held = { current: { deviceId: PHONE }, release() { released = true; this.current = null; } };
  invited(link, held)({ id: B, address: '127.0.0.9', port: 9 });
  assert.equal(released, false, 'our own guest is not released');
  assert.ok(held.current);
  assert.deepEqual(calls, []);

  // Local Disconnect: an unauthenticated invite (or a wake retry) must not reconnect behind the user's back.
  link.disconnect();
  invited(link, { current: null, release() {} })({ id: B, address: '127.0.0.9', port: 9 });
  assert.deepEqual(calls, []);
  assert.deepEqual(link.stopped, { why: 'local', message: '' });
  link.stopped = null;

  // Phone grace or pending pairing (canConnect false): leave stopped state alone.
  link.canConnect = () => false;
  link.stopped = { why: P.E.RELEASED, message: '' };
  invited(link, { current: null, release() {} })({ id: B, address: '127.0.0.9', port: 9 });
  assert.deepEqual(calls, []);
  assert.deepEqual(link.stopped, { why: P.E.RELEASED, message: '' });
  link.stopped = null;
  link.canConnect = () => true;

  // Already connected as a guest: keep the live link and status.
  link.ws = { readyState: 1, close() {}, terminate() {} };
  link.status = { state: 'connected', message: '' };
  invited(link, { current: null, release() {} })({ id: B, address: '127.0.0.9', port: 9 });
  assert.deepEqual(calls, []);
  assert.equal(link.status.state, 'connected');
  link.ws = null;

  // Manual Take over retry already in flight for A: do not clobber it.
  link.takeover = true;
  link.pressedAt = Date.now();
  link.pressedId = A;
  invited(link, { current: null, release() {} })({ id: B, address: '127.0.0.9', port: 9 });
  assert.deepEqual(calls, []);
  assert.equal(link.takeover, true);
  assert.equal(link.pressedId, A);
});

// The page's Connect / Take over (ipc.js connectAgain) with a real Link.
function ipc(link) {
  const ipcMain = new EventEmitter();
  ipcMain.setMaxListeners(0);
  ipcMain.handle = () => {};
  const load = Module._load;
  Module._load = function (name) { return name === 'electron' ? { ipcMain } : load.apply(this, arguments); };
  try {
    const { setupIpc, shownHost } = require('../ipc.js');
    return { actions: setupIpc({ state: { connect: {}, permissions: {} }, server: new EventEmitter(), link }), shownHost };
  } finally {
    Module._load = load;
  }
}

test('ipc.js: Take over goes to the host the page shows as busy, asleep or taken, not the first one', async (t) => {
  const a = await busyHost(t, A);
  const b = await busyHost(t, B);
  for (const code of [P.E.BUSY, P.E.ASLEEP, P.E.REPLACED, P.E.RELEASED]) {
    const { link, hellos } = direct(t, [entry(A, a.port), entry(B, b.port)]);
    link.host = link.hosts[1];
    link._onError({ t: P.T.ERROR, code });
    link._onClose();
    const { actions, shownHost } = ipc(link);
    assert.equal(shownHost(link).id, B, code);
    let named;
    const connect = link.connect;
    link.connect = function (takeover, id) { named = id; return connect.call(this, takeover, id); };
    if (code === P.E.BUSY) { // one real dial; the others only have to name it
      actions.connectAgain();
      await answered(link, hellos);
      assert.deepEqual(hellos, [[B, true]]);
      await waitFor(() => b.user() === ME, 'the session to be ours');
      assert.equal(a.user(), PHONE);
    } else actions.connectAgain();
    assert.equal(named, B, code);
    link.stop();
  }
});

test('ipc.js: another host\'s other error leaves the busy one shown and named', (t) => {
  const { link } = direct(t, [entry(A, 9), entry(B, 9)]);
  const { shownHost } = ipc(link);
  link.host = link.hosts[1];
  link._onError({ t: P.T.ERROR, code: P.E.BUSY });
  link.host = link.hosts[0];
  link._onError({ t: P.T.ERROR, code: P.E.VERSION_MISMATCH });
  assert.ok(link.busyBy);
  assert.equal(shownHost(link).id, B);
});

test('ipc.js: Connect takes nobody over when it is not clear whom: none said anything, or after our own Disconnect', (t) => {
  const { link } = direct(t, [entry(A, 9), entry(B, 9)]);
  const { actions, shownHost } = ipc(link);
  const calls = [];
  link.connect = (...args) => calls.push(args);
  actions.connectAgain();
  link.host = link.hosts[1];
  link._onError({ t: P.T.ERROR, code: P.E.BUSY });
  link.disconnect(); // the page shows Disconnected now, not what B said earlier
  actions.connectAgain();
  assert.deepEqual(calls.map(([takeover, id]) => [takeover, id || null]), [[false, null], [false, null]]);
  actions.connectAgain(B); // the menu bar item names one
  assert.deepEqual(calls.at(-1), [true, B]);
  actions.connectAgain('gone');
  assert.deepEqual(calls.at(-1), [false, null]);
  link.stopped = null;
  assert.equal(shownHost(link).id, B);
  link.hosts = [link.hosts[0]];
  assert.equal(shownHost(link), null);
  actions.connectAgain(B); // the item still open on B: never the next one
  assert.deepEqual(calls.at(-1), [false, null]);
  actions.connectAgain(); // the only one left
  assert.deepEqual(calls.at(-1), [true, A]);
});

test('main.js: the menu bar names the host its Take Over goes to', (t) => {
  const { link } = direct(t, [entry(A, 9), entry(B, 9)]);
  const { shownHost } = ipc(link);
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const code = src.slice(src.indexOf('function updateTray() {'), src.indexOf('app.whenReady().then'));
  let label = '';
  let item = null;
  const named = [];
  const context = {
    link, shownHost, state: { client: null, found: [] }, settings: store.loadSettings(), id: { macName: 'me' }, updates: null,
    svc: { phoneViews: { list: () => [] }, kvm: {}, pcView: {} }, tray: { setToolTip() {}, setContextMenu() {} }, trayKey: '',
    Menu: { buildFromTemplate: (x) => x }, P, CL: require('../../shared/cursorlock.js'), trayMenu: { template: (m) => { item = m.again; label = item && item.label; return []; } },
    t: (text, vars = {}) => text.replace(/\{(\w+)\}/g, (_, k) => vars[k]), rezumeItems: () => [], displayMode: () => 'mirror',
    actions: { connectAgain: (id) => named.push(id) }, app: {}, modulesAtStart: [], applyAppMenu() {}, showWindow() {}, showUpdateWindow() {}, shareAs() {},
  };
  const update = vm.runInNewContext(code + '\nupdateTray;', context);
  link.host = link.hosts[1];
  link._onError({ t: P.T.ERROR, code: P.E.BUSY });
  update();
  assert.equal(label, 'Take Over b');
  link.saidBy = A; // the other one says so next: the label follows
  update();
  assert.equal(label, 'Take Over a');
  item.click();
  link.saidBy = B;
  link.busyBy = '';
  link.disconnect(); // about no host in particular: the item goes to the one it names
  update();
  assert.equal(label, 'Connect to a');
  item.click();
  assert.deepEqual(named, [A, A]);
});

test('Direct: a busy fallback host does not starve retries to the pressed host within PRESS_MS', async (t) => {
  const time = clock(t);
  const b = await busyHost(t, B);
  const portA = await freePort();
  const { link, hellos } = direct(t, [entry(A, portA), entry(B, b.port)], { resolve: (id) => (id === B ? { address: '127.0.0.1', port: b.port } : null) });
  link.connect(true, A);
  await failed(link); // dial 1: A is offline
  retry(link); // dial 2: falls back to visible B without takeover
  await answered(link, hellos, 1);
  assert.deepEqual(hellos, [[B, false]]);
  assert.equal(b.user(), PHONE);
  // B's BUSY must not slow retries to 10 s while A's press is still live.
  clearTimeout(link.timers.reconnect);
  const delays = [];
  const real = global.setTimeout;
  t.mock.method(global, 'setTimeout', (fn, ms, ...rest) => { delays.push(ms); return real(fn, ms, ...rest); });
  link._scheduleReconnect();
  clearTimeout(link.timers.reconnect);
  assert.ok(delays[0] < 10000, `expected normal backoff, got ${delays[0]} ms`);
  // A returns at 8 s without discovery: the next retry reaches A and takes it over.
  time.pass(8000);
  const a = await busyHost(t, A, portA);
  retry(link);
  await answered(link, hellos, 2);
  assert.deepEqual(hellos, [[B, false], [A, true]]);
  await waitFor(() => a.user() === ME, 'A to be ours');
  assert.equal(b.user(), PHONE);
});

for (const [name, make] of [
  ['Direct', (t, port, dead) => direct(t, [entry(A, port)], { resolve: (id) => (id === A ? { address: '127.0.0.1', port: dead } : null) })],
  ['Multi-device', (t, port, dead) => mesh(t, entry(A, port), { resolveAddress: (id) => (id === A ? { address: '127.0.0.1', port: dead } : null) })],
]) {
  test(`${name}: a stale discovery address where nothing answers falls back to the stored address while discovery still caches it`, async (t) => {
    fastRetries(t);
    const a = await busyHost(t, A);
    const dead = await freePort();
    const { link, hellos } = make(t, a.port, dead);
    link.connect(true, name === 'Direct' ? { id: A, address: '127.0.0.1', port: dead } : { address: '127.0.0.1', port: dead });
    await answered(link, hellos);
    assert.deepEqual(hellos, [[A, true]]);
    await waitFor(() => a.user() === ME, 'the stored address to take over');
  });
}

test('ui-overview.js / link.view() / ipc.js: Take over uses the displayed host id even if another host reports busy before the click', async (t) => {
  const a = await busyHost(t, A);
  const b = await busyHost(t, B);
  const { link, hellos } = direct(t, [entry(A, a.port), entry(B, b.port)]);
  const { actions } = ipc(link);
  // A reports busy; UI snapshots link.view() and binds Take over to A.
  link.host = link.hosts[0];
  link._onError({ t: P.T.ERROR, code: P.E.BUSY, message: 'In use by Phone' });
  const shown = link.view().status.forHost;
  assert.equal(shown, A);
  // Before the click arrives, an automatic retry hits B which also reports busy.
  link.host = link.hosts[1];
  link._onError({ t: P.T.ERROR, code: P.E.BUSY, message: 'In use by Phone' });
  assert.equal(link.view().status.forHost, B);
  // The already-rendered Take over button still passes A, never taking over B.
  actions.connectAgain(shown);
  await answered(link, hellos);
  assert.deepEqual(hellos, [[A, true]]);
  await waitFor(() => a.user() === ME, 'A to be ours');
  assert.equal(b.user(), PHONE, 'B keeps its phone');
  // Verify ui-overview.js passes g.status.forHost to api.connectAgain.
  const src = fs.readFileSync(path.join(__dirname, '..', 'ui-overview.js'), 'utf8');
  assert.match(src, /forHost[\s\S]*?api\.connectAgain\(/);
});

test('ipc.js: two-way Direct Connect follows up an ignored invite with an authenticated dial, and cancels on disconnect or welcome', async (t) => {
  const b = await busyHost(t, B);
  const { link, hellos } = direct(t, [entry(B, b.port)]);
  const server = new EventEmitter();
  const invitedAddrs = [];
  const expected = [];
  const ipcMain = new EventEmitter();
  ipcMain.setMaxListeners(0);
  ipcMain.handle = () => {};
  const load = Module._load;
  Module._load = function (name) { return name === 'electron' ? { ipcMain } : load.apply(this, arguments); };
  let actions;
  try {
    const { setupIpc } = require('../ipc.js');
    actions = setupIpc({
      state: { connect: {}, permissions: {} },
      server,
      link,
      pairing: { list: () => [{ id: B, name: 'b', os: P.OS.MAC }], expect: (id) => expected.push(id), forget() {} },
      discovery: { get: (id) => (id === B ? { id: B, name: 'b', os: P.OS.MAC, address: '127.0.0.1', port: b.port } : null), invite: (addr) => invitedAddrs.push(addr) },
      terminal: { forget() {} },
      pushState() {},
    });
  } finally {
    Module._load = load;
  }

  const checkCancelled = cancelledInvite(t, link);
  // Case 1: Disconnect cancels the pending follow-up dial.
  server.disconnect = () => {};
  actions.pairWith(B);
  assert.deepEqual(invitedAddrs, ['127.0.0.1']);
  assert.deepEqual(expected, [B]);
  actions.disconnect();
  await checkCancelled();
  assert.deepEqual(hellos, [], 'disconnect cancelled the follow-up dial');

  // Case 2: Incoming client (welcome from B, or another device C connecting) cancels the follow-up dial.
  actions.pairWith(B);
  server.emit('client', { deviceId: B });
  await checkCancelled();
  assert.deepEqual(hellos, [], 'client event cancelled the follow-up dial');

  // Case 3: Invite is ignored (e.g. peer hosts a phone): follow-up dials with takeover and connects.
  actions.pairWith(B);
  t.mock.timers.tick(1500); // expire only the invite, then use real timers for TLS
  t.mock.timers.reset();
  await waitFor(() => link.authed, 'authenticated follow-up dial to connect', 4000);
  assert.deepEqual(hellos, [[B, true]]);
  await waitFor(() => b.user() === ME, 'B to be ours');
});

test('ipc.js: follow-up and 800 ms release delay cancel when superseded, when another device connects, or after sleep past PRESS_MS', async (t) => {
  const b = await busyHost(t, B);
  const { link, hellos } = direct(t, [entry(B, b.port)]);
  const server = new EventEmitter();
  let released = 0;
  server.server = { current: { deviceId: PHONE }, release() { released++; this.current = null; } };
  server.disconnect = () => {};
  const ipcMain = new EventEmitter();
  ipcMain.setMaxListeners(0);
  ipcMain.handle = () => {};
  const load = Module._load;
  Module._load = function (name) { return name === 'electron' ? { ipcMain } : load.apply(this, arguments); };
  let actions;
  try {
    const { setupIpc } = require('../ipc.js');
    actions = setupIpc({
      state: { connect: {}, permissions: {} },
      server,
      link,
      pairing: { list: () => [{ id: B, name: 'b', os: P.OS.MAC }], expect() {}, forget() {} },
      discovery: { get: (id) => (id === B ? { id: B, name: 'b', os: P.OS.MAC, address: '127.0.0.1', port: b.port } : null), invite() {} },
      terminal: { forget() {} },
      pushState() {},
    });
  } finally {
    Module._load = load;
  }

  // Superseded during a slow phone close: disconnect cancels the pending switch to B.
  let holdPhone = true;
  link.canConnect = () => !holdPhone;
  server.server = {
    current: { deviceId: PHONE, released: false },
    release() { this.current.released = true; },
  };
  link.inbound = () => server.server.current;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  actions.pairWith(B);
  t.mock.timers.tick(1500);
  assert.ok(server.server.current.released, 'follow-up to release current session');
  const dial = t.mock.method(link, '_connect');
  actions.disconnect(); // cancels while phone socket is still closing
  holdPhone = false;
  server.server.current = null;
  link.poke();
  t.mock.timers.tick(450); // past the 300 ms poke, before discarding any pending timers
  t.mock.timers.reset();
  assert.equal(dial.mock.callCount(), 0, 'disconnect prevented even starting a dial');
  assert.deepEqual(hellos, [], 'superseded switch never fired after disconnect');
  link.canConnect = () => true;
  link.inbound = () => null;

  const checkCancelled = cancelledInvite(t, link);
  // Newly connected device C while idle: follow-up does not release C.
  server.server = { current: null, release() { released++; this.current = null; } };
  released = 0;
  actions.pairWith(B);
  const newPeer = { deviceId: A };
  server.server.current = newPeer;
  server.emit('client', newPeer);
  await checkCancelled();
  assert.equal(released, 0, 'newly connected device is never released');
  assert.deepEqual(hellos, []);

  // Sleep past PRESS_MS during the 1500 ms invite wait: follow-up expires instead of starting a fresh window.
  const time = clock(t);
  server.server.current = null;
  actions.pairWith(B);
  time.pass(LATER);
  await checkCancelled();
  assert.deepEqual(hellos, [], 'expired follow-up does not dial with a fresh takeover window');
});

test('Direct: switching to another saved host retires the current guest session first', async (t) => {
  const a = await busyHost(t, A);
  const b = await busyHost(t, B);
  const { link, hellos } = direct(t, [entry(A, a.port), entry(B, b.port)]);
  link.connect(true, A);
  await waitFor(() => link.authed && link.host.id === A, 'connected to A', 4000);
  link.connect(true, B);
  await waitFor(() => link.authed && link.host.id === B, 'switched to B', 4000);
  assert.deepEqual(hellos, [[A, true], [B, true]]);
  await waitFor(() => b.user() === ME, 'B to be ours');
});

test('Direct Peer: disconnecting a two-way inbound Mac stops our guest link so close does not dial it back', async (t) => {
  const { Peer } = require('../peer.js');
  const tls = loadTestCert();
  store.write('paired.json', [{ id: A, name: 'a', os: P.OS.MAC, tokenHash: P.sha256Hex('tok-a') }]);
  const srv = new Server(tls, { hold: true });
  srv.https.listen(0, '127.0.0.1');
  await once(srv.https, 'listening');
  t.after(() => closeDirect(srv));
  new Pairing(srv, { macId: ME, macName: 'me', fp: tls.fp }, {});
  const { link } = direct(t, [entry(A, await freePort())], { canConnect: () => !srv.current });
  const peer = new Peer(srv, link);
  const { client } = await hello(srv.https.address().port, { id: A, name: 'a', os: P.OS.MAC, token: 'tok-a' });
  t.after(() => client.close());
  await waitFor(() => srv.current && srv.current.deviceId === A, 'inbound A connected');
  const dials = [];
  link._connect = (mode, host) => dials.push(host && host.id);
  peer.disconnect();
  await sleep(450); // past server.on('closed') -> link.poke() 300 ms timer
  assert.deepEqual(link.stopped, { why: 'local', message: '' });
  assert.deepEqual(dials, [], 'disconnecting inbound two-way Mac must not dial it back');
});

test('Multi-device: stale discovery + failing Tailscale address still falls back to stored LAN address', async (t) => {
  fastRetries(t);
  const Tailnet = require('../../shared/tailnet.js');
  const a = await busyHost(t, A);
  const deadSeen = await freePort();
  const deadTail = await freePort();
  // Simulate this Mac being on Tailscale while the host's tail address fails fast (localhost != 127.0.0.1).
  t.mock.method(Tailnet, 'pick', ({ address, seen, tail, attempt }) => {
    if (seen) return seen.address;
    if (tail && tail.length && attempt % 2 === 1) return 'localhost'; // odd attempt: unreachable tail alternate
    return address; // even attempt: stored LAN address
  });
  const host = { ...entry(A, a.port), tail: ['100.64.0.99'] };
  const { link, hellos } = mesh(t, host, {
    resolveAddress: (id) => (id === A ? { address: '127.0.0.1', port: deadSeen } : null),
  });
  const origConnect = link._connect.bind(link);
  link._connect = function (mode) {
    if (this.dialAt === 'localhost') this.dialPort = deadTail;
    return origConnect(mode);
  };
  link.connect(true, { address: '127.0.0.1', port: deadSeen });
  // Attempt 0: stale discovery (deadSeen) -> fails; Attempt 1: tail (localhost:deadTail) -> fails; Attempt 2: stored LAN (a.port) -> succeeds!
  await waitFor(() => link.authed, 'stored LAN address after stale discovery and dead tail', 7000);
  assert.deepEqual(hellos, [[A, true]]);
  await waitFor(() => a.user() === ME, 'A to be ours');
});

test('Direct: failing offline host A does not wipe stale discovery exclusion for host B', async (t) => {
  const time = clock(t);
  const b = await busyHost(t, B);
  const deadA = await freePort();
  const deadB = await freePort();
  const { link, hellos } = direct(t, [entry(B, b.port), entry(A, deadA)], {
    resolve: (id) => (id === B ? { address: '127.0.0.1', port: deadB } : null),
  });
  link.connect(true, A);
  await failed(link); // dial 1: A offline
  link.lastError = '';
  retry(link); // dial 2: falls back to B at stale deadB -> fails, records deadB in silentSeen[B]
  await failed(link);
  assert.equal(link.host.id, B);
  link.lastError = '';
  retry(link); // dial 3: retries A at deadA -> fails, must NOT clear silentSeen[B]
  await failed(link);
  assert.equal(link.host.id, A);
  time.pass(LATER); // press ends; normal reconnect tries B
  const dials = [];
  const connect = link._connect;
  link._connect = function (mode, host, at, seen) {
    dials.push([host.id, seen ? seen.port : host.port]);
    return connect.call(this, mode, host, at, seen);
  };
  link.lastError = '';
  retry(link); // dial 4: B's stale deadB is still excluded -> goes directly to B's stored b.port
  await answered(link, hellos);
  assert.deepEqual(dials, [[B, b.port]], 'dial 4 must skip deadB and dial stored b.port directly');
  assert.deepEqual(hellos, [[B, false]]);
});

test('Direct: a reachable second host B is not excluded after its discovery address fails once with offline A first', async (t) => {
  const b = await busyHost(t, B);
  const deadA = await freePort();
  const deadB = await freePort();
  const { link, hellos } = direct(t, [entry(A, deadA), entry(B, b.port)], {
    resolve: (id) => (id === B ? { address: '127.0.0.1', port: deadB } : null),
  });
  retry(link); // dial 1: B is in sight -> tries deadB -> fails, records deadB in silentSeen[B]
  await failed(link);
  assert.equal(link.host.id, B);
  link.lastError = '';
  retry(link); // dial 2: B is STILL in sight -> skips deadB -> dials B's stored b.port directly!
  await answered(link, hellos);
  assert.deepEqual(hellos, [[B, false]]);
  assert.equal(link.host.id, B);
});

test('ipc.js: superseded connectAddress lookup does not disconnect a newer session, and sleep expires it', async (t) => {
  const a = await busyHost(t, A);
  const b = await busyHost(t, B);
  const { link, hellos } = direct(t, [entry(A, a.port), entry(B, b.port)]);
  const server = new EventEmitter();
  let resolveAsk;
  const ipcMain = new EventEmitter();
  ipcMain.setMaxListeners(0);
  ipcMain.handle = () => {};
  const load = Module._load;
  Module._load = function (name) { return name === 'electron' ? { ipcMain } : load.apply(this, arguments); };
  let actions;
  try {
    const { setupIpc } = require('../ipc.js');
    actions = setupIpc({
      state: { connect: {}, permissions: {}, addresses: [] },
      server,
      link,
      pairing: { list: () => [], expect() {}, clearExpect() {}, forget() {} },
      discovery: { ask: () => new Promise((r) => { resolveAsk = r; }), get: () => null, invite() {} },
      terminal: { forget() {} },
      pushState() {},
    });
  } finally {
    Module._load = load;
  }

  // Start connectAddress(B), then connect to A while ask() is still pending.
  const p1 = actions.connectAddress('127.0.0.1');
  link.connect(true, A);
  await waitFor(() => link.authed && link.host.id === A, 'connected to A', 4000);
  server.emit('client', link.ctx);
  resolveAsk({ id: B, name: 'b', os: P.OS.MAC, address: '127.0.0.1', port: b.port });
  await p1;
  await sleep(100);
  assert.equal(link.host.id, A, 'superseded connectAddress must not disconnect A');
  assert.deepEqual(hellos, [[A, true]]);

  // Sleep past PRESS_MS during discovery.ask: expired lookup must not send takeover.
  const time = clock(t);
  link.disconnect();
  const p2 = actions.connectAddress('127.0.0.1');
  time.pass(LATER);
  resolveAsk({ id: B, name: 'b', os: P.OS.MAC, address: '127.0.0.1', port: b.port });
  await p2;
  await sleep(100);
  assert.deepEqual(hellos, [[A, true]], 'slept-past connectAddress must not dial with takeover');
});

test('ipc.js + pairing.js: cancelling a pending invite revokes pairing.expected, and expected expires at PRESS_MS', async (t) => {
  const time = clock(t);
  store.write('paired.json', [
    { id: A, name: 'a', os: P.OS.MAC, tokenHash: P.sha256Hex('tok-a') },
    { id: B, name: 'b', os: P.OS.MAC, tokenHash: P.sha256Hex('tok-b') },
  ]);
  const tls = loadTestCert();
  const srv = new Server(tls, { hold: true });
  srv.https.listen(0, '127.0.0.1');
  await once(srv.https, 'listening');
  t.after(() => closeDirect(srv));
  const pairing = new Pairing(srv, { macId: ME, macName: 'me', fp: tls.fp }, {});
  const { link } = direct(t, [entry(B, 9)]);
  const server = new EventEmitter();
  server.server = srv;
  server.disconnect = () => {};
  const ipcMain = new EventEmitter();
  ipcMain.setMaxListeners(0);
  ipcMain.handle = () => {};
  const load = Module._load;
  Module._load = function (name) { return name === 'electron' ? { ipcMain } : load.apply(this, arguments); };
  let actions;
  try {
    const { setupIpc } = require('../ipc.js');
    actions = setupIpc({
      state: { connect: {}, permissions: {} },
      server,
      link,
      pairing,
      discovery: { get: (id) => (id === B ? { id: B, name: 'b', os: P.OS.MAC, address: '127.0.0.1', port: 9 } : null), invite() {} },
      terminal: { forget() {} },
      pushState() {},
    });
  } finally {
    Module._load = load;
  }

  // Request B, then A connects: pairing.expected must be cleared so B's plain hello gets BUSY.
  actions.pairWith(B);
  assert.ok(pairing.expected && pairing.expected.id === B);
  const { client: cA } = await hello(srv.https.address().port, { id: A, name: 'a', os: P.OS.MAC, token: 'tok-a' });
  t.after(() => cA.close());
  server.emit('client', srv.current);
  assert.equal(pairing.expected, null, 'client event revoked pairing.expected');

  // Even without cancel, pairing.expected expires after PRESS_MS (15 s), not 60 s.
  actions.pairWith(B);
  assert.ok(pairing.expected && pairing.expected.id === B);
  time.pass(20 * 1000);
  const res = await hello(srv.https.address().port, { id: B, name: 'b', os: P.OS.MAC, token: 'tok-b' });
  t.after(() => res.client.close());
  assert.equal(res.reply.t, P.T.ERROR);
  assert.equal(res.reply.code, P.E.BUSY);
  assert.equal(srv.current.deviceId, A);
  actions.disconnect();
});

test('ipc.js: switching from a phone to B reserves B immediately so poke() dials B, not discovery-first A', async (t) => {
  const a = await busyHost(t, A);
  const b = await busyHost(t, B);
  let phone = { deviceId: PHONE, released: false };
  const { link, hellos } = direct(t, [entry(A, a.port), entry(B, b.port)], {
    canConnect: () => !phone,
    inbound: () => phone,
    resolve: (id) => (id === A ? { address: '127.0.0.1', port: a.port } : null),
  });
  const server = new EventEmitter();
  server.server = {
    get current() { return phone; },
    release() {
      phone.released = true;
      setTimeout(() => { phone = null; link.poke(); }, 30); // phone closes before 800 ms and pokes
    },
  };
  const ipcMain = new EventEmitter();
  ipcMain.setMaxListeners(0);
  ipcMain.handle = () => {};
  const load = Module._load;
  Module._load = function (name) { return name === 'electron' ? { ipcMain } : load.apply(this, arguments); };
  let actions;
  try {
    const { setupIpc } = require('../ipc.js');
    actions = setupIpc({
      state: { connect: {}, permissions: {} },
      server,
      link,
      pairing: { list: () => [], expect() {}, clearExpect() {}, forget() {} },
      discovery: { get: (id) => (id === B ? { id: B, name: 'b', os: P.OS.MAC, address: '127.0.0.1', port: b.port } : null), invite() {} },
      terminal: { forget() {} },
      pushState() {},
    });
  } finally {
    Module._load = load;
  }

  actions.pairWith(B);
  await waitFor(() => link.authed && link.host.id === B, 'poke() to dial B, not A', 4000);
  assert.deepEqual(hellos, [[B, true]]);
  await waitFor(() => b.user() === ME, 'B to be ours');
  assert.equal(a.user(), PHONE, 'A was never dialled or taken over');
});

test('Direct: switching from two-way Mac A to B refuses A\'s reverse poke while B\'s first address fails, and still allows B', async (t) => {
  t.after(startClock()); // Keep the full backoff between the failed and stored addresses.
  const a = await busyHost(t, A);
  const b = await busyHost(t, B);
  const deadB = await freePort();
  store.write('paired.json', [
    { id: A, name: 'a', os: P.OS.MAC, tokenHash: P.sha256Hex('tok-a') },
    { id: B, name: 'b', os: P.OS.MAC, tokenHash: P.sha256Hex('tok-b') },
  ]);
  const tls = loadTestCert();
  const srv = new Server(tls, { hold: true });
  srv.https.listen(0, '127.0.0.1');
  await once(srv.https, 'listening');
  t.after(() => closeDirect(srv));
  const { link, hellos } = direct(t, [entry(A, a.port), entry(B, b.port)], {
    canConnect: () => !srv.current,
    inbound: () => srv.current,
    resolve: (id) => (id === B ? { address: '127.0.0.1', port: deadB } : null),
  });
  new Pairing(srv, { macId: ME, macName: 'me', fp: tls.fp }, {
    busy: (peerId) => !!link.ctx || (!!peerId && link.switchingFrom(peerId)),
    yieldTo: () => link.stop(),
  });
  link.connect(true, A);
  await waitFor(() => link.authed && link.host.id === A, 'connected to A', 4000);

  // Switch to B while B's discovery address deadB fails: A's reverse poke must get BUSY so B's stored address succeeds.
  link.connect(true, { id: B, address: '127.0.0.1', port: deadB });
  const res = await hello(srv.https.address().port, { id: A, name: 'a', os: P.OS.MAC, token: 'tok-a' });
  t.after(() => res.client.close());
  assert.equal(res.reply.t, P.T.ERROR);
  assert.equal(res.reply.code, P.E.BUSY);
  assert.equal(srv.current, null, 'A reverse poke was refused while switching to B');
  assert.equal(link.switchingFrom(B), false, 'B itself is not blocked from dialling us');
  await waitFor(() => link.authed && link.host.id === B, 'B stored address to succeed', 5000);
  assert.deepEqual(hellos, [[A, true], [B, true]]);
  await waitFor(() => b.user() === ME, 'B to be ours');
});

test('Multi-device ipc.js: sleep past PRESS_MS during dialAfterInvite expires instead of sending takeover', async (t) => {
  const time = clock(t);
  const b = await busyHost(t, B);
  const { link, hellos } = mesh(t, entry(B, b.port));
  const ipcMain = new EventEmitter();
  ipcMain.setMaxListeners(0);
  ipcMain.handle = () => {};
  const load = Module._load;
  Module._load = function (name) { return name === 'electron' ? { ipcMain } : load.apply(this, arguments); };
  let actions;
  try {
    const { setupIpc } = require('../mesh/ipc.js');
    actions = setupIpc({
      state: { connect: {}, permissions: {}, addresses: [] },
      server: { server: { clients: new Map(), sockets: [] } },
      link: { hosts: [entry(B, b.port)], list: () => [link], get: (id) => (id === B ? link : null) },
      pairing: { list: () => [{ id: B, name: 'b', os: P.OS.MAC }] },
      discovery: { get: (id) => (id === B ? { id: B, name: 'b', os: P.OS.MAC, address: '127.0.0.1', port: b.port } : null), invite() {} },
      hub: { bus: { onPeer() {} } },
      pushState() {},
    });
  } finally {
    Module._load = load;
  }
  const checkCancelled = cancelledInvite(t, link);
  actions.pairWith(B);
  time.pass(LATER);
  await checkCancelled();
  assert.deepEqual(hellos, [], 'expired Mesh follow-up must not dial with takeover');
  assert.equal(link.authed, false);
});

test('ipc.js: starting a newer Connect cancels a previous phone-switch reservation on link and clears cancelled connectAddress busy state', async (t) => {
  const a = await busyHost(t, A);
  const b = await busyHost(t, B);
  let phone = { deviceId: PHONE, released: false };
  const { link, hellos } = direct(t, [entry(A, a.port), entry(B, b.port)], {
    canConnect: () => !phone,
    inbound: () => phone,
  });
  const server = new EventEmitter();
  server.disconnect = () => {};
  server.server = {
    get current() { return phone; },
    release() { phone.released = true; },
  };
  let resolveAsk;
  const connectState = {};
  const ipcMain = new EventEmitter();
  ipcMain.setMaxListeners(0);
  ipcMain.handle = () => {};
  const load = Module._load;
  Module._load = function (name) { return name === 'electron' ? { ipcMain } : load.apply(this, arguments); };
  let actions;
  try {
    const { setupIpc } = require('../ipc.js');
    actions = setupIpc({
      state: { connect: connectState, permissions: {}, addresses: [] },
      server,
      link,
      pairing: { list: () => [{ id: A, name: 'a', os: P.OS.MAC }], expect() {}, clearExpect() {}, forget() {} },
      discovery: {
        ask: () => new Promise((r) => { resolveAsk = r; }),
        get: (id) => (id === B ? { id: B, name: 'b', os: P.OS.MAC, address: '127.0.0.1', port: b.port }
          : id === A ? { id: A, name: 'a', os: P.OS.MAC, address: '127.0.0.1', port: a.port } : null),
        invite() {},
      },
      terminal: { forget() {} },
      pushState() {},
    });
  } finally {
    Module._load = load;
  }

  // Switch from phone to B reserves B, then before phone closes user chooses two-way A: B's reservation must be cleared!
  actions.pairWith(B);
  assert.equal(link.takeover, true);
  assert.equal(link.pressedId, B);
  actions.pairWith(A);
  assert.equal(link.takeover, false, 'newer Connect cancelled previous B reservation');
  assert.equal(link.pressedId, null);
  phone = null;
  link.poke();
  await sleep(450);
  assert.ok(!hellos.some(([id, take]) => id === B && take), 'B must never be taken over after superseded by A');
  actions.disconnect();

  // connectAddress cancelled by an incoming client must clear connectState.busy so the UI is not stuck disabled.
  const p = actions.connectAddress('127.0.0.1');
  assert.equal(connectState.busy, true);
  server.emit('client', { deviceId: A });
  assert.equal(connectState.busy, false, 'client event cleared cancelled connectAddress busy state');
  resolveAsk({ id: B, name: 'b', os: P.OS.MAC, address: '127.0.0.1', port: b.port });
  await p;
  assert.equal(connectState.busy, false);
});

for (const how of ['asleep', 'in use']) {
  test(`Direct: automatic reconnect stays with the first host in sight while it is down, so one that is ${how} cannot hold it back`, async (t) => {
    const b = await busyHost(t, B);
    if (how === 'asleep') b.server.asleep = true;
    const stored = await freePort();
    const ports = { [A]: await freePort(), [B]: b.port }; // where discovery sees them
    const { link, hellos } = direct(t, [entry(A, stored), entry(B, b.port)], { resolve: (id) => ({ address: '127.0.0.1', port: ports[id] }) });
    for (let i = 0; i < 4; i++) { // both of A's addresses, twice
      link.lastError = '';
      retry(link);
      await waitFor(() => !link.ws && (link.lastError || link.asleep), 'the retry to end', 4000);
    }
    assert.deepEqual(hellos, [], 'B is not asked');
    const a = await busyHost(t, A, stored); // A is back, and free
    a.server.release();
    await waitFor(() => !a.user(), 'the phone to be gone');
    for (let i = 0; i < 2 && !link.authed; i++) {
      link.lastError = '';
      retry(link);
      await waitFor(() => link.authed || (!link.ws && link.lastError), 'the retry to end', 4000);
    }
    assert.deepEqual(hellos, [[A, false]]);
    assert.equal(link.authed, true);
  });
}

test('Direct: forgetting the host that said busy takes its word with it, also while another one is dialled', async (t) => {
  const a = await busyHost(t, A);
  const { link, hellos } = direct(t, [entry(A, a.port), entry(B, await freePort())]);
  retry(link);
  await answered(link, hellos);
  assert.ok(link.view().status.busy);
  link._connect('session', link.hosts[1]); // B's turn
  await failed(link);
  link.forget(A);
  assert.equal(link.view().status.busy, '', 'the page offers no Take over of B for what A said');
});

test('ipc.js: Forget during a connectAddress lookup cancels it and clears its busy state', async (t) => {
  const b = await busyHost(t, B);
  const { link, hellos } = direct(t, [entry(A, 9), entry(B, b.port)]);
  const state = {};
  let resolveAsk;
  const ipcMain = new EventEmitter();
  ipcMain.setMaxListeners(0);
  ipcMain.handle = () => {};
  const load = Module._load;
  Module._load = function (name) { return name === 'electron' ? { ipcMain } : load.apply(this, arguments); };
  let actions;
  try {
    const { setupIpc } = require('../ipc.js');
    actions = setupIpc({
      state: { connect: state, permissions: {}, addresses: [] },
      server: new EventEmitter(),
      link,
      pairing: { list: () => [], expect() {}, clearExpect() {}, forget() {} },
      discovery: { ask: () => new Promise((r) => { resolveAsk = r; }), get: () => null, invite() {} },
      terminal: { forget() {} },
      pushState() {},
    });
  } finally {
    Module._load = load;
  }
  const lookup = actions.connectAddress('127.0.0.1');
  assert.equal(state.busy, true);
  actions.forgetHost(A);
  assert.equal(state.busy, false, 'the window lets Connect be pressed again');
  resolveAsk({ id: B, name: 'b', os: P.OS.MAC, address: '127.0.0.1', port: b.port });
  await lookup;
  assert.ok(!hellos.some(([, take]) => take), 'the cancelled lookup takes nobody over');
  assert.equal(link.pressedId, null);
});

test('pairing.js: a deferred invited hello waiting on fx2Wait does not replace a phone that connected meanwhile', async (t) => {
  store.write('paired.json', [
    { id: B, name: 'b', os: P.OS.MAC, tokenHash: P.sha256Hex('tok-b') },
    { id: PHONE, name: 'Phone', os: P.OS.ANDROID, tokenHash: P.sha256Hex('ph') },
  ]);
  const tls = loadTestCert();
  const srv = new Server(tls, { hold: true });
  let releaseFx2;
  srv.fxOn = true;
  srv.fx2Wait = () => new Promise((r) => { releaseFx2 = r; });
  srv.fx2Port = () => 0;
  srv.https.listen(0, '127.0.0.1');
  await once(srv.https, 'listening');
  t.after(() => closeDirect(srv));
  const pairing = new Pairing(srv, { macId: ME, macName: 'me', fp: tls.fp }, {});
  pairing.expect(B);

  // B answers the invite and parks on fx2Wait (hello carries fx: 1, fx2: 1).
  const { rawConnect } = require('../mesh/test/lib/mesh.js');
  const cB = await rawConnect(srv.https.address().port);
  t.after(() => cB.close());
  cB.send({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: B, name: 'b', os: P.OS.MAC, token: 'tok-b', fx: 1, fx2: 1 });
  const bReplyP = cB.until((m) => m.t === P.T.WELCOME || m.t === P.T.ERROR);
  await waitFor(() => !!releaseFx2, 'B parked on fx2Wait');

  // A phone connects meanwhile (without fx2) and takes ownership; pairing.clearExpect() also runs.
  const { client: cPhone } = await hello(srv.https.address().port, { id: PHONE, name: 'Phone', os: P.OS.ANDROID, token: 'ph' });
  t.after(() => cPhone.close());
  pairing.clearExpect();
  assert.equal(srv.current.deviceId, PHONE);

  // fx2Wait finishes: B's deferred invited welcome must be refused BUSY, leaving PHONE connected!
  releaseFx2();
  const bReply = await bReplyP;
  assert.equal(bReply.t, P.T.ERROR);
  assert.equal(bReply.code, P.E.BUSY);
  assert.equal(srv.current.deviceId, PHONE, 'phone keeps its session');
});

for (const how of ['disconnect', 'forgetHost', 'forgetPeer', 'forget']) test(`Multi-device ipc.js: ${how} cancels an in-flight connectAddress lookup and clears busy state`, async (t) => {
  const b = await busyHost(t, B);
  const { link, hellos } = mesh(t, entry(B, b.port));
  let resolveAsk;
  const connectState = {};
  const pairings = [];
  const ipcMain = new EventEmitter();
  ipcMain.setMaxListeners(0);
  ipcMain.handle = () => {};
  const load = Module._load;
  Module._load = function (name) { return name === 'electron' ? { ipcMain } : load.apply(this, arguments); };
  let actions;
  try {
    const { setupIpc } = require('../mesh/ipc.js');
    actions = setupIpc({
      state: { connect: connectState, permissions: {}, addresses: [] },
      server: { current: null, disconnect() {}, server: { clients: new Map(), sockets: [] } },
      link: { hosts: [entry(B, b.port)], list: () => [link], get: (id) => (id === B ? link : null), forget() {}, startPairing: () => pairings.push(B) },
      pairing: { list: () => [{ id: B, name: 'b', os: P.OS.MAC }] },
      discovery: { ask: () => new Promise((r) => { resolveAsk = r; }), get: () => null, invite() {} },
      hub: { bus: { onPeer() {} }, forgetPeer() {}, keepOut() {} },
      kvm: { forgetDevice() {} },
      terminal: { forget() {} },
      pushState() {},
    });
  } finally {
    Module._load = load;
  }

  const checkCancelled = cancelledInvite(t, link);
  const p = actions.connectAddress('127.0.0.1');
  assert.equal(connectState.busy, true);
  actions[how](B);
  assert.equal(connectState.busy, false, `${how} cleared lookup busy state`);
  resolveAsk({ id: B, name: 'b', os: P.OS.MAC, address: '127.0.0.1', port: b.port });
  await p;
  await checkCancelled();
  assert.deepEqual(hellos, [], 'cancelled Mesh connectAddress never triggered follow-up takeover');
  assert.deepEqual(pairings, [], 'nor a new pairing');
});

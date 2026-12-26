// TwinDesk — GPL-3.0, see LICENSE.
// Direct: a device that is forgotten or disconnected and never answers the close keeps its socket open
// for up to a second more. Its input lane (UDP, beside the socket) and its fast-files token (HTTPS, the
// files engine's too) end at once. A Take over ends the file the old device was sending, although a
// session is there again when the old one closes. What was already running then (a TwinDesk Drive file
// either way, a fast-files PUT) is cut at the same moment, and another device's goes on.
// The real Server, Pairing, Peer and Drop on loopback, with raw clients.
// Run with: node --test mac/test/session-end-now.test.js
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs');
const https = require('node:https');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

process.env.TWINDESK_NO_FX2 = '1'; // the files engine is not the subject
delete process.env.TWINDESK_NO_IL;

const P = require('../../shared/protocol.js');
const { InputLane } = require('../../shared/inputlane.js');
const store = require('../store.js');
const { Server } = require('../server.js');
const { Pairing } = require('../pairing.js');
const { Peer } = require('../peer.js');
const { loadTestCert, closeDirect, hello, rawConnect, waitFor } = require('../mesh/test/lib/mesh.js');

const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { shell: { showItemInFolder() {} }, screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) } };
  return load.call(this, id, ...args);
};
const { Drop } = require('../drop.js');
Module._load = load;
const { DriveLink } = require('../../shared/drive-link.js');

const PC = 'a'.repeat(32);
const PHONE = 'b'.repeat(32);
const TOKEN = 'ab'.repeat(32);
// Keep the negative I/O observations in real time while the fixture polls and
// application timers share the Mesh integration clock.
const { setTimeout: sleep } = require('node:timers/promises');
const { startClock } = require('../mesh/test/lib/run.js');
test.after(startClock());

// Hold just the server's one-second close deadline while real socket I/O
// settles. Run its actual callback once the pre-close checks are complete.
function endWithDeadline(t, end, n) {
  const timeout = global.setTimeout;
  let expire;
  const timer = t.mock.method(global, 'setTimeout', (fn, ms, ...args) => {
    if (ms !== 1000) return timeout(fn, ms, ...args);
    assert.equal(expire, undefined, 'one close deadline');
    expire = () => fn(...args);
    return { unref() {} };
  });
  try { end(n); } finally { timer.mock.restore(); }
  assert.equal(typeof expire, 'function', 'scheduled a one-second close deadline');
  return expire;
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-session-end-'));
store.init(profile);
test.after(() => fs.rmSync(profile, { recursive: true, force: true }));

async function mac(t) {
  store.write('paired.json', [[PC, P.OS.WIN], [PHONE, P.OS.ANDROID]].map(([id, o]) => ({ id, name: id[0], os: o, tokenHash: P.sha256Hex(TOKEN) })));
  const tls = loadTestCert();
  const server = new Server(tls, { hold: true });
  server.https.listen(0, '127.0.0.1');
  await once(server.https, 'listening');
  const pairing = new Pairing(server, { macId: 'd'.repeat(32), macName: 'Mac', fp: tls.fp });
  const peer = new Peer(server, Object.assign(new EventEmitter(), { poke() {}, ctx: null }));
  t.after(() => { closeDirect(server); peer.il.close(); });
  return { server, pairing, peer, port: server.https.address().port };
}

function put(port, token, id) {
  return new Promise((resolve, reject) => {
    const body = Buffer.from('late');
    const req = https.request({ host: '127.0.0.1', port, method: 'PUT', path: `/twindesk/fx/${id}`, rejectUnauthorized: false, agent: false, headers: { 'x-twindesk-fx': token, 'content-length': body.length } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end(body);
  });
}

// A request left open: its body and answer go on after the call. done: 'cut' or the status, once it's over.
function open(t, port, method, url, headers) {
  const r = { got: 0, done: null };
  r.req = https.request({ host: '127.0.0.1', port, method, path: url, rejectUnauthorized: false, agent: false, headers }, (res) => {
    r.res = res;
    res.on('data', (b) => { r.got += b.length; });
    res.on('error', () => {});
    res.on('close', () => { r.done = res.complete ? res.statusCode : 'cut'; });
  });
  r.req.on('error', () => { r.done = r.done || 'cut'; });
  t.after(() => r.req.destroy());
  return r;
}

// The real DriveLink on this Peer, as main.js wires it, over an engine that wants one 8-byte file and
// serves one big one.
const BIG = 64 * 1024 * 1024;
function driveOn(t, n, name) {
  const big = path.join(profile, `${name}.big`);
  fs.closeSync(fs.openSync(big, 'w'));
  fs.truncateSync(big, BIG);
  const d = { tmp: path.join(profile, `${name}.part`), adopted: [] };
  const engine = Object.assign(new EventEmitter(), {
    cursor: () => ({ e: 'e', n: 0 }), entries: () => [], entriesSince: () => [], release() {},
    merge: async () => [{ p: 'f.txt', h: 'h', s: 8 }], tempPath: () => d.tmp, open: async () => ({ size: BIG, abs: big }),
    adopt: async (pull, tmp, current) => { const ok = current(); if (ok) d.adopted.push(fs.readFileSync(tmp, 'utf8')); fs.rmSync(tmp); return ok; },
  });
  d.link = new DriveLink({ drive: engine, send: (m) => n.peer.sendToClient(m), session: () => n.peer._fxSession(), peerName: () => 'PC' });
  for (const type of [P.T.DRIVE_HELLO, P.T.DRIVE_INDEX]) n.peer.on(`t:${type}`, (m) => d.link.onMessage(m));
  n.peer.on('client', () => d.link.start());
  n.peer.on('closed', () => !n.peer.current && d.link.stop());
  n.peer.drive = (req, res) => d.link.request(req, res);
  t.after(() => d.link.destroy());
  return d;
}

// The device's side: it says Drive is on, and is asked for the file.
async function wanted(c) {
  c.send({ t: P.T.DRIVE_HELLO, v: 1 });
  await c.until((m) => m.t === P.T.DRIVE_HELLO);
  c.send({ t: P.T.DRIVE_INDEX, part: 0, last: true, entries: [{ p: 'f.txt' }], upto: { e: 'x', n: 1 } });
  return c.until((m) => m.t === P.T.DRIVE_WANT);
}

for (const [why, end] of [
  ['forgotten', (n) => n.pairing.forget(PC)],
  ['disconnected', (n) => n.peer.disconnect()],
]) {
  test(`a ${why} device's Drive files on their way are cut at once, both ways`, async (t) => {
    const n = await mac(t);
    const d = driveOn(t, n, why);
    const c = await rawConnect(n.port);
    t.after(() => c.close());
    c.send({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: PC, name: 'PC', os: P.OS.WIN, token: TOKEN, fx: 1 });
    const { fx } = await c.until((m) => m.t === P.T.WELCOME);
    const { id } = await wanted(c);
    const up = open(t, n.port, 'PUT', `/twindesk/drive/u?id=${id}`, { 'x-twindesk-drive': fx });
    up.req.write('half');
    const down = open(t, n.port, 'GET', '/twindesk/drive/f?p=f&h=h', { 'x-twindesk-drive': fx });
    down.req.end();
    await waitFor(() => fs.existsSync(d.tmp) && fs.statSync(d.tmp).size === 4 && down.got, 'both to be on their way');
    down.res.pause(); // it takes the rest slowly
    const closed = [];
    n.peer.on('closed', (ctx) => closed.push(ctx));
    c.ws.pause(); // it never answers the close
    end(n);
    await waitFor(() => up.done, 'the upload to be cut', 700);
    down.res.resume();
    await waitFor(() => down.done, 'the download to be cut', 700);
    assert.deepEqual([up.done, down.done, closed.length], ['cut', 'cut', 0], 'before its socket has closed');
    assert.ok(down.got < BIG);
    await waitFor(() => !fs.existsSync(d.tmp), 'the temp file to go');
    assert.deepEqual(d.adopted, []);
  });

  test(`a ${why} device's fast file is not saved, its file.end already here`, async (t) => {
    const n = await mac(t);
    const dir = path.join(profile, `held-${why}`);
    fs.mkdirSync(dir);
    const helper = Object.assign(new EventEmitter(), { request: async () => ({}), send() {} });
    const drop = new Drop({ server: n.peer, helper, displays: { target: () => null }, getSettings: () => ({ files: { acceptDrops: true, folder: dir } }) });
    const c = await rawConnect(n.port);
    t.after(() => c.close());
    c.send({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: PC, name: 'PC', os: P.OS.WIN, token: TOKEN, fx: 1 });
    const { fx } = await c.until((m) => m.t === P.T.WELCOME);
    c.send({ t: P.T.FILE_OFFER, id: 'f', name: 'late.txt', size: 8 });
    await waitFor(() => drop.active.has('f'), 'the offer');
    const up = open(t, n.port, 'PUT', '/twindesk/fx/f', { 'x-twindesk-fx': fx, 'content-length': 8 });
    up.req.write('half');
    await waitFor(() => n.peer.fx.arriving.get('f')?.size === 4, 'the first half');
    c.send({ t: P.T.FILE_END, id: 'f', sha256: P.sha256Hex('halfhalf') });
    await waitFor(() => n.peer.fx.arriving.get('f').held, 'its end');
    c.ws.pause(); // it never answers the close
    const expire = endWithDeadline(t, end, n);
    up.req.end('half');
    await waitFor(() => up.done, 'the upload to be over');
    assert.equal(up.done, 'cut');
    expire();
    await waitFor(() => !n.server.current, 'its socket to be cut off', 2000);
    await waitFor(() => !fs.readdirSync(dir).length, 'nothing in the Files folder', 1000);
    assert.equal(drop.active.size, 0);
  });
}

test('an ordinary Drive file goes both ways', async (t) => {
  const n = await mac(t);
  const d = driveOn(t, n, 'ordinary');
  const c = await rawConnect(n.port);
  t.after(() => c.close());
  c.send({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: PC, name: 'PC', os: P.OS.WIN, token: TOKEN, fx: 1 });
  const { fx } = await c.until((m) => m.t === P.T.WELCOME);
  const { id } = await wanted(c);
  const up = open(t, n.port, 'PUT', `/twindesk/drive/u?id=${id}`, { 'x-twindesk-drive': fx });
  up.req.end('halfhalf');
  const down = open(t, n.port, 'GET', '/twindesk/drive/f?p=f&h=h', { 'x-twindesk-drive': fx });
  down.req.end();
  await waitFor(() => up.done && down.done, 'both');
  assert.deepEqual([up.done, down.done, down.got, d.adopted], [200, 200, BIG, ['halfhalf']]);
  await waitFor(() => n.server.current.fxCuts.size === 0, 'nothing of a finished one to be kept', 2000);
});

for (const [why, code, end] of [
  ['forgotten', P.E.BAD_TOKEN, (n) => n.pairing.forget(PC)],
  ['disconnected', P.E.RELEASED, (n) => n.peer.disconnect()],
]) {
  test(`a ${why} device that ignores the close has no input lane and no fast files left`, async (t) => {
    const n = await mac(t);
    await waitFor(() => n.peer.il.port, 'our lane');
    const lane = new InputLane();
    t.after(() => lane.close());
    await lane.bind();
    const c = await rawConnect(n.port);
    t.after(() => c.close());
    c.send({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: PC, name: 'PC', os: P.OS.WIN, token: TOKEN, fx: 1, il: lane.helloField() });
    const welcome = await c.until((m) => m.t === P.T.WELCOME);
    assert.ok(lane.accept(welcome.il, '127.0.0.1'), 'the lane starts');

    const keys = [];
    const closed = [];
    n.peer.il.on('event', (m) => keys.push(m.es));
    n.peer.on('closed', (ctx) => closed.push(ctx));
    const key = (es) => lane.sendEvent({ t: P.T.K_KEY_DOWN, es, code: 'KeyA' });
    key(1);
    await waitFor(() => keys.length, 'a key over the lane');
    assert.equal(await put(n.port, welcome.fx, 'before'), 200, 'its token works while connected');
    keys.length = 0;

    const ctx = n.server.current;
    // The files engine has a server of its own, which knows only the tokens it was told.
    let engine = null;
    ctx.fx2 = 1;
    n.peer.fx.fx2 = { setTokens(list) { engine = list; }, reset() {}, cancel() {} };
    n.peer.fx._syncTokens();
    assert.deepEqual(engine, [welcome.fx]);

    let late = 0;
    ctx.ws.on('message', () => late++);
    c.ws.pause(); // it never reads the close frame, so it never answers it
    const expire = endWithDeadline(t, end, n);
    assert.deepEqual(engine, [], 'the files engine takes its token no more');
    key(2);
    c.send({ t: P.T.PING, ts: 1 });
    const status = await put(n.port, welcome.fx, 'after');
    await waitFor(() => late, 'a late frame, so its socket is still open');
    await sleep(100);
    assert.deepEqual({ keys, status }, { keys: [], status: 403 }, 'no key after it, and its token is refused');

    expire();
    await waitFor(() => ctx.ws.readyState === 3, 'its socket to be cut off', 2000);
    await waitFor(() => closed.length, 'closed');
    assert.deepEqual(closed, [ctx], 'once');
    c.ws.resume();
    assert.equal((await c.until((m) => m.t === P.T.ERROR)).code, code, 'it was told why');
  });
}

test('forgetting a computer that was taken over leaves the new one its lane and its file', async (t) => {
  const n = await mac(t);
  await waitFor(() => n.peer.il.port, 'our lane');
  const lane = new InputLane();
  t.after(() => lane.close());
  await lane.bind();
  const { client: a } = await hello(n.port, { id: PC, name: 'PC', token: TOKEN });
  t.after(() => a.close());
  a.ws.pause(); // still closing when it is forgotten
  const b = await rawConnect(n.port);
  t.after(() => b.close());
  b.send({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: PHONE, name: 'Phone', os: P.OS.ANDROID, token: TOKEN, fx: 1, il: lane.helloField() });
  const welcome = await b.until((m) => m.t === P.T.WELCOME);
  assert.ok([...n.server.sockets].some((c) => c.deviceId === PC), 'the old session is still closing');
  const got = [];
  n.peer.on('t:file.chunk', (m) => got.push(String(m.data)));
  const up = open(t, n.port, 'PUT', '/twindesk/fx/going', { 'x-twindesk-fx': welcome.fx, 'content-length': 8 });
  up.req.write('half');
  await waitFor(() => n.peer.fx.arriving.get('going')?.size === 4, 'a file of the new one on its way');
  n.pairing.forget(PC);
  assert.equal(n.peer.il.started, true);
  assert.equal(await put(n.port, welcome.fx, 'mine'), 200);
  up.req.end('done');
  await waitFor(() => up.done, 'its file');
  assert.deepEqual([up.done, got], [200, ['late', 'halfdone']]);
});

// held: the drag's offers came before its kvm.take, so dragin.js kept them and gives them back at the take.
for (const held of [false, true]) test(`a Take over ends the file the old device was sending${held ? ', its drag offered before the take' : ''}`, async (t) => {
  const n = await mac(t);
  const dir = path.join(profile, `files-${held}`);
  fs.mkdirSync(dir);
  const helper = Object.assign(new EventEmitter(), { request: async () => ({}), send() {} });
  const drop = new Drop({ server: n.peer, helper, displays: { target: () => null }, getSettings: () => ({ files: { acceptDrops: true, folder: dir } }) });
  drop.dragIn.isDriven = () => !held;
  const { client: a } = await hello(n.port, { id: PC, name: 'PC', token: TOKEN });
  t.after(() => a.close());
  const old = n.server.current;
  const half = Buffer.alloc(1000, 1);
  const drag = crypto.randomUUID(); // names a folder every process shares (dragin.js ROOT)
  a.send({ t: P.T.FILE_OFFER, id: 'plain', name: 'x.bin', size: 2000 });
  a.send({ t: P.T.DRAG_START, drag, items: [{ name: 'y.bin' }], list: [{ rel: 'y.bin', size: 2000 }], dirs: [] });
  a.send({ t: P.T.FILE_OFFER, id: 'drag', name: 'y.bin', size: 2000, drop: 'drag', drag, rel: 'y.bin' });
  if (held) {
    await waitFor(() => drop.dragIn.early?.offers.length, 'the held offer');
    drop.dragIn.isDriven = () => true;
    drop.dragIn.onDriven();
  }
  await waitFor(() => drop.active.size === 2, 'both offers');
  for (const id of ['plain', 'drag']) a.send({ t: P.T.FILE_CHUNK, id, seq: 0, data: half.toString('base64') });
  await waitFor(() => [...drop.active.values()].every((x) => x.got === 1000), 'the first half');
  const parts = [...drop.active.values()].map((x) => x.tmp);
  assert.ok(parts.every((p) => fs.existsSync(p)));

  a.ws.pause();
  const { client: b } = await hello(n.port, { id: PHONE, name: 'Phone', os: P.OS.ANDROID, token: TOKEN });
  t.after(() => b.close());
  const sha256 = crypto.createHash('sha256').update(half).update(half).digest('hex');
  for (const id of ['plain', 'drag']) {
    a.send({ t: P.T.FILE_CHUNK, id, seq: 1, data: half.toString('base64') });
    a.send({ t: P.T.FILE_END, id, sha256 });
  }
  // The new device's own file goes on when the old session closes.
  b.send({ t: P.T.FILE_OFFER, id: 'mine', name: 'z.bin', size: 2000 });
  await waitFor(() => drop.active.has('mine'), 'the new device\'s offer');
  a.close();
  await waitFor(() => !n.server.sockets.has(old), 'the old session to close');
  assert.equal(n.server.current.deviceId, PHONE);
  assert.deepEqual([...drop.active.keys()], ['mine'], 'nothing of the old device is left receiving');
  await waitFor(() => parts.every((p) => !fs.existsSync(p)), 'its part files to go', 2000);
  for (const seq of [0, 1]) b.send({ t: P.T.FILE_CHUNK, id: 'mine', seq, data: half.toString('base64') });
  b.send({ t: P.T.FILE_END, id: 'mine', sha256 });
  await waitFor(() => fs.existsSync(path.join(dir, 'z.bin')), 'the new device\'s file');
  assert.deepEqual(fs.readdirSync(dir), ['z.bin']);
});

// The new device may drive this Mac before the old session has closed, or after.
for (const first of ['take', 'close']) test(`a drag still waiting for its take ends with a Take over (${first} first)`, async (t) => {
  const n = await mac(t);
  const dir = path.join(profile, `early-${first}`);
  fs.mkdirSync(dir);
  const asked = [];
  const helper = Object.assign(new EventEmitter(), { request: async (name) => { asked.push(name); return {}; }, send() {} });
  const drop = new Drop({ server: n.peer, helper, displays: { target: () => null }, getSettings: () => ({ files: { acceptDrops: true, folder: dir } }) });
  drop.dragIn.isDriven = () => false;
  const offer = (c, drag, id) => {
    c.send({ t: P.T.DRAG_START, drag, items: [{ name: 'y.bin' }], list: [{ rel: 'y.bin', size: 2000 }], dirs: [] });
    c.send({ t: P.T.FILE_OFFER, id, name: 'y.bin', size: 2000, drop: 'drag', drag, rel: 'y.bin' });
    return waitFor(() => drop.dragIn.early?.m.drag === drag && drop.dragIn.early.offers.length, 'the held offer');
  };
  const { client: a } = await hello(n.port, { id: PC, name: 'PC', token: TOKEN });
  t.after(() => a.close());
  const old = n.server.current;
  await offer(a, crypto.randomUUID(), 'old');
  a.ws.pause();
  const b = await rawConnect(n.port);
  t.after(() => b.close());
  b.send({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: PHONE, name: 'B', os: P.OS.WIN, token: TOKEN, takeover: true });
  await b.until((m) => m.t === P.T.WELCOME);
  const closed = async () => { a.close(); await waitFor(() => !n.server.sockets.has(old), 'the old session to close'); };
  if (first === 'close') await closed();
  drop.dragIn.isDriven = () => true;
  drop.dragIn.onDriven(); // the new device's kvm.take
  assert.equal(drop.dragIn.cur, null, 'no drag of the old device under its pointer');
  assert.equal(drop.active.size, 0);
  assert.deepEqual(asked, []);
  // Its own, held the same way, outlives the old session's close and is its own.
  drop.dragIn.isDriven = () => false;
  await offer(b, crypto.randomUUID(), 'mine');
  if (first === 'take') await closed();
  drop.dragIn.isDriven = () => true;
  drop.dragIn.onDriven();
  assert.equal(drop.active.get('mine')?.owner, n.server.current);
  assert.deepEqual(asked, ['dragStart']);
  assert.equal(b.count(P.T.DRAG_END), 0);
});

test('a Take over leaves a file whose last byte is already here to finish', async (t) => {
  const n = await mac(t);
  const dir = path.join(profile, 'whole');
  fs.mkdirSync(dir);
  const helper = Object.assign(new EventEmitter(), { request: async () => ({}), send() {} });
  const drop = new Drop({ server: n.peer, helper, displays: { target: () => null }, getSettings: () => ({ files: { acceptDrops: true, folder: dir } }) });
  const { client: a } = await hello(n.port, { id: PC, name: 'PC', token: TOKEN });
  t.after(() => a.close());
  const old = n.server.current;
  a.send({ t: P.T.FILE_OFFER, id: 'whole', name: 'w.bin', size: 4 });
  await waitFor(() => drop.active.has('whole'), 'the offer');
  const file = drop.active.get('whole');
  let disk;
  file.q = new Promise((r) => { disk = r; }); // a slow disk
  a.send({ t: P.T.FILE_CHUNK, id: 'whole', seq: 0, data: Buffer.from('full').toString('base64') });
  a.send({ t: P.T.FILE_END, id: 'whole', sha256: crypto.createHash('sha256').update('full').digest('hex') });
  await waitFor(() => file.ending, 'its end');
  const { client: b } = await hello(n.port, { id: PHONE, name: 'Phone', os: P.OS.ANDROID, token: TOKEN });
  t.after(() => b.close());
  a.close();
  await waitFor(() => !n.server.sockets.has(old), 'the old session to close');
  disk();
  await waitFor(() => fs.existsSync(path.join(dir, 'w.bin')), 'the whole file');
});

test('an offer still finding its folder when its device is taken over opens nothing', async (t) => {
  const n = await mac(t);
  const dir = path.join(profile, 'late');
  fs.mkdirSync(dir);
  const helper = Object.assign(new EventEmitter(), { request: async () => ({}), send() {} });
  const drop = new Drop({ server: n.peer, helper, displays: { target: () => null }, getSettings: () => ({ files: { acceptDrops: true, folder: dir } }) });
  let found;
  drop._destination = () => new Promise((r) => { found = () => r(dir); }); // Finder is slow to answer
  const { client: a } = await hello(n.port, { id: PC, name: 'PC', token: TOKEN });
  t.after(() => a.close());
  const old = n.server.current;
  a.send({ t: P.T.FILE_OFFER, id: 'slow', name: 's.bin', size: 4 });
  await waitFor(() => found, 'the offer');
  const { client: b } = await hello(n.port, { id: PHONE, name: 'Phone', os: P.OS.ANDROID, token: TOKEN });
  t.after(() => b.close());
  a.close();
  await waitFor(() => !n.server.sockets.has(old), 'the old session to close');
  found();
  await sleep(20);
  assert.equal(drop.active.size, 0);
  assert.deepEqual(fs.readdirSync(dir), []);
});

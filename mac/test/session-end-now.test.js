// TwinDesk — GPL-3.0, see LICENSE.
// Direct: a device that is forgotten or disconnected and never answers the close keeps its socket open
// for up to a second more. Its input lane (UDP, beside the socket) and its fast-files token (HTTPS, the
// files engine's too) end at once. A Take over ends the file the old device was sending, although a
// session is there again when the old one closes.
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
const { loadTestCert, hello, rawConnect, waitFor } = require('../mesh/test/lib/mesh.js');

const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { shell: { showItemInFolder() {} }, screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) } };
  return load.call(this, id, ...args);
};
const { Drop } = require('../drop.js');
Module._load = load;

const PC = 'a'.repeat(32);
const PHONE = 'b'.repeat(32);
const TOKEN = 'ab'.repeat(32);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  t.after(() => { server.close(); peer.il.close(); });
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
    end(n);
    assert.deepEqual(engine, [], 'the files engine takes its token no more');
    key(2);
    c.send({ t: P.T.PING, ts: 1 });
    const status = await put(n.port, welcome.fx, 'after');
    await waitFor(() => late, 'a late frame, so its socket is still open');
    await sleep(100);
    assert.deepEqual({ keys, status }, { keys: [], status: 403 }, 'no key after it, and its token is refused');

    await waitFor(() => ctx.ws.readyState === 3, 'its socket to be cut off', 2000);
    await waitFor(() => closed.length, 'closed');
    assert.deepEqual(closed, [ctx], 'once');
    c.ws.resume();
    assert.equal((await c.until((m) => m.t === P.T.ERROR)).code, code, 'it was told why');
  });
}

test('forgetting a computer that was taken over leaves the new one its lane', async (t) => {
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
  n.pairing.forget(PC);
  assert.equal(n.peer.il.started, true);
  assert.equal(await put(n.port, welcome.fx, 'mine'), 200);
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
  a.send({ t: P.T.FILE_OFFER, id: 'plain', name: 'x.bin', size: 2000 });
  a.send({ t: P.T.DRAG_START, drag: 'd1', items: [{ name: 'y.bin' }], list: [{ rel: 'y.bin', size: 2000 }], dirs: [] });
  a.send({ t: P.T.FILE_OFFER, id: 'drag', name: 'y.bin', size: 2000, drop: 'drag', drag: 'd1', rel: 'y.bin' });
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

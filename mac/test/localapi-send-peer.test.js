// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The paired-peer half of the Local API's POST /v1/send (docs/local-api.md, docs/tests.md
// journeys): the real LocalApi server on 127.0.0.1 with an ephemeral port, the real FileSend, and
// a second in-process peer paired with a real token over the real Direct transport (Server +
// Pairing on one side, Link on the other), receiving through the real Drop into a temp folder.
// Covers: a file sent while connected arrives with its name and bytes and answers "sent"; with
// the peer away it answers "queued" while Keep files to send is on (and arrives once on
// reconnect) and "not sent" when it is off; a missing or wrong bearer key sends nothing; a peer
// whose token does not match receives nothing. Multi-device is not covered: there Local API
// send is not wired (mac/mesh/main.js answers null).
// Run with: node --test mac/test/localapi-send-peer.test.js
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter, once } = require('node:events');
const { test } = require('node:test');

// The files engine is not this test's subject, and its idle stop keeps the process 30 s: off.
process.env.TWINDESK_NO_FX2 = '1';

// mac/drop.js reads Electron's shell and screen; this test never shows or reveals anything.
const electron = { shell: { showItemInFolder() {} }, screen: {} };
const load = Module._load;
Module._load = function (id, ...args) { return id === 'electron' ? electron : load.call(this, id, ...args); };
const { Server } = require('../server.js');
const { Pairing } = require('../pairing.js');
const { Link } = require('../link.js');
const { Peer } = require('../peer.js');
const { FileSend } = require('../filesend.js');
const { Drop } = require('../drop.js');
const store = require('../store.js');
const P = require('../../shared/protocol.js');
const { LocalApi } = require('../../shared/localapi.js');
const { loadTestCert, waitFor, rawConnect, hello } = require('../mesh/test/lib/mesh.js');
test.after(() => { Module._load = load; });

const T = P.T;

// A full suite on a loaded machine can delay a reconnect or a transfer by seconds. Every wait
// for something to finish gets this guard; none of them sleeps for a fixed time.
const LONG = 30000;

function post(port, key, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
    const req = http.request({
      host: '127.0.0.1', port, method: 'POST', path: '/v1/send',
      headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), 'content-type': 'application/json' },
    }, (res) => {
      let s = '';
      res.on('data', (c) => { s += c; });
      res.on('end', () => resolve({ code: res.statusCode, body: s ? JSON.parse(s) : null }));
    });
    req.on('error', reject);
    req.end(data);
  });
}

// Two in-process Macs on loopback: the host (Server + Pairing) and the guest (Link), paired with
// the real protocol. Each side gets the real one-to-one Peer facade features use.
async function desk(t) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'td-localapi-peer-'));
  const received = fs.mkdtempSync(path.join(os.tmpdir(), 'td-localapi-received-'));
  store.init(profile);
  const tls = loadTestCert();
  const hostId = crypto.randomUUID();
  const guestId = crypto.randomUUID();

  const host = new Server({ keyPem: tls.keyPem, certPem: tls.certPem }, { hold: true });
  const guest = new Server({ keyPem: tls.keyPem, certPem: tls.certPem }, { hold: true });
  const pairing = new Pairing(host, { macId: hostId, macName: 'Host Mac', fp: tls.fp });
  const link = new Link({ macId: guestId, macName: 'Guest Mac' });
  // The host's Peer is only ever the host side here; its outgoing link is idle.
  const idle = Object.assign(new EventEmitter(), { poke() {}, send() { return false; } });
  const hostPeer = new Peer(host, idle);
  const guestPeer = new Peer(guest, link);

  host.https.listen(0, '127.0.0.1');
  guest.https.listen(0, '127.0.0.1');
  await Promise.all([once(host.https, 'listening'), once(guest.https, 'listening')]);
  const hostPort = host.https.address().port;

  const settings = { files: { outboxHours: 24, acceptDrops: true, folder: received, reveal: false, dragEdge: true } };
  const offers = [];
  guestPeer.on(`t:${T.FILE_OFFER}`, (m) => offers.push(m.name));
  const fileSend = new FileSend(hostPeer, () => settings, { outboxFile: path.join(profile, 'outbox.json') });
  const drop = new Drop({ server: guestPeer, helper: new EventEmitter(), displays: {}, getSettings: () => settings });
  const api = new LocalApi({ dir: profile, actions: {
    status: () => ({ connected: !!hostPeer.current, device: hostPeer.current ? hostPeer.current.name : '' }),
    send: (paths) => fileSend.send(paths),
    clipboard: () => {},
  } });
  await api.start();
  const info = JSON.parse(fs.readFileSync(api.file, 'utf8'));

  t.after(async () => {
    await api.stop();
    link.disconnect();
    host.close();
    guest.close();
    drop.removeAllListeners();
    await waitFor(() => host.sockets.size === 0, 'the host sockets to close', 5000).catch(() => {});
    fs.rmSync(profile, { recursive: true, force: true });
    fs.rmSync(received, { recursive: true, force: true });
  });

  return { profile, received, settings, host, guest, hostId, guestId, pairing, link, hostPeer, guestPeer, fileSend, drop, api, info, hostPort, offers };
}

async function pair(d) {
  d.link.startPairing({ address: '127.0.0.1', port: d.hostPort, name: 'Host Mac' });
  await waitFor(() => d.link.pairState && d.link.pairState.phase === 'code' && d.pairing.pending && d.pairing.pending.code, 'the pairing codes', LONG);
  assert.equal(d.link.pairState.code, d.pairing.pending.code, 'both sides show the same 6-digit code');
  d.pairing.respond(true);
  d.link.confirmCode();
  await waitFor(() => d.link.authed && d.hostPeer.current && d.guestPeer.current, 'the pair to finish and connect', LONG);
}

function source(dir, name, text) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

const receivedAt = (d, name) => path.join(d.received, name);

test('Local API send over a real paired Direct peer', async (t) => {
  const d = await desk(t);
  const files = fs.mkdtempSync(path.join(os.tmpdir(), 'td-localapi-src-'));
  t.after(() => fs.rmSync(files, { recursive: true, force: true }));
  await pair(d);

  await t.test('connected: the file arrives with its name and bytes, and the answer is "sent"', async () => {
    const f = source(files, 'a.txt', 'paired-peer bytes\n');
    const r = await post(d.info.port, d.info.key, { paths: [f] });
    assert.deepEqual(r.body, { ok: true, status: 'sent' });
    // The file exists as soon as its first chunk is written, and a batch still open when the
    // next case cuts the link keeps its remainder in the outbox: wait for the whole send to
    // finish (the receiver answers FILES_DONE only after writing every byte), then read it.
    await waitFor(() => d.fileSend.batches.size === 0 && d.fileSend.outbox.view.length === 0,
      'the send to finish with an empty outbox', LONG);
    assert.deepEqual(fs.readFileSync(receivedAt(d, 'a.txt')), fs.readFileSync(f), 'the received bytes match');
  });

  await t.test('away, Keep files to send on: "queued", and it arrives once after reconnect', async () => {
    d.settings.files.outboxHours = 24;
    d.link.disconnect();
    await waitFor(() => !d.hostPeer.current, 'the host to see the peer go', LONG);
    const f = source(files, 'b.txt', 'kept while away\n');
    const r = await post(d.info.port, d.info.key, { paths: [f] });
    assert.deepEqual(r.body, { ok: true, status: 'queued' });
    assert.equal(fs.existsSync(receivedAt(d, 'b.txt')), false, 'nothing arrives while away');
    assert.equal(d.fileSend.outbox.view.length, 1, 'one file waits in the outbox');

    d.link.connect();
    await waitFor(() => d.hostPeer.current && d.guestPeer.current, 'the peer to come back', LONG);
    // The outbox goes out once the session is up: wait for that entry to leave it, so the
    // sentinel below really comes after the queued file instead of before it.
    await waitFor(() => d.fileSend.outbox.view.length === 0, 'the queued file to leave the outbox', LONG);
    // A sentinel after it: messages keep their order on the socket, so once it arrives the
    // queued file has had its only chance.
    const sentinel = source(files, 'b-sentinel.txt', 'sentinel\n');
    assert.deepEqual((await post(d.info.port, d.info.key, { paths: [sentinel] })).body, { ok: true, status: 'sent' });
    await waitFor(() => fs.existsSync(receivedAt(d, 'b-sentinel.txt')), 'the sentinel to arrive', LONG);
    await waitFor(() => d.fileSend.batches.size === 0, 'both sends to settle', LONG);
    await waitFor(() => fs.existsSync(receivedAt(d, 'b.txt')), 'the queued file to arrive', LONG);
    assert.deepEqual(fs.readFileSync(receivedAt(d, 'b.txt')), fs.readFileSync(f), 'the queued file arrived with its bytes');
    assert.equal(d.offers.filter((n) => n === 'b.txt').length, 1, 'exactly one offer for the queued file');
    assert.equal(d.fileSend.outbox.view.length, 0, 'the outbox is empty again');
  });

  await t.test('away, Keep files to send off: "not sent", and nothing arrives on reconnect', async () => {
    d.settings.files.outboxHours = 0;
    d.link.disconnect();
    await waitFor(() => !d.hostPeer.current, 'the host to see the peer go', LONG);
    const f = source(files, 'c.txt', 'not kept\n');
    const r = await post(d.info.port, d.info.key, { paths: [f] });
    assert.deepEqual(r.body, { ok: false, status: 'not sent' }, 'the documented result when nothing can be kept');
    assert.equal(d.fileSend.outbox.view.length, 0, 'nothing waits in the outbox');

    d.link.connect();
    await waitFor(() => d.hostPeer.current && d.guestPeer.current, 'the peer to come back', LONG);
    const sentinel = source(files, 'c-sentinel.txt', 'sentinel\n');
    assert.deepEqual((await post(d.info.port, d.info.key, { paths: [sentinel] })).body, { ok: true, status: 'sent' });
    await waitFor(() => fs.existsSync(receivedAt(d, 'c-sentinel.txt')), 'the sentinel to arrive', LONG);
    // Settle before the negative: a late offer of the dropped file would then still be seen.
    await waitFor(() => d.fileSend.batches.size === 0, 'the sentinel to settle', LONG);
    assert.equal(d.offers.includes('c.txt'), false, 'the dropped file was never offered');
    assert.equal(fs.existsSync(receivedAt(d, 'c.txt')), false, 'and never written');
    d.settings.files.outboxHours = 24;
  });

  await t.test('a missing or wrong bearer key sends nothing to the peer', async () => {
    const before = d.offers.length;
    const f = source(files, 'd.txt', 'guarded\n');
    assert.equal((await post(d.info.port, '', { paths: [f] })).code, 401, 'no key');
    assert.equal((await post(d.info.port, '0'.repeat(48), { paths: [f] })).code, 401, 'a wrong 48-hex key');
    assert.equal((await post(d.info.port, 'nope', { paths: [f] })).code, 401, 'a malformed key');
    // The same file with the real key: only now may an offer go.
    assert.deepEqual((await post(d.info.port, d.info.key, { paths: [f] })).body, { ok: true, status: 'sent' });
    await waitFor(() => fs.existsSync(receivedAt(d, 'd.txt')), 'd.txt to arrive', LONG);
    assert.deepEqual(d.offers.slice(before), ['d.txt'], 'only the authorised call offered anything');
  });

  await t.test('a peer whose token does not match receives nothing', async () => {
    const intruder = await hello(d.hostPort, { id: crypto.randomUUID(), name: 'Intruder', os: P.OS.WIN, token: 'f'.repeat(64) });
    assert.equal(intruder.reply.t, T.ERROR, 'the wrong token is refused');
    assert.equal(d.hostPeer.current.deviceId, d.guestId, 'the paired peer keeps the session');

    const f = source(files, 'e.txt', 'for the paired peer only\n');
    assert.deepEqual((await post(d.info.port, d.info.key, { paths: [f] })).body, { ok: true, status: 'sent' });
    await waitFor(() => fs.existsSync(receivedAt(d, 'e.txt')), 'e.txt to arrive at the paired peer', LONG);
    await waitFor(() => d.fileSend.batches.size === 0, 'the paired send to settle', LONG);
    const fileMessages = intruder.client.inbox.filter((m) => [T.FILE_OFFER, T.FILE_CHUNK, T.FILE_END, T.FILES_DONE].includes(m.t));
    assert.deepEqual(fileMessages, [], 'no file message reached the unpaired peer');
    intruder.client.close();
  });
});

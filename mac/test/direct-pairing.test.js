// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Direct mode pairing (docs/tests.md journeys): the real Direct host (mac/server.js +
// mac/pairing.js) and the real Direct guest (mac/link.js) on loopback sockets show the
// same 6-digit code, and allowing + confirming finishes the pairing with a token the
// host stored only as its hash. The mesh suites compare codes the same way through
// mac/mesh/test/lib/mesh.js; this is the Direct pair they never ran.
// Run with: node --test mac/test/direct-pairing.test.js
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const WebSocket = require('ws');
const { Server } = require('../server.js');
const { Pairing } = require('../pairing.js');
const { Link } = require('../link.js');
const store = require('../store.js');
const P = require('../../shared/protocol.js');
const { loadTestCert, waitFor } = require('../mesh/test/lib/mesh.js');

const HEX64 = /^[0-9a-f]{64}$/;

test('Direct mode pairing', async (t) => {
  // A fresh temporary profile per run (mkdtemp is unique per process), never a real profile.
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), `twindesk-direct-pairing-${process.pid}-`));
  const realProfile = process.env.MACSHARE_PROFILE || path.join(os.homedir(), 'Library', 'Application Support', 'io.github.alexfoxtm.twindesk');
  store.init(profile);
  const tls = loadTestCert();
  const hostId = crypto.randomUUID();
  const guestId = crypto.randomUUID();
  const server = new Server({ keyPem: tls.keyPem, certPem: tls.certPem }, { hold: true });
  const pairing = new Pairing(server, { macId: hostId, macName: 'Host Mac', fp: tls.fp });
  const guest = new Link({ macId: guestId, macName: 'Guest Mac' });
  t.after(async () => {
    guest.disconnect();
    server.close();
    // The host's close handlers may still write paired.json (touch), so wait for the sockets
    // to drain before removing this run's temporary profile.
    await waitFor(() => server.sockets.size === 0, 'the host sockets to close', 5000);
    fs.rmSync(profile, { recursive: true, force: true });
  });
  server.https.listen(0, '127.0.0.1');
  await once(server.https, 'listening');
  const port = server.https.address().port;

  await t.test('start: the guest dials loopback and the host opens one pending request', async () => {
    assert.ok(profile.startsWith(os.tmpdir() + path.sep), 'the profile lives under the temporary directory');
    assert.notStrictEqual(profile, realProfile, 'the run never uses the real profile');
    assert.deepStrictEqual(fs.readdirSync(profile), [], 'the profile starts empty for this run');
    assert.strictEqual(server.https.address().address, '127.0.0.1', 'the host listens on loopback only');

    guest.startPairing({ address: '127.0.0.1', port, name: 'Host Mac' });
    assert.ok(guest.pairState, 'the guest entered a pairing state');
    assert.strictEqual(guest.pairState.address, '127.0.0.1');
    assert.strictEqual(guest.pairState.port, port);
    assert.strictEqual(guest.pairState.name, 'Host Mac');
    assert.ok(['connecting', 'starting'].includes(guest.pairState.phase), `the guest is still dialing, not paired (${guest.pairState.phase})`);

    await waitFor(() => pairing.pending && typeof pairing.pending.commit === 'string', 'the host to open a pending request');
    assert.strictEqual(pairing.pending.id, guestId, 'the host pending request is this guest');
    assert.strictEqual(pairing.pending.name, 'Guest Mac');
    assert.match(pairing.pending.commit, HEX64, 'the guest sent a 32-byte commitment');
    assert.deepStrictEqual(pairing.list(), [], 'nothing is paired at start');
    assert.strictEqual(guest.authed, false, 'the guest is not authenticated at start');
  });

  await t.test('code shown both sides: the same 6-digit code on the host and the guest', async () => {
    await waitFor(
      () => guest.pairState && guest.pairState.phase === 'code' && pairing.pending && pairing.pending.code,
      'both sides to show the pairing code',
    );
    const shown = guest.pairState.code;
    const asked = pairing.pending.code;
    assert.match(shown, /^\d{6}$/, 'the guest shows a 6-digit code');
    assert.match(asked, /^\d{6}$/, 'the host shows a 6-digit code');
    assert.strictEqual(shown, asked, 'the 6-digit codes must be equal in Direct mode');
    assert.strictEqual(pairing.pendingView().code, asked, 'the host window shows the pending code');
    assert.strictEqual(pairing.pending.confirmed, false, 'the guest has not confirmed yet');
    assert.strictEqual(pairing.pending.allowed, false, 'the host has not allowed yet');
  });

  await t.test('confirm: allowing and confirming finishes the pairing, neither alone does', async () => {
    // Record the host's own view at each change: confirm must reach it before it finishes.
    let sawConfirmed = false;
    pairing.on('change', () => {
      if (pairing.pending && pairing.pending.confirmed) sawConfirmed = true;
    });

    pairing.respond(true);
    assert.strictEqual(pairing.pending.allowed, true, 'the host recorded Allow');
    assert.strictEqual(pairing.pending.confirmed, false, 'Allow alone is not a confirmation');
    assert.ok(!pairing.list().some((x) => x.id === guestId), 'Allow alone does not finish the pairing');
    assert.strictEqual(guest.pairState.phase, 'code', 'the guest waits for its person to confirm');

    guest.confirmCode();
    assert.strictEqual(guest.pairState.phase, 'waiting', 'the guest sent its confirmation and waits');
    await waitFor(
      () => pairing.list().some((x) => x.id === guestId) && guest.authed && guest.host && guest.host.id === hostId,
      'the Direct pairing to finish and connect',
    );
    assert.strictEqual(sawConfirmed, true, 'the host saw the guest confirmation before finishing');
  });

  await t.test('close: the guest keeps the token whose hash the host kept, and nothing stays pending', async () => {
    const stored = guest.hosts.find((x) => x.id === hostId);
    assert.ok(stored && stored.token, 'the guest stored the host entry with its token');
    assert.match(stored.token, HEX64, 'the guest token is 32 bytes of hex');
    assert.strictEqual(stored.address, '127.0.0.1');
    assert.strictEqual(stored.port, port);

    const kept = pairing.paired.find((x) => x.id === guestId);
    assert.ok(kept, 'the host kept the guest pairing');
    assert.strictEqual(kept.name, 'Guest Mac');
    assert.strictEqual(kept.tokenHash, P.sha256Hex(stored.token), 'the host hash matches the guest token');

    const onDisk = fs.readFileSync(store.filePath('paired.json'), 'utf8');
    assert.ok(onDisk.includes(kept.tokenHash), 'the host stored the token hash on disk');
    assert.ok(!onDisk.includes(stored.token), 'the host never stored the raw token on disk');

    assert.strictEqual(pairing.pending, null, 'no pairing stays pending on the host');
    assert.strictEqual(guest.pairState, null, 'no pairing stays pending on the guest');
    assert.strictEqual(guest.authed, true, 'the guest is authenticated');
    assert.strictEqual(guest.host.id, hostId, 'the guest is connected to this host');
    assert.strictEqual(guest.host.token, stored.token, 'the connected host is the stored one');

    // Each saved record has its own lifetime id, and the live session carries the record's.
    assert.ok(stored.lifetime && kept.lifetime, 'both records saved a lifetime id');
    assert.strictEqual(guest.ctx.pairId, stored.lifetime, 'the guest session reads the saved host lifetime');
    assert.strictEqual(pairing.pairIdOf(guestId), kept.lifetime, 'the host predicate reads the saved paired lifetime');
  });
});

// A raw client, as a phone or another Mac: it sends one hello and records what comes back.
function dial(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`wss://127.0.0.1:${port}`, { rejectUnauthorized: false });
    const seen = [];
    ws.on('message', (data) => { try { seen.push(JSON.parse(String(data))); } catch {} });
    ws.on('open', () => resolve({ ws, seen }));
    ws.on('error', reject);
  });
}
const closed = (ws) => new Promise((resolve) => {
  if (ws.readyState === 3) return resolve();
  ws.on('close', resolve);
});

test('a hello waiting for the files engine rechecks its pairing before the welcome', async (t) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), `twindesk-direct-pending-${process.pid}-`));
  store.init(profile);
  const tls = loadTestCert();
  const hostId = crypto.randomUUID();
  const deviceId = crypto.randomUUID();
  let token = P.randomHex(32);
  const server = new Server({ keyPem: tls.keyPem, certPem: tls.certPem }, { hold: true });
  const pairing = new Pairing(server, { macId: hostId, macName: 'Host Mac', fp: tls.fp });
  pairing.paired = [{ id: deviceId, name: 'Phone', os: P.OS.MAC, tokenHash: P.sha256Hex(token), pairedAt: Date.now(), lastSeen: Date.now() }];
  pairing._save();
  t.after(async () => {
    server.close();
    await waitFor(() => server.sockets.size === 0, 'the host sockets to close', 5000);
    fs.rmSync(profile, { recursive: true, force: true });
  });
  server.https.listen(0, '127.0.0.1');
  await once(server.https, 'listening');
  const port = server.https.address().port;
  const welcomed = [];
  server.on('client', (ctx) => welcomed.push(ctx));

  // The files engine is cold: the welcome waits on this promise until the case lets it go.
  const holdEngine = () => {
    let release;
    const ready = new Promise((resolve) => { release = resolve; });
    server.fxOn = true;
    server.fx2Port = () => 4711;
    server.fx2Wait = () => ready;
    return release;
  };
  const hello = (withToken) => ({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: deviceId, name: 'Phone', os: P.OS.MAC, token: withToken, fx: 1, fx2: 1 });
  const waiting = () => [...server.sockets].some((ctx) => !ctx.authed && ctx.pendingId === deviceId && ctx.fx2Waited);
  const errorOf = (seen) => seen.find((m) => m.t === P.T.ERROR);

  await t.test('still paired: the welcome comes once the engine is ready', async () => {
    const release = holdEngine();
    const { ws, seen } = await dial(port);
    ws.send(JSON.stringify(hello(token)));
    await waitFor(waiting, 'the hello to wait for the files engine');
    assert.strictEqual(seen.length, 0, 'no welcome before the engine is ready');
    release();
    await waitFor(() => seen.some((m) => m.t === P.T.WELCOME), 'the welcome');
    assert.strictEqual(errorOf(seen), undefined, 'no refusal for a current pairing');
    assert.strictEqual(welcomed.length, 1, 'the feature side saw it once');
    ws.close();
    await closed(ws);
    await waitFor(() => server.sockets.size === 0, 'its socket to go');
  });

  await t.test('re-paired under the same id with a new token: refused, no welcome', async () => {
    const release = holdEngine();
    const before = welcomed.length;
    const { ws, seen } = await dial(port);
    ws.send(JSON.stringify(hello(token)));
    await waitFor(waiting, 'the hello to wait for the files engine');
    token = P.randomHex(32);
    pairing.paired = pairing.paired.map((x) => (x.id === deviceId ? { ...x, tokenHash: P.sha256Hex(token) } : x));
    pairing._save();
    release();
    await waitFor(() => errorOf(seen), 'the refusal');
    assert.strictEqual(errorOf(seen).code, P.E.BAD_TOKEN, 'the same code an unknown token gets');
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(seen.some((m) => m.t === P.T.WELCOME), false, 'no welcome after a re-pair');
    assert.strictEqual(welcomed.length, before, 'no feature saw it');
    ws.close();
    await closed(ws);
    await waitFor(() => server.sockets.size === 0, 'its socket to go');
  });

  await t.test('forgotten while waiting: refused at once, and no welcome when the engine is ready', async () => {
    const release = holdEngine();
    const before = welcomed.length;
    const { ws, seen } = await dial(port);
    ws.send(JSON.stringify(hello(token)));
    await waitFor(waiting, 'the hello to wait for the files engine');
    pairing.forget(deviceId);
    await waitFor(() => errorOf(seen), 'the refusal before the engine is ready');
    assert.strictEqual(errorOf(seen).code, P.E.BAD_TOKEN, 'the same code an unknown token gets');
    release();
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(seen.some((m) => m.t === P.T.WELCOME), false, 'the deferred welcome never commits');
    assert.strictEqual(welcomed.length, before, 'no feature saw it');
    assert.strictEqual(server.current, null, 'no session was made');
    await closed(ws);
  });
});

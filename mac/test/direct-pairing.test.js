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
const { Input } = require('../input.js');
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

test('a session that lost its pairing is not resumed, and Forget leaves no grace', async (t) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), `twindesk-direct-revoke-${process.pid}-`));
  store.init(profile);
  const tls = loadTestCert();
  const hostId = crypto.randomUUID();
  const deviceId = crypto.randomUUID();
  const server = new Server({ keyPem: tls.keyPem, certPem: tls.certPem }, { hold: true });
  const pairing = new Pairing(server, { macId: hostId, macName: 'Host Mac', fp: tls.fp });
  let token = P.randomHex(32);
  const seed = () => {
    pairing.paired = [{ id: deviceId, name: 'Phone', os: P.OS.MAC, tokenHash: P.sha256Hex(token), pairedAt: Date.now(), lastSeen: Date.now() }];
    pairing._save();
  };
  seed();
  t.after(async () => {
    server.endPhoneGrace();
    server.close();
    await waitFor(() => server.sockets.size === 0, 'the host sockets to close', 5000);
    fs.rmSync(profile, { recursive: true, force: true });
  });
  server.https.listen(0, '127.0.0.1');
  await once(server.https, 'listening');
  const port = server.https.address().port;

  const openSession = async (os = P.OS.MAC, id = deviceId, tok = token) => {
    const c = await dial(port);
    c.ws.send(JSON.stringify({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id, name: 'Phone', os, token: tok }));
    await waitFor(() => c.seen.some((m) => m.t === P.T.WELCOME), 'the welcome');
    assert.ok(server.current, 'a session is live');
    return { ...c, ctx: server.current };
  };
  const newSocket = async () => {
    const before = new Set(server.sockets);
    const c = await dial(port);
    await waitFor(() => [...server.sockets].some((ctx) => !before.has(ctx) && !ctx.authed), 'the moving socket');
    return { ...c, ctx: [...server.sockets].find((ctx) => !before.has(ctx) && !ctx.authed) };
  };
  const resume = (session, move, key = session.ctx.resumeKey) => server._resume(move.ctx, { t: P.T.HELLO, id: deviceId, resume: key });
  const resumed = (seen) => seen.some((m) => m.t === P.T.WELCOME && m.resumed === true);
  const badToken = (seen) => seen.some((m) => m.t === P.T.ERROR && m.code === P.E.BAD_TOKEN);
  const settle = async (sockets) => {
    for (const ws of sockets) { if (ws.readyState === 1) ws.close(); await closed(ws); }
    await waitFor(() => server.sockets.size === 0, 'the sockets to go');
    server.endPhoneGrace();
  };

  await t.test('Forget: the live session is revoked at once and cannot resume', async () => {
    const session = await openSession();
    const move = await newSocket();
    let closedEvents = 0;
    server.on('closed', (ctx) => { if (ctx === session.ctx) closedEvents += 1; });
    const resumeKey = session.ctx.resumeKey;
    try {
      pairing.forget(deviceId);
      assert.strictEqual(server.current, null, 'the authority is gone before the close event');
      assert.strictEqual(session.ctx.resumeKey, '', 'the resume key is gone at once');
      resume(session, move, resumeKey);
      await waitFor(() => move.seen.some((m) => m.t === P.T.ERROR), 'the refusal on the moving socket');
      assert.strictEqual(resumed(move.seen), false, 'no resumed welcome');
      await waitFor(() => badToken(session.seen), 'BAD_TOKEN to the forgotten device');
      await waitFor(() => closedEvents === 1, 'one close event for the features');
    } finally {
      await settle([move.ws, session.ws]);
      seed();
    }
  });

  await t.test('a released session cannot resume', async () => {
    const session = await openSession();
    const move = await newSocket();
    try {
      server.release();
      resume(session, move);
      await waitFor(() => move.seen.some((m) => m.t === P.T.ERROR), 'the refusal on the moving socket');
      assert.strictEqual(resumed(move.seen), false, 'no resumed welcome');
    } finally {
      await settle([move.ws, session.ws]);
      seed();
    }
  });

  await t.test('a replaced credential cannot resume the old session', async () => {
    const session = await openSession();
    const move = await newSocket();
    try {
      pairing.paired = pairing.paired.map((x) => (x.id === deviceId ? { ...x, tokenHash: P.sha256Hex(P.randomHex(32)) } : x));
      pairing._save();
      resume(session, move);
      await waitFor(() => move.seen.some((m) => m.t === P.T.ERROR), 'the refusal on the moving socket');
      assert.strictEqual(resumed(move.seen), false, 'no resumed welcome');
      assert.strictEqual(badToken(move.seen), true, 'the same refusal an unknown token gets');
    } finally {
      await settle([move.ws, session.ws]);
      seed();
    }
  });

  await t.test('a re-pair retires the session that was already live', async () => {
    const session = await openSession();
    const pair = await dial(port);
    try {
      const nonce = P.randomHex(16);
      pair.ws.send(JSON.stringify({ t: P.T.PAIR_START, v: P.PROTOCOL_VERSION, id: deviceId, name: 'Phone', os: P.OS.MAC, commit: P.commitOf(nonce) }));
      await waitFor(() => pairing.pending, 'the pairing request');
      pair.ws.send(JSON.stringify({ t: P.T.PAIR_REVEAL, nonce }));
      await waitFor(() => pairing.pending && pairing.pending.code, 'the pairing code');
      pairing.respond(true);
      pair.ws.send(JSON.stringify({ t: P.T.PAIR_CONFIRM }));
      await waitFor(() => pair.seen.some((m) => m.t === P.T.PAIR_OK), 'the pairing to finish');
      await waitFor(() => badToken(session.seen), 'the old session revoked');
      assert.strictEqual(server.current, null, 'no live session survives the new credential');
    } finally {
      await settle([pair.ws, session.ws]);
      seed();
    }
  });

  await t.test('Forget starts no grace, and ends one already running', async () => {
    const opened = [];
    try {
      const session = await openSession(P.OS.ANDROID);
      opened.push(session.ws);
      pairing.forget(deviceId);
      await waitFor(() => server.sockets.size === 0, 'the phone socket to close');
      assert.strictEqual(server.phoneGrace, null, 'no grace for a forgotten phone');
      seed();
      const second = await openSession(P.OS.ANDROID);
      opened.push(second.ws);
      second.ws.close();
      await closed(second.ws);
      await waitFor(() => server.phoneGrace && server.phoneGrace.id === deviceId, 'the grace');
      pairing.forget(deviceId);
      assert.strictEqual(server.phoneGrace, null, 'Forget ends it');
    } finally {
      await settle(opened);
      seed();
    }
  });
  await t.test('a refused phone hello yields the session only after the credential check', async () => {
    seed();
    const realBusy = pairing.busy;
    const realYield = pairing.yieldTo;
    let yielded = 0;
    pairing.busy = () => true;
    pairing.yieldTo = () => { yielded += 1; };
    const holdEngine = () => {
      let release;
      const ready = new Promise((resolve) => { release = resolve; });
      server.fxOn = true;
      server.fx2Port = () => 4711;
      server.fx2Wait = () => ready;
      return release;
    };
    const waiting = () => [...server.sockets].some((ctx) => !ctx.authed && ctx.pendingId === deviceId && ctx.fx2Waited);
    const phoneHello = () => ({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: deviceId, name: 'Phone', os: P.OS.ANDROID, token, fx: 1, fx2: 1 });
    try {
      const release = holdEngine();
      const refused = await dial(port);
      refused.ws.send(JSON.stringify(phoneHello()));
      await waitFor(waiting, 'the hello to wait for the files engine');
      pairing.paired = pairing.paired.map((x) => (x.id === deviceId ? { ...x, tokenHash: P.sha256Hex(P.randomHex(32)) } : x));
      release();
      await waitFor(() => badToken(refused.seen), 'the refusal');
      assert.strictEqual(yielded, 0, 'the refused hello did not end the session');
      await settle([refused.ws]);

      seed();
      const acceptedRelease = holdEngine();
      const accepted = await dial(port);
      accepted.ws.send(JSON.stringify(phoneHello()));
      await waitFor(waiting, 'the second hello to wait');
      acceptedRelease();
      await waitFor(() => accepted.seen.some((m) => m.t === P.T.WELCOME), 'the welcome');
      assert.strictEqual(yielded, 1, 'an accepted phone still yields at the commit');
      await settle([accepted.ws]);
    } finally {
      pairing.busy = realBusy;
      pairing.yieldTo = realYield;
      server.endPhoneGrace();
    }
  });

  await t.test('a message queued after Forget reaches no feature', async () => {
    const session = await openSession();
    const got = [];
    const listener = (msg) => got.push(msg);
    server.on('message', listener);
    try {
      session.ws.send(JSON.stringify({ t: P.T.CLIP, text: 'after forget' }));
      pairing.forget(deviceId);
      await waitFor(() => server.sockets.size === 0, 'the socket to close');
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(got.some((m) => m.t === P.T.CLIP), false, 'no feature saw the queued message');
    } finally {
      server.off('message', listener);
      seed();
    }
  });

  await t.test('a held key and button are released once with a delayed close and B connected', async () => {
    const helper = { sent: [], send(cmd) { this.sent.push(cmd); }, request: async () => ({}) };
    const displays = { target: () => ({ id: 1, bounds: { x: 0, y: 0, width: 100, height: 100 } }), list: () => [] };
    const input = new Input(server, helper, displays, { enabled: () => true, swapKeys: () => false });
    const a = await openSession();
    a.ctx.ws.close = () => {}; // the close handshake stays pending
    try {
      server.emit(`t:${P.T.IN_KEY_DOWN}`, { t: P.T.IN_KEY_DOWN, code: 'KeyA', mods: 0 }, a.ctx, a.ctx.ws);
      server.emit(`t:${P.T.IN_DOWN}`, { t: P.T.IN_DOWN, x: 1, y: 1, b: 1 }, a.ctx, a.ctx.ws);
      assert.strictEqual(input.dirty, true, 'a key and a button are held');
      const otherId = crypto.randomUUID();
      const otherToken = P.randomHex(32);
      pairing.paired.push({ id: otherId, name: 'Other', os: P.OS.MAC, tokenHash: P.sha256Hex(otherToken), pairedAt: Date.now(), lastSeen: Date.now() });
      pairing._save();
      pairing.forget(deviceId);
      const b = await openSession(P.OS.MAC, otherId, otherToken);
      server._onSocketClose(a.ctx.ws); // the real close, arriving late
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(helper.sent.filter((x) => x === 'releaseAll').length, 1, 'released exactly once');
      b.ws.close();
      await closed(b.ws);
      a.ws.terminate();
      await waitFor(() => server.sockets.size === 0, 'the sockets to go');
    } finally {
      server.endPhoneGrace();
      seed();
    }
  });

  await t.test('a message queued after Disconnect reaches no feature', async () => {
    const session = await openSession();
    const got = [];
    const listener = (msg) => got.push(msg);
    server.on('message', listener);
    try {
      session.ws.send(JSON.stringify({ t: P.T.BYE }));
      session.ws.send(JSON.stringify({ t: P.T.CLIP, text: 'after bye' }));
      await waitFor(() => server.sockets.size === 0, 'the socket to close');
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(got.some((m) => m.t === P.T.CLIP), false, 'no feature saw the queued message');
    } finally {
      server.off('message', listener);
      seed();
    }
  });

  await t.test('a same-id replacement finishes the old session once', async () => {
    const a = await openSession();
    a.ctx.ws.close = () => {};
    let closedEvents = 0;
    server.on('closed', (ctx) => { if (ctx === a.ctx) closedEvents += 1; });
    const b = await openSession(P.OS.MAC, deviceId, token);
    try {
      assert.strictEqual(server.sockets.has(a.ctx), false, 'the old session is finished synchronously');
      server._onSocketClose(a.ctx.ws); // the real close, arriving late
      assert.strictEqual(closedEvents, 1, 'one close event for the old session');
    } finally {
      await settle([b.ws, a.ws]);
      seed();
    }
  });

  await t.test('the resume refuses each closing flag on its own', async () => {
    for (const flag of ['released', 'expectedClose']) {
      const session = await openSession();
      const move = await newSocket();
      const resumeKey = session.ctx.resumeKey;
      try {
        session.ctx[flag] = true;
        resume(session, move, resumeKey);
        await waitFor(() => move.seen.some((m) => m.t === P.T.ERROR), `the refusal for ${flag}`);
        assert.strictEqual(resumed(move.seen), false, `no resumed welcome for ${flag}`);
      } finally {
        await settle([move.ws, session.ws]);
        seed();
      }
    }
  });

});

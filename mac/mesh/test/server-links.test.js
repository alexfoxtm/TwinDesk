// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The Mac's server with many clients (adaptive keep-alive with a fake clock) and the tie-break of two
// computers that hold each other (one socket, not two), on real loopback sockets.
'use strict';

const assert = require('assert');
const P = require('../../../shared/protocol.js');
const { runTests } = require('./lib/run.js');
const { node, close, waitFor, pair, linked, socketCount, pairPhone, rawConnect, memoryStorage } = require('./lib/mesh.js');
const { LinkManager } = require('../links.js');
const { Wired } = require('../wired.js');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('keep-alive: a busy client is pinged every PING_MS, an idle one every IDLE_PING_MS', async () => {
  const clock = { t: 1e12 };
  const A = await node('A', { now: () => clock.t, tick: false });
  const B = await node('B');
  try {
    await pair(B, A); // B dials A: A's server holds B as a client
    await waitFor(() => A.server.clients.has(B.id), 'B as a client of A');
    const ctx = A.server.clients.get(B.id);
    const pings = [];
    const orig = A.server.send.bind(A.server);
    A.server.send = (c, msg) => {
      if (msg.t === P.T.PING) pings.push(c.deviceId);
      return orig(c, msg);
    };

    A.server.setBusy(B.id, false);
    ctx.lastTx = clock.t;
    clock.t += P.PING_MS + 100;
    A.server.liveness(clock.t);
    assert.strictEqual(pings.length, 0, 'idle: no ping after one second');
    clock.t += P.IDLE_PING_MS;
    A.server.liveness(clock.t);
    assert.strictEqual(pings.length, 1, 'idle: a ping after IDLE_PING_MS');

    A.server.setBusy(B.id, true);
    ctx.lastTx = clock.t;
    ctx.lastRx = clock.t; // B answers in time (the busy timeout is shorter than the idle one)
    clock.t += P.PING_MS + 100;
    ctx.lastRx = clock.t;
    A.server.liveness(clock.t);
    assert.strictEqual(pings.length, 2, 'busy: a ping after PING_MS');
    assert.strictEqual(A.server.phoneHolds(), false, 'nothing holds the server');
  } finally {
    close(A, B);
  }
});

test('a computer that is busy is never refused: a second device is accepted while one is busy', async () => {
  const A = await node('A');
  const B = await node('B');
  const C = await node('C');
  try {
    await pair(B, A);
    await waitFor(() => linked(A, B), 'B linked to A');
    A.server.setBusy(B.id, true);
    await pair(C, A); // a second device pairs and connects while B is busy
    await waitFor(() => linked(A, C), 'C linked to A');
    assert.strictEqual(A.server.clients.size, 2, 'both clients are connected');
  } finally {
    close(A, B, C);
  }
});

test('two computers that hold each other keep one socket between them (tie-break)', async () => {
  // A and B pair in both directions: each is a guest of the other. The smaller id dials; the larger
  // one waits for the inbound link and drops its own.
  const small = await node('S', { deviceId: '00000000-0000-4000-8000-000000000001', inboundWaitMs: 300 });
  const large = await node('L', { deviceId: 'ffffffff-ffff-4fff-8fff-ffffffffffff', inboundWaitMs: 300 });
  try {
    await pair(small, large);
    await pair(large, small);
    await waitFor(() => linked(small, large), 'the pair linked');
    await new Promise((r) => setTimeout(r, 1500));
    assert.ok(linked(small, large), 'still linked');
    assert.strictEqual(socketCount(small, large), 1, 'exactly one socket between them (never two)');
  } finally {
    close(small, large);
  }
});

test('a host\'s Tailscale addresses are kept for the next start', () => {
  const storage = memoryStorage();
  const device = { id: 'me', name: 'Me' };
  const first = new LinkManager({ device, storage });
  first.addGrant({ macId: 'host-1', macName: 'Host', os: 'mac', address: '10.0.0.2', port: 8443, fp: 'ab'.repeat(32), token: 'cd'.repeat(16) });
  assert.ok(!('tail' in storage.read('hosts.json', [])[0]), 'none known: none stored');
  const link = first.get('host-1');
  link.pairing.tail = ['100.64.0.5']; // as link.js does at the welcome
  link.store.save(link.pairing);
  first.close();
  const again = new LinkManager({ device, storage });
  assert.deepStrictEqual(again.get('host-1').pairing.tail, ['100.64.0.5']);
  again.close();
  storage.write('hosts.json', storage.read('hosts.json', []).map((e) => ({ ...e, tail: ['8.8.8.8', 5] })));
  const odd = new LinkManager({ device, storage });
  assert.ok(!odd.get('host-1').pairing.tail, 'only Tailscale addresses are taken from the file');
  odd.close();
});

test('scoped media offer follows only the configured paired WSS session', async () => {
  const mac = await node('Fixture Mac');
  const phoneId = '12'.repeat(16); // a device id: 32 lowercase hex
  const saved = process.env.TWINDESK_NETEM_PHONE;
  process.env.TWINDESK_NETEM_PHONE = phoneId;
  const wired = new Wired({ raw: mac.server, peer: mac.hub.facade, adb: { available: false } });
  let relay;
  const clients = [];
  try {
    const { startRelay } = await import('../../../tools/netem/relay.mjs');
    relay = await startRelay({ protocol: 'tcp', port: 43196, targetPort: mac.port, rtt: 0, loss: 0, jitter: 0 });
    const phone = await pairPhone(mac, { id: phoneId });
    clients.push(phone.client);
    phone.client.close();
    await waitFor(() => {
      const ctx = { authed: true, ws: { readyState: 1 }, netemRequested: true,
        deviceId: phoneId, os: P.OS.ANDROID, transport: 'ip', address: '127.0.0.1' };
      mac.server.netemIceFor(ctx);
      return !!ctx.netemIce;
    }, 'test TURN readiness');

    async function dial(token, requested) {
      const client = await rawConnect(43196);
      clients.push(client);
      assert.equal(P.normFingerprint(client.ws._socket.getPeerCertificate().fingerprint256), mac.fp);
      client.send({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: phoneId, name: 'Fixture Phone',
        os: P.OS.ANDROID, token, ...(requested ? { netem: 1 } : {}) });
      return { client, reply: await client.until(m => m.t === P.T.WELCOME || m.t === P.T.ERROR) };
    }

    const refused = await dial('invalid-fixture-token', true);
    assert.equal(refused.reply.t, P.T.ERROR);
    assert.equal(mac.server.clients.has(phoneId), false);
    const accepted = await dial(phone.token, true);
    assert.equal(accepted.reply.t, P.T.WELCOME);
    assert.equal(accepted.reply.macId, mac.id);
    const peer = mac.server.clients.get(phoneId);
    assert.equal(peer.ice, null, 'the test media path does not label Wi-Fi as USB');
    mac.server.send(peer, { t: P.T.RTC_OFFER, session: 1 });
    const offer = await accepted.client.until(m => m.t === P.T.RTC_OFFER);
    assert.equal(offer.ice.netem, true);
    assert.equal(offer.ice.iceServers[0].urls, 'turn:127.0.0.1:43200?transport=tcp');
    mac.server.send(peer, { t: P.T.AUDIO_OFFER });
    assert.equal((await accepted.client.until(m => m.t === P.T.AUDIO_OFFER)).ice, undefined);

    // With the test relay unavailable, a valid opted-in HELLO must not inherit USB TURN.
    const testIceFor = mac.server.netemIceFor;
    mac.server.netemIceFor = () => {};
    wired.turnOk = true;
    const noTestRelay = await dial(phone.token, true);
    assert.equal(noTestRelay.reply.t, P.T.WELCOME);
    assert.equal(peer.netemIce, null, 'the retired WSS session loses its test TURN offer');
    const noRelayPeer = mac.server.clients.get(phoneId);
    assert.equal(noRelayPeer.netemIce, undefined);
    assert.equal(noRelayPeer.ice, null);
    for (const t of [P.T.RTC_OFFER, P.T.AUDIO_OFFER]) {
      mac.server.send(noRelayPeer, { t });
      assert.equal((await noTestRelay.client.until(m => m.t === t)).ice, undefined);
    }

    mac.server.netemIceFor = testIceFor;
    const normal = await dial(phone.token, false);
    assert.equal(normal.reply.t, P.T.WELCOME);
    const usbPeer = mac.server.clients.get(phoneId);
    assert.equal(usbPeer.ice.iceServers[0].urls, 'turn:127.0.0.1:47802?transport=tcp');
    mac.server.send(usbPeer, { t: P.T.RTC_OFFER });
    assert.equal((await normal.client.until(m => m.t === P.T.RTC_OFFER)).ice.iceServers[0].urls,
      'turn:127.0.0.1:47802?transport=tcp');
  } finally {
    if (saved === undefined) delete process.env.TWINDESK_NETEM_PHONE;
    else process.env.TWINDESK_NETEM_PHONE = saved;
    clearInterval(wired.timer);
    for (const client of clients) client.close();
    await relay?.close();
    close(mac);
  }
});

runTests(tests, { virtualTime: true });

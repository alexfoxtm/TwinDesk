// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: sleep } = require('node:timers/promises');
const { performance } = require('node:perf_hooks');
const { Server } = require('../server.js');
const { Pairing } = require('../pairing.js');
const { Peer } = require('../peer.js');
const { Phone } = require('../phone.js');
const store = require('../store.js');
const P = require('../../shared/protocol.js');
const { loadTestCert, closeDirect, rawConnect, waitFor } = require('../mesh/test/lib/mesh.js');

const { T } = P;
const id = 'fixture-phone';
const token = 'fixture-phone-token';

async function fixture(t) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-phone-apps-'));
  store.init(profile);
  store.write('paired.json', [{ id, name: 'Fixture phone', os: P.OS.ANDROID, tokenHash: P.sha256Hex(token) }]);
  const tls = loadTestCert();
  const raw = new Server(tls, { hold: true });
  const pairing = new Pairing(raw, { macId: 'fixture-mac', macName: 'Fixture Mac', fp: tls.fp });
  const outgoing = new EventEmitter();
  outgoing.poke = () => {};
  const off = { TWINDESK_NO_FX2: process.env.TWINDESK_NO_FX2, TWINDESK_NO_IL: process.env.TWINDESK_NO_IL };
  for (const key of Object.keys(off)) process.env[key] = '1';
  let peer;
  try { peer = new Peer(raw, outgoing); }
  finally {
    for (const [key, saved] of Object.entries(off)) {
      if (saved === undefined) delete process.env[key]; else process.env[key] = saved;
    }
  }
  const phone = new Phone({ server: peer, raw, pairing });
  const clients = [];
  t.after(() => {
    for (const client of clients) client.close();
    closeDirect(raw);
    fs.rmSync(profile, { recursive: true, force: true });
  });
  raw.https.listen(0, '127.0.0.1');
  await once(raw.https, 'listening');
  return { phone, raw, peer, async dial() {
    const client = await rawConnect(raw.https.address().port);
    clients.push(client);
    client.send({ t: T.HELLO, v: P.PROTOCOL_VERSION, id, token, os: P.OS.ANDROID, pa: 1 });
    // Wait for real socket traffic even when the inventory clock is paused.
    const signal = AbortSignal.timeout(8000);
    while (!client.count(T.WELCOME)) await once(client.ws, 'message', { signal });
    assert.equal((await client.until(m => m.t === T.WELCOME)).pa, 1);
    return client;
  } };
}

test('a late one-to-one close preserves the replacement inventory and rejects stale responses', async t => {
  const f = await fixture(t);
  const old = await f.dial();
  const oldCtx = f.raw.current;
  const version = 'a'.repeat(64);
  old.send({ t: T.PHONE_APPS, version, apps: [{ id: 'fixture.first' }] });
  await waitFor(() => f.phone.apps.length === 1, 'cached inventory');
  const closed = once(f.peer, 'closed');
  const client = await f.dial();
  assert.ok((await closed)[0] === oldCtx, 'the close belongs to the old authenticated context');
  assert.ok(f.phone.appsSession?.owner === f.raw.current.ws, 'old close cannot cancel the replacement inventory');
  assert.equal(f.phone.apps[0]?.id, 'fixture.first');

  f.peer.emit(`t:${T.PHONE_APPS}`, { version, apps: [] }, oldCtx, oldCtx.ws);
  assert.equal(f.phone.apps[0]?.id, 'fixture.first');
  client.send({ t: T.SCREEN_POLICY, accept: true });
  await waitFor(() => f.phone.appsSession?.waitingForFrame, 'viewer admission');
  client.send({ t: T.PHONE_APPS_READY });
  assert.equal((await client.until(m => m.t === T.PHONE_APPS_LIST)).version, version);
  assert.equal(old.count(T.PHONE_APPS_LIST), 0, 'an unsolicited valid list cleared the old timers');
  client.close();
  await waitFor(() => !f.phone.appsSession && !f.phone.apps.length, 'normal disconnect clears inventory');
});

test('a stalled viewer cannot postpone inventory beyond the authenticated session deadline', { timeout: 18_000 }, async t => {
  const f = await fixture(t);
  const start = Date.now();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: start });
  const transportStart = performance.now();
  const client = await f.dial();
  async function policy(accept) {
    const received = once(f.peer, `t:${T.SCREEN_POLICY}`);
    client.send({ t: T.SCREEN_POLICY, accept });
    await received;
    assert.equal(f.phone.appsSession?.waitingForFrame, accept);
  }
  await policy(true);
  t.mock.timers.tick(7500);
  await policy(false);
  await policy(true);
  assert.equal(client.count(T.PHONE_APPS_LIST), 0);
  t.mock.timers.tick(6499);
  assert.equal(f.phone.appsSession.requested, false);
  t.mock.timers.tick(1);
  assert.equal(f.phone.appsSession.requested, true, 'deadline is 14 s from authentication');
  const advanced = Date.now() - start;
  t.mock.timers.reset();
  await client.until(m => m.t === T.PHONE_APPS_LIST, 8500);
  const elapsed = advanced + (performance.now() - transportStart);
  assert.ok(elapsed >= 13_750 && elapsed < 15_750, `session deadline elapsed ${elapsed} ms`);
  client.send({ t: T.PHONE_APPS_READY });
  await sleep(60);
  assert.equal(client.count(T.PHONE_APPS_LIST), 1, 'presentation after deadline does not replay inventory');
});

test('inventory retries send failures and a dropped reply, then accepts an empty result on explicit retry', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = new EventEmitter();
  const ws = { readyState: 1 };
  const ctx = server.current = { ws, deviceId: id, os: P.OS.ANDROID, authed: true, appsPair: 'fixture', appsRequestId: true };
  const requests = [];
  server.send = (target, msg) => {
    assert.equal(target, ctx);
    return requests.push(msg) > 1;
  };
  const registry = { list: () => [] };
  const phone = new Phone({ server, raw: {}, discovery: registry, pairing: registry });
  server.emit('client', ctx);
  t.mock.timers.tick(4_000);
  assert.equal(phone.view.appsStatus, 'loading');
  assert.equal(requests.length, 1);

  t.mock.timers.tick(1_000);
  assert.equal(requests.length, 2);
  t.mock.timers.tick(8_000);
  assert.equal(requests.length, 3);
  assert.equal(requests[2].compact, true);
  server.emit(`t:${T.PHONE_APPS}`, { requestId: requests[1].requestId, apps: [{ id: 'late.app' }] }, ctx, ws);
  assert.equal(phone.view.appsStatus, 'loading');
  t.mock.timers.tick(8_000);
  assert.equal(phone.view.appsStatus, 'timeout');
  assert.equal(phone.retryApps('other-phone'), false);
  assert.equal(phone.retryApps(id), true);
  assert.equal(requests.length, 4);
  assert.equal(requests[3].compact, undefined);
  server.emit(`t:${T.PHONE_APPS}`, { requestId: requests[3].requestId, apps: [] }, ctx, ws);
  assert.equal(phone.view.appsStatus, 'ready');
  assert.deepEqual(phone.assetsView().apps, []);

  const afterInstall = phone.captureAppsRefresh();
  afterInstall();
  assert.equal(requests.length, 5);
  server.emit(`t:${T.PHONE_APPS}`, { requestId: requests[4].requestId, apps: [{ id: 'fixture.installed' }] }, ctx, ws);
  assert.equal(phone.apps[0]?.id, 'fixture.installed');

  server.send = () => false;
  assert.equal(phone.retryApps(id), true);
  for (let i = 0; i < 3; i++) t.mock.timers.tick(1_000);
  assert.equal(phone.view.appsStatus, 'error');
  assert.equal(phone.retryApps(id), true);
  ctx.released = true;
  t.mock.timers.tick(30_000);
  server.emit(`t:${T.PHONE_APPS}`, { requestId: phone.appsSession.requestId, apps: [{ id: 'stopped.app' }] }, ctx, ws);
  assert.equal(phone.apps[0]?.id, 'fixture.installed');
  assert.equal(phone.retryApps(id), false);
  afterInstall();
  assert.equal(phone.appsSession.attempts, 1, 'a delayed post-install refresh cannot restart a stopped generation');
});

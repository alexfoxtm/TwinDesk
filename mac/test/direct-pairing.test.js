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
const { Server } = require('../server.js');
const { Pairing } = require('../pairing.js');
const { Link } = require('../link.js');
const store = require('../store.js');
const P = require('../../shared/protocol.js');
const { loadTestCert, waitFor } = require('../mesh/test/lib/mesh.js');

const { startClock } = require('../mesh/test/lib/run.js');

const HEX64 = /^[0-9a-f]{64}$/;

test('Direct mode pairing', async (t) => {
  // Run the real reconnect backoff on the same clock as the loopback fixture.
  const stopClock = startClock();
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
  t.after(stopClock);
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
  });

  await t.test('paired again after Disconnect: a dropped connection comes back by itself', async () => {
    guest.disconnect();
    guest.asleep = true; // the host had said it was asleep, too
    assert.strictEqual(guest.status.state, 'stopped');
    await waitFor(() => !server.current, 'the host to see the Disconnect');

    guest.startPairing({ address: '127.0.0.1', port, name: 'Host Mac' });
    await waitFor(() => guest.pairState && guest.pairState.phase === 'code' && pairing.pending && pairing.pending.code, 'the second code');
    pairing.respond(true);
    guest.confirmCode();
    await waitFor(() => guest.authed && server.current, 'the second pairing to connect');
    assert.strictEqual(guest.stopped, null, 'the old Disconnect is over');
    assert.strictEqual(guest.asleep, false);

    const first = server.current;
    first.ws.terminate(); // the network drops, nobody pressed Disconnect
    await waitFor(() => guest.authed && server.current && server.current !== first, 'the guest to reconnect');
  });
});

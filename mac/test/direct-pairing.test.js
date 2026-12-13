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

test('Direct mode: host and guest show the same 6-digit code and finish pairing', async (t) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-direct-pairing-'));
  store.init(profile);
  const tls = loadTestCert();
  const hostId = crypto.randomUUID();
  const guestId = crypto.randomUUID();
  const server = new Server({ keyPem: tls.keyPem, certPem: tls.certPem }, { hold: true });
  const pairing = new Pairing(server, { macId: hostId, macName: 'Host Mac', fp: tls.fp });
  const guest = new Link({ macId: guestId, macName: 'Guest Mac' });
  t.after(() => {
    guest.disconnect();
    server.close();
    fs.rmSync(profile, { recursive: true, force: true });
  });
  server.https.listen(0, '127.0.0.1');
  await once(server.https, 'listening');
  const port = server.https.address().port;

  guest.startPairing({ address: '127.0.0.1', port, name: 'Host Mac' });
  await waitFor(
    () => guest.pairState && guest.pairState.phase === 'code' && pairing.pending && pairing.pending.code,
    'both sides to show the pairing code',
  );
  const shown = guest.pairState.code;
  const asked = pairing.pending.code;
  assert.strictEqual(shown, asked, 'the 6-digit codes must be equal in Direct mode');
  assert.match(shown, /^\d{6}$/);

  pairing.respond(true);
  guest.confirmCode();
  await waitFor(
    () => pairing.list().some((x) => x.id === guestId) && guest.authed && guest.host && guest.host.id === hostId,
    'the Direct pairing to finish and connect',
  );

  // The token the guest stored is the one whose hash the host kept, and nothing stays pending.
  const stored = guest.hosts.find((x) => x.id === hostId);
  assert.ok(stored && stored.token, 'the guest stored the host entry with its token');
  const kept = pairing.paired.find((x) => x.id === guestId);
  assert.ok(kept, 'the host kept the guest pairing');
  assert.strictEqual(kept.tokenHash, P.sha256Hex(stored.token), 'the host hash matches the guest token');
  assert.strictEqual(pairing.pending, null, 'no pairing stays pending on the host');
  assert.strictEqual(guest.pairState, null, 'no pairing stays pending on the guest');
});

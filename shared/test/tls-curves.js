// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with: node shared/test/tls-curves.js
'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const https = require('node:https');
const test = require('node:test');
const tls = require('node:tls');
const { withServerCurves } = require('../tls-curves.js');
const { makeIdentity } = require('../localsend/core.js');

const hybrid = 'X25519MLKEM768';
const classical = 'X25519:prime256v1';
const { keyPem: key, certPem: cert } = makeIdentity();

async function withServer(options, run) {
  const server = https.createServer(options);
  await once(server.listen(0, '127.0.0.1'), 'listening');
  try {
    await run(server);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function handshake(server, ecdhCurve) {
  const client = tls.connect({
    host: '127.0.0.1', port: server.address().port, servername: 'TwinDesk', ca: cert,
    minVersion: 'TLSv1.3', ecdhCurve,
  });
  client.setTimeout(5000, () => client.destroy(new Error('TLS handshake timed out')));
  try {
    await once(client, 'secureConnect');
    assert.equal(client.getProtocol(), 'TLSv1.3');
  } finally {
    client.destroy();
  }
}

test('the HTTPS server accepts hybrid-only and classical-only peers', async (t) => {
  const options = withServerCurves({ key, cert });
  if (!options.ecdhCurve) {
    try {
      tls.createSecureContext({ ecdhCurve: hybrid });
    } catch (error) {
      if (error.code !== 'ERR_CRYPTO_OPERATION_FAILED') throw error;
      t.skip('this Node runtime does not support X25519MLKEM768');
      return;
    }
  }
  assert.equal(options.ecdhCurve, `${hybrid}:${classical}`);
  await withServer(options, async (server) => {
    await handshake(server, hybrid);
    await handshake(server, 'X25519');
    await handshake(server, 'prime256v1');
  });

  await withServer({ key, cert, ecdhCurve: classical }, async (server) => {
    const rejected = once(server, 'tlsClientError');
    await assert.rejects(handshake(server, hybrid), /alert handshake failure/i);
    const [error] = await rejected;
    assert.match(error.code, /^ERR_SSL_NO_(?:SHARED_GROUPS|SUITABLE_KEY_SHARE)$/);
  });
});

test('an unrecognized group leaves the original HTTPS options usable', async (t) => {
  const createSecureContext = tls.createSecureContext;
  const probe = t.mock.method(tls, 'createSecureContext', () => (
    createSecureContext({ ecdhCurve: 'UnknownTwinDeskTestGroup:X25519:prime256v1' })
  ));
  const options = { key, cert, minVersion: 'TLSv1.2', requestCert: true, rejectUnauthorized: false };
  const fallback = withServerCurves(options);
  probe.mock.restore();
  assert.deepEqual(fallback, options);
  assert.equal(Object.hasOwn(fallback, 'ecdhCurve'), false);
  await withServer(fallback, (server) => handshake(server, 'X25519'));
});

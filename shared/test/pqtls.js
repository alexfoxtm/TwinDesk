// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/pqtls.js: the hybrid group is offered first, and a peer without it still connects.
// Run with: node shared/test/pqtls.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const tls = require('tls');
const { execFileSync } = require('child_process');
const { HYBRID, curve, withPq } = require('../pqtls.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-pqtls-'));
let key, cert;
try {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=td', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem')], { stdio: 'ignore' });
  key = fs.readFileSync(path.join(dir, 'k.pem'));
  cert = fs.readFileSync(path.join(dir, 'c.pem'));
} catch {
  console.log('pqtls: skipped (no openssl)');
  process.exit(0);
}

// One handshake with the given explicit groups ('' means the module's list), resolving to the
// group it used, or '' when it failed.
function group(serverGroups, clientGroups) {
  return new Promise((resolve) => {
    const server = tls.createServer(withPq({ key, cert, ...(serverGroups ? { ecdhCurve: serverGroups } : {}) }), (s) => s.end());
    server.on('tlsClientError', () => {});
    server.listen(0, '127.0.0.1', () => {
      const c = tls.connect(withPq({ host: '127.0.0.1', port: server.address().port, rejectUnauthorized: false, ...(clientGroups ? { ecdhCurve: clientGroups } : {}) }));
      const done = (name) => { c.destroy(); server.close(); resolve(name); };
      c.once('secureConnect', () => done(c.getEphemeralKeyInfo()?.name || ''));
      c.once('error', () => done(''));
    });
  });
}

(async () => {
  const offered = curve();
  assert.ok(offered.includes('X25519'), `X25519 is always offered: ${offered}`);
  if (offered.includes(HYBRID)) {
    // Both ends with the module's list take the hybrid.
    assert.strictEqual(await group(), HYBRID, 'both ends offering the hybrid negotiate it');
    // The older curve is not dropped: either end can be the one without the hybrid.
    assert.strictEqual(await group('X25519', ''), 'X25519', 'a server without the hybrid still connects');
    assert.strictEqual(await group('', 'X25519'), 'X25519', 'a client without the hybrid still connects');
  } else {
    console.log('pqtls: this OpenSSL has no X25519MLKEM768; checked the fallback only');
  }
  assert.strictEqual(await group('X25519', 'X25519'), 'X25519', 'the classical curve connects');
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('pqtls: ok');
})();

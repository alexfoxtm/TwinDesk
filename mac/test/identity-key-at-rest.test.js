// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/identity.js: the Mac identity key is sealed with safeStorage where it works, and a Mac that
// already paired keeps its key. A stand-in safeStorage and a temp directory are injected, so this
// never opens the real Keychain and never writes into the user's profile.
// Run: node --test mac/test/identity-key-at-rest.test.js
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const identity = require('../identity.js');

const PREFIX = 'sealed:';

function fakeSafeStorage({ available = true, failEncrypt = false } = {}) {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (text) => {
      if (failEncrypt) throw new Error('the OS store refused');
      return Buffer.from(PREFIX + text);
    },
    decryptString: (buf) => {
      const text = Buffer.from(buf).toString('utf8');
      if (!text.startsWith(PREFIX)) throw new Error('not sealed');
      return text.slice(PREFIX.length);
    },
  };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-identity-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function plainCert(dir) {
  return identity.ensureCert({ safeStorage: null, dir });
}

const keyFile = (dir) => path.join(dir, 'key.pem');
const sealedFile = (dir) => path.join(dir, 'key.enc');

test('without safeStorage the key stays a 0600 key.pem', (t) => {
  const dir = tempDir(t);
  const { keyPem } = plainCert(dir);
  assert.match(keyPem, /BEGIN (RSA )?PRIVATE KEY/);
  assert.equal(fs.existsSync(sealedFile(dir)), false);
  assert.equal(fs.statSync(keyFile(dir)).mode & 0o777, 0o600);
});

test('encryption unavailable is the same plaintext file', (t) => {
  const dir = tempDir(t);
  identity.ensureCert({ safeStorage: fakeSafeStorage({ available: false }), dir });
  assert.equal(fs.existsSync(keyFile(dir)), true);
  assert.equal(fs.existsSync(sealedFile(dir)), false);
});

test('with safeStorage a new key is sealed and no plaintext stays', (t) => {
  const dir = tempDir(t);
  const { keyPem, certPem } = identity.ensureCert({ safeStorage: fakeSafeStorage(), dir });
  assert.match(keyPem, /BEGIN (RSA )?PRIVATE KEY/);
  assert.equal(fs.existsSync(keyFile(dir)), false);
  assert.equal(fs.existsSync(sealedFile(dir)), true);
  assert.equal(fs.statSync(sealedFile(dir)).mode & 0o777, 0o600);
  assert.match(new crypto.X509Certificate(certPem).subject, /CN=MacShare/);
});

test('an existing key.pem migrates and keeps its key and certificate', (t) => {
  const dir = tempDir(t);
  const before = plainCert(dir);
  const certBefore = fs.readFileSync(path.join(dir, 'cert.pem'), 'utf8');
  const after = identity.ensureCert({ safeStorage: fakeSafeStorage(), dir });
  assert.equal(after.keyPem, before.keyPem);
  assert.equal(after.certPem, certBefore);
  assert.equal(fs.existsSync(keyFile(dir)), false);
  assert.equal(fs.existsSync(sealedFile(dir)), true);
  // The next start opens the sealed copy, with no plaintext file.
  const again = identity.ensureCert({ safeStorage: fakeSafeStorage(), dir });
  assert.equal(again.keyPem, before.keyPem);
});

test('a failed seal leaves the plaintext key in place', (t) => {
  const dir = tempDir(t);
  const before = plainCert(dir);
  const after = identity.ensureCert({ safeStorage: fakeSafeStorage({ failEncrypt: true }), dir });
  assert.equal(after.keyPem, before.keyPem);
  assert.equal(fs.existsSync(keyFile(dir)), true);
  assert.equal(fs.existsSync(sealedFile(dir)), false);
});

// A sealed-only identity, as after a successful migration: no key.pem, a key.enc, and a cert.
function sealedOnly(t) {
  const dir = tempDir(t);
  const { certPem } = identity.ensureCert({ safeStorage: fakeSafeStorage(), dir });
  assert.equal(fs.existsSync(keyFile(dir)), false);
  assert.equal(fs.existsSync(sealedFile(dir)), true);
  return {
    dir,
    fingerprint: new crypto.X509Certificate(certPem).fingerprint256,
    sealed: fs.readFileSync(sealedFile(dir)),
  };
}

// Every refusal leaves the identity exactly as it was: same certificate fingerprint, same
// sealed bytes, and no new plaintext key.
function assertUntouched({ dir, fingerprint, sealed }) {
  const certPem = fs.readFileSync(path.join(dir, 'cert.pem'), 'utf8');
  assert.equal(new crypto.X509Certificate(certPem).fingerprint256, fingerprint);
  assert.deepEqual(fs.readFileSync(sealedFile(dir)), sealed);
  assert.equal(fs.existsSync(keyFile(dir)), false);
}

test('a sealed key that cannot be decrypted is refused, not replaced', (t) => {
  const identityBefore = sealedOnly(t);
  const lockedStorage = {
    ...fakeSafeStorage(),
    decryptString: () => { throw new Error('the keychain is locked'); },
  };
  assert.throws(() => identity.ensureCert({ safeStorage: lockedStorage, dir: identityBefore.dir }),
    /could not be opened/);
  assertUntouched(identityBefore);
});

test('a sealed key with encryption unavailable is refused, not replaced', (t) => {
  const identityBefore = sealedOnly(t);
  assert.throws(
    () => identity.ensureCert({ safeStorage: fakeSafeStorage({ available: false }), dir: identityBefore.dir }),
    /OS store is unavailable/,
  );
  assertUntouched(identityBefore);
});

test('a sealed key with no Electron store is refused, not replaced', (t) => {
  const identityBefore = sealedOnly(t);
  assert.throws(() => identity.ensureCert({ safeStorage: null, dir: identityBefore.dir }),
    /OS store is unavailable/);
  assertUntouched(identityBefore);
});

test('the plaintext key stays when the sealed copy does not open to it', (t) => {
  const dir = tempDir(t);
  const before = plainCert(dir);
  const lyingStorage = {
    isEncryptionAvailable: () => true,
    encryptString: () => Buffer.from(PREFIX + 'a different key'),
    decryptString: (buf) => Buffer.from(buf).toString('utf8').slice(PREFIX.length),
  };
  const after = identity.ensureCert({ safeStorage: lyingStorage, dir });
  assert.equal(after.keyPem, before.keyPem);
  assert.equal(fs.existsSync(keyFile(dir)), true);
});

test('load passes the seam and leaves settings alone with an id', (t) => {
  const dir = tempDir(t);
  const settings = { macId: 'mac-1' };
  const id = identity.load(settings, { safeStorage: fakeSafeStorage(), dir });
  assert.equal(id.macId, 'mac-1');
  assert.equal(settings.macId, 'mac-1');
  assert.equal(fs.existsSync(keyFile(dir)), false);
  assert.equal(fs.existsSync(sealedFile(dir)), true);
});

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/identity.js: the TLS private key lives sealed by safeStorage (macOS Keychain), not in a plain
// identity/key.pem. An older build's key is migrated once, a stale plain key is never deleted before
// the cert says which key is real, and a stored key read back is the same one.
// Run: node mac/test/identity-keychain.test.js
'use strict';

const assert = require('assert');
const Module = require('module');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

// Electron's safeStorage, standing in for the Keychain. `sealed:` blobs can only be read while it is
// available, like a keychain item.
let available = true;
const calls = { encrypt: 0, decrypt: 0 };
const safeStorage = {
  isEncryptionAvailable: () => available,
  encryptString: (s) => { calls.encrypt++; return Buffer.from('sealed:' + s, 'utf8'); },
  decryptString: (b) => {
    calls.decrypt++;
    const s = b.toString('utf8');
    if (!s.startsWith('sealed:')) throw new Error('not a sealed key');
    return s.slice('sealed:'.length);
  },
};
const loadModule = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { safeStorage };
  return loadModule.call(this, id, ...args);
};

const store = require('../store.js');
const identity = require('../identity.js');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-identity-test-'));
const dir = path.join(root, 'profile');
store.init(dir);
const identityDir = () => path.join(dir, 'identity');
const keyFile = () => path.join(dir, 'identity', 'key.pem');
const sealedFile = () => path.join(dir, 'identity', 'key.enc');
const certFile = () => path.join(dir, 'identity', 'cert.pem');
const settings = () => ({ macId: 'fixture-mac' });
const matches = (keyPem, certPem) =>
  new crypto.X509Certificate(certPem).checkPrivateKey(crypto.createPrivateKey(keyPem));

function reset() {
  fs.rmSync(identityDir(), { recursive: true, force: true });
}

// A fresh key and cert, returned as PEM text.
function newPair() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-identity-pair-'));
  try {
    const key = path.join(tmp, 'key.pem');
    const cert = path.join(tmp, 'cert.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
      '-days', '1', '-subj', '/CN=Keychain Fixture'], { stdio: 'ignore' });
    return { keyPem: fs.readFileSync(key, 'utf8'), certPem: fs.readFileSync(cert, 'utf8') };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// What an older build left behind: a plain key, and its cert when one exists.
function putLegacy(keyPem, certPem) {
  fs.mkdirSync(identityDir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(keyFile(), keyPem, { mode: 0o600 });
  if (certPem) fs.writeFileSync(certFile(), certPem);
}

(async () => {
  // A legacy plain key and cert: the key moves into the Keychain, the cert is kept, the file is gone.
  reset();
  const legacy = newPair();
  putLegacy(legacy.keyPem, legacy.certPem);
  fs.chmodSync(keyFile(), 0o644); // what an older build left behind
  let id = identity.load(settings());
  assert.strictEqual(id.keyPem, legacy.keyPem, 'the migrated key is the one that was in key.pem');
  assert.strictEqual(id.certPem, legacy.certPem, 'the existing certificate is kept');
  assert.ok(fs.existsSync(sealedFile()), 'the sealed key is stored');
  assert.ok(!fs.existsSync(keyFile()), 'the plain private key file is removed');
  assert.strictEqual(fs.statSync(sealedFile()).mode & 0o777, 0o600, 'the sealed key is owner-only');
  assert.strictEqual(fs.statSync(path.dirname(sealedFile())).mode & 0o777, 0o700, 'its folder is owner-only');
  assert.ok(!fs.readFileSync(sealedFile(), 'utf8').includes('PRIVATE KEY'), 'no plain key in the stored blob');

  // Read back through the Keychain path: the same key and fingerprint, decrypted, not made again.
  const encryptions = calls.encrypt;
  const decryptions = calls.decrypt;
  id = identity.load(settings());
  assert.strictEqual(id.keyPem, legacy.keyPem, 'read back the same key');
  assert.strictEqual(calls.encrypt, encryptions, 'nothing sealed twice');
  assert.strictEqual(calls.decrypt, decryptions + 1, 'the stored key is decrypted');
  assert.ok(matches(id.keyPem, id.certPem), 'key and certificate still match');

  // A legacy key with no cert and no sealed key: it is really migrated, and a cert is made for it.
  reset();
  putLegacy(legacy.keyPem, null);
  id = identity.load(settings());
  assert.strictEqual(id.keyPem, legacy.keyPem, 'the key is kept');
  assert.ok(matches(id.keyPem, id.certPem), 'a certificate is made for it');
  assert.ok(fs.existsSync(sealedFile()), 'the plain key is sealed');
  assert.ok(!fs.existsSync(keyFile()), 'the plain key file is removed');

  // Nothing stored: a new pair is made, sealed, and reads back the same.
  reset();
  id = identity.load(settings());
  const first = id.keyPem;
  assert.ok(fs.existsSync(sealedFile()));
  assert.ok(!fs.existsSync(keyFile()));
  id = identity.load(settings());
  assert.strictEqual(id.keyPem, first, 'a new key reads back from the Keychain path');

  // Sealed A, then an older build writes plain B and a cert for B: B is the pair the cert names, so
  // it is resealed and kept, and only then is the plain file removed.
  reset();
  const A = newPair();
  putLegacy(A.keyPem, A.certPem);
  assert.strictEqual(identity.load(settings()).keyPem, A.keyPem); // A is sealed with cert A
  const B = newPair();
  putLegacy(B.keyPem, B.certPem);
  id = identity.load(settings());
  assert.strictEqual(id.keyPem, B.keyPem, 'the legacy key the cert names is kept');
  assert.strictEqual(id.certPem, B.certPem, 'its certificate is kept');
  assert.ok(!fs.existsSync(keyFile()), 'the plain copy is removed after resealing');
  assert.strictEqual(identity.load(settings()).keyPem, B.keyPem, 'B is now the sealed key');

  // Sealed A, plain B, cert still A: A is the identity, so B is removed and A is returned.
  reset();
  putLegacy(A.keyPem, A.certPem);
  identity.load(settings()); // seal A with cert A
  putLegacy(B.keyPem, null);
  id = identity.load(settings());
  assert.strictEqual(id.keyPem, A.keyPem, 'the sealed key is kept');
  assert.strictEqual(id.certPem, A.certPem, 'its certificate is kept');
  assert.ok(!fs.existsSync(keyFile()), 'the stale plain key is removed');

  // Sealed A, plain B, cert for neither: refuse, and leave both keys so nothing is lost.
  reset();
  putLegacy(A.keyPem, A.certPem);
  identity.load(settings()); // seal A with cert A
  const C = newPair();
  putLegacy(B.keyPem, C.certPem);
  assert.throws(() => identity.load(settings()), /key\.enc.*key\.pem|key\.pem.*key\.enc/);
  assert.ok(fs.existsSync(keyFile()), 'the plain key is left in place');
  assert.ok(fs.existsSync(sealedFile()), 'the sealed key is left in place');
  assert.strictEqual(fs.readFileSync(certFile(), 'utf8'), C.certPem, 'the cert is left untouched');

  // Keychain unavailable: refuse instead of writing the key anywhere in the clear.
  reset();
  putLegacy(legacy.keyPem, null);
  available = false;
  assert.throws(() => identity.load(settings()), /Keychain is not available/);
  assert.strictEqual(fs.readFileSync(keyFile(), 'utf8'), legacy.keyPem, 'the plain key is left untouched, not lost');
  assert.ok(!fs.existsSync(sealedFile()), 'nothing half-written');
  available = true;

  // A stored key that cannot be decrypted is an error: never silently replaced by a new identity.
  reset();
  fs.mkdirSync(identityDir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(sealedFile(), Buffer.from('garbage').toString('base64'), { mode: 0o600 });
  assert.throws(() => identity.load(settings()), /could not be read/);
  assert.ok(fs.existsSync(sealedFile()), 'the unreadable store is kept for recovery');

  // An empty store is damaged, not missing: it throws and no new identity is made.
  reset();
  fs.mkdirSync(identityDir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(sealedFile(), '', { mode: 0o600 });
  assert.throws(() => identity.load(settings()), /is empty/);
  assert.strictEqual(fs.readFileSync(sealedFile(), 'utf8'), '', 'the empty store is not replaced');
  assert.ok(!fs.existsSync(certFile()), 'no new identity is made');

  fs.rmSync(root, { recursive: true, force: true });
  console.log('identity-keychain: ok');
})().catch((e) => { console.error(e); process.exit(1); });

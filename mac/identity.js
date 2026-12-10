// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's identity: macId/macName in settings.json, a self-signed TLS cert and its fingerprint.
// The private key is sealed with Electron safeStorage (macOS Keychain-backed) in identity/key.enc,
// never kept in a plain file: a key left in identity/key.pem is migrated on the next start.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const P = require('../shared/protocol.js');
const store = require('./store');

const dir = () => store.filePath('identity');
const certPath = () => store.filePath('identity/cert.pem');
const sealedPath = () => store.filePath('identity/key.enc');
const legacyPath = () => store.filePath('identity/key.pem');

// safeStorage keeps its own master key in the macOS Keychain; the sealed key is useless without it.
function secure() {
  const { safeStorage } = require('electron');
  if (!safeStorage || !safeStorage.isEncryptionAvailable()) {
    throw new Error('the macOS Keychain is not available, so the identity key cannot be stored safely');
  }
  return safeStorage;
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

// The sealed key, decrypted, or null when none is stored yet. A stored key that cannot be read is an
// error, not "missing": making a new one would quietly change this Mac's identity and break pairing.
// load() runs once at start, before any window, so the synchronous Keychain read has no live session
// to freeze (unlike mac/smb.js, which decrypts while the app is running).
function readSealedKey() {
  const sealed = readText(sealedPath());
  if (sealed === null) return null; // no store yet: a legacy key or a brand-new identity
  // An empty file is a damaged store, not a missing one: making a new key would change this Mac's
  // identity and break pairing, so only ENOENT counts as "no key".
  if (!sealed.trim()) throw new Error(`${sealedPath()} is empty, so the identity key cannot be read`);
  try {
    return secure().decryptString(Buffer.from(sealed.trim(), 'base64'));
  } catch (e) {
    throw new Error(`the identity key in the Keychain could not be read: ${e.message}`);
  }
}

function writeSealedKey(keyPem) {
  const sealed = secure().encryptString(keyPem).toString('base64');
  const target = sealedPath();
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  try { fs.chmodSync(path.dirname(target), 0o700); } catch (_) { /* best effort */ }
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, sealed, { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, target);
}

function writeCert(certPem) {
  const target = certPath();
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, certPem, { mode: 0o644 });
  fs.renameSync(tmp, target);
}

// A plain key file from an older build, validated, or null when there is none.
function readLegacyKey() {
  const pem = readText(legacyPath());
  if (!pem) return null;
  try { crypto.createPrivateKey(pem); } catch (e) { throw new Error(`${legacyPath()} is not a usable private key: ${e.message}`); }
  return pem;
}

function publicDer(keyPem) {
  return crypto.createPublicKey(crypto.createPrivateKey(keyPem)).export({ type: 'spki', format: 'der' });
}

function sameKey(a, b) {
  try { return publicDer(a).equals(publicDer(b)); } catch (_) { return false; }
}

// Whether cert.pem belongs to this key. A cert that cannot be parsed is "no match", not a crash.
function certMatches(keyPem, certPem) {
  if (!keyPem || !certPem) return false;
  try {
    return new crypto.X509Certificate(certPem).checkPrivateKey(crypto.createPrivateKey(keyPem));
  } catch (_) {
    return false;
  }
}

function removeLegacyKey() {
  try {
    const size = fs.statSync(legacyPath()).size;
    fs.writeFileSync(legacyPath(), Buffer.alloc(size), { mode: 0o600 }); // best effort; the filesystem may keep old blocks
  } catch (_) { /* already gone */ }
  fs.rmSync(legacyPath(), { force: true });
}

function inTempDir(fn) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-identity-'));
  try {
    return fn(tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// A new self-signed key and certificate, made outside the profile so only the sealed result is kept.
function makePair() {
  return inTempDir((tmp) => {
    const keyFile = path.join(tmp, 'key.pem');
    const certFile = path.join(tmp, 'cert.pem');
    execFileSync(
      '/usr/bin/openssl',
      ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyFile, '-out', certFile,
        '-days', '3650', '-subj', '/CN=MacShare'],
      { stdio: 'ignore' },
    );
    return { keyPem: fs.readFileSync(keyFile, 'utf8'), certPem: fs.readFileSync(certFile, 'utf8') };
  });
}

// A certificate for a key we already hold (the cert file was lost or removed).
function makeCert(keyPem) {
  return inTempDir((tmp) => {
    const keyFile = path.join(tmp, 'key.pem');
    const certFile = path.join(tmp, 'cert.pem');
    fs.writeFileSync(keyFile, keyPem, { mode: 0o600 });
    execFileSync(
      '/usr/bin/openssl',
      ['req', '-x509', '-new', '-key', keyFile, '-out', certFile, '-days', '3650', '-subj', '/CN=MacShare'],
      { stdio: 'ignore' },
    );
    return fs.readFileSync(certFile, 'utf8');
  });
}

// The key/cert pair to run with. A plain key is only ever removed once we know which key cert.pem
// belongs to, and a pair that fails checkPrivateKey is never returned: a sealed key must not be
// paired with a different certificate, or tls.createSecureContext fails with "key values mismatch".
function ensureCert() {
  const sealedKey = readSealedKey(); // throws when the store is unreadable or empty
  const legacyKey = readLegacyKey();
  let certPem = readText(certPath());

  let keyPem = sealedKey;
  if (sealedKey && legacyKey && !sameKey(sealedKey, legacyKey)) {
    // Two different keys: cert.pem decides which one is the real identity.
    if (certMatches(legacyKey, certPem)) {
      // The older build's cert names the plain key: keep that pair and reseal it. Do not delete it.
      writeSealedKey(legacyKey);
      keyPem = legacyKey;
      removeLegacyKey();
    } else if (certMatches(sealedKey, certPem)) {
      removeLegacyKey(); // the cert names the sealed key: the plain copy is stale
    } else {
      throw new Error(`cannot tell which key ${certPath()} belongs to: it matches neither ` +
        `${sealedPath()} nor ${legacyPath()}. Both keys are kept; remove the stale one by hand.`);
    }
  } else if (sealedKey && legacyKey) {
    removeLegacyKey(); // same key: the plain copy is redundant
  } else if (legacyKey) {
    // No sealed key yet: migrate the plain key. Sealing happens before the file is removed.
    writeSealedKey(legacyKey);
    removeLegacyKey();
    keyPem = legacyKey;
  }

  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  if (!keyPem) {
    ({ keyPem, certPem } = makePair());
    writeSealedKey(keyPem);
    writeCert(certPem);
  } else if (!certMatches(keyPem, certPem)) {
    certPem = makeCert(keyPem);
    writeCert(certPem);
  }
  if (!certMatches(keyPem, certPem)) throw new Error(`${certPath()} does not match the identity key`);
  return { keyPem, certPem };
}

// Returns {macId, macName, keyPem, certPem, fp}. Persists a new macId in settings if needed.
function load(settings) {
  if (!settings.macId) {
    settings.macId = crypto.randomUUID();
    store.saveSettings(settings);
  }
  // MACSHARE_DEV_NAME: dev only, tells two copies on one Mac apart.
  const macName = process.env.MACSHARE_DEV_NAME || os.hostname().replace(/\.local$/i, '');
  const { keyPem, certPem } = ensureCert();
  const fp = P.normFingerprint(new crypto.X509Certificate(certPem).fingerprint256);
  return { macId: settings.macId, macName, keyPem, certPem, fp };
}

module.exports = { load };

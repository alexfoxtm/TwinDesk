// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's identity: macId/macName in settings.json, a self-signed TLS cert and its fingerprint.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const P = require('../shared/protocol.js');
const store = require('./store');

// The OS's safe storage (the Keychain on a Mac), asked for only when the key is used. A test
// replaces it through ensureCert's options, so nothing here opens the Keychain at load.
function osSafeStorage() {
  try {
    const { safeStorage } = require('electron');
    return safeStorage || null;
  } catch {
    return null;
  }
}

// Present and able to seal. A locked or missing OS store answers false, and the key stays a file.
function canSeal(safeStorage) {
  try {
    return !!(safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable());
  } catch {
    return false;
  }
}

function makeCert(keyFile, certFile, sealedFile) {
  execFileSync(
    '/usr/bin/openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyFile, '-out', certFile,
      '-days', '3650', '-subj', '/CN=MacShare'],
    { stdio: 'ignore' },
  );
  fs.chmodSync(keyFile, 0o600);
  // A new certificate and key make an old sealed key useless, and it would not match the cert.
  try { fs.unlinkSync(sealedFile); } catch { /* none */ }
}

// Returns {keyPem, certPem}. The key is sealed with safeStorage where it works: key.enc, and no
// plaintext key.pem. A Mac paired before this keeps its key.pem once (same fingerprint), then the
// sealed copy replaces it. Without safeStorage, or after a failed seal, key.pem stays, mode 0600.
// A sealed-only key that this start cannot open throws instead of being replaced.
function ensureCert({ safeStorage = osSafeStorage(), dir = store.filePath('identity') } = {}) {
  const keyFile = path.join(dir, 'key.pem');
  const sealedFile = path.join(dir, 'key.enc');
  const certFile = path.join(dir, 'cert.pem');
  const seal = canSeal(safeStorage);
  fs.mkdirSync(dir, { recursive: true });

  let keyPem = null;
  let sealed = false;
  // The plaintext key wins when both are there: it is the key the current certificate was made
  // with, and an interrupted migration leaves both. A sealed copy alone opens next.
  if (fs.existsSync(keyFile)) keyPem = fs.readFileSync(keyFile, 'utf8');
  if (!keyPem && fs.existsSync(sealedFile)) {
    // key.enc may be the only copy of this Mac's identity. If this start cannot open it, fail
    // closed: minting a new pair would change the fingerprint, every paired device would have to
    // pair again, and the old key would be gone for good. Leave the three files untouched.
    if (!seal) {
      throw new Error('identity: key.enc is the only key and the OS store is unavailable; refusing to replace it');
    }
    try {
      keyPem = safeStorage.decryptString(fs.readFileSync(sealedFile));
    } catch {
      throw new Error('identity: key.enc is the only key and it could not be opened; refusing to replace it');
    }
    if (!keyPem) {
      throw new Error('identity: key.enc is the only key and it opened empty; refusing to replace it');
    }
    sealed = true;
  }
  // Nothing usable: today's behavior, a new certificate and key (a stale sealed copy goes).
  if (!fs.existsSync(certFile) || !keyPem) {
    makeCert(keyFile, certFile, sealedFile);
    keyPem = fs.readFileSync(keyFile, 'utf8');
    sealed = false;
  }

  if (seal && keyPem) {
    if (!sealed) {
      try {
        fs.writeFileSync(sealedFile, safeStorage.encryptString(keyPem), { mode: 0o600 });
        fs.chmodSync(sealedFile, 0o600); // an older file keeps its mode through writeFileSync
        // Drop the plaintext only once the sealed copy provably opens to the same key.
        sealed = safeStorage.decryptString(fs.readFileSync(sealedFile)) === keyPem;
      } catch { /* key.pem stays: pairing still works */ }
    }
    if (sealed && fs.existsSync(keyFile)) {
      try { fs.unlinkSync(keyFile); } catch { /* stays; the next start tries again */ }
    }
  }
  return { keyPem, certPem: fs.readFileSync(certFile, 'utf8') };
}

// Returns {macId, macName, keyPem, certPem, fp}. Persists a new macId in settings if needed.
function load(settings, opts) {
  if (!settings.macId) {
    settings.macId = crypto.randomUUID();
    store.saveSettings(settings);
  }
  // MACSHARE_DEV_NAME: dev only, tells two copies on one Mac apart.
  const macName = process.env.MACSHARE_DEV_NAME || os.hostname().replace(/\.local$/i, '');
  const { keyPem, certPem } = ensureCert(opts);
  const fp = P.normFingerprint(new crypto.X509Certificate(certPem).fingerprint256);
  return { macId: settings.macId, macName, keyPem, certPem, fp };
}

module.exports = { load, ensureCert };

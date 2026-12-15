// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's identity: macId/macName in settings.json, a self-signed TLS cert and its fingerprint.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');
const { app, dialog, safeStorage } = require('electron');
const P = require('../shared/protocol.js');
const store = require('./store');

function readOptional(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return null;
  }
}

function makeCert(keyPem) {
  return execFileSync('/usr/bin/openssl', [
    'req', '-x509', '-new', '-key', '/dev/stdin', '-days', '3650', '-subj', '/CN=MacShare',
  ], { input: keyPem, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
}

function checkedIdentity(keyPem, certPem) {
  const cert = new crypto.X509Certificate(certPem);
  if (!cert.checkPrivateKey(crypto.createPrivateKey(keyPem))) {
    throw new Error('Mac identity certificate does not match its private key');
  }
  return { keyPem, certPem, fp: P.normFingerprint(cert.fingerprint256) };
}

// Write the sealed key and its certificate as one file, then prove they read back before
// retiring the legacy key. A failed proof restores what was there (or removes a first copy)
// and throws with the legacy key still in place: no path deletes it behind an unverified seal.
function publishSealedIdentity(identityFile, value, legacyKeyPath, fingerprint) {
  const target = store.filePath(identityFile);
  let previous = null;
  try {
    previous = fs.readFileSync(target);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  store.write(identityFile, value);
  let published = null;
  try {
    const { encryptedKey, certPem } = JSON.parse(fs.readFileSync(target, 'utf8'));
    published = checkedIdentity(safeStorage.decryptString(Buffer.from(encryptedKey, 'base64')), certPem);
  } catch {
    published = null;
  }
  if (published === null || published.fp !== fingerprint) {
    let rollbackError = null;
    try {
      if (previous === null) {
        fs.rmSync(target, { force: true });
      } else {
        // Put the previous copy back atomically, the way store.write publishes.
        const tmp = `${target}.${process.pid}.rollback.tmp`;
        fs.writeFileSync(tmp, previous);
        fs.renameSync(tmp, target);
      }
    } catch (err) {
      rollbackError = err;
    }
    const error = new Error('The saved Mac identity did not read back');
    if (rollbackError) error.cause = rollbackError;
    throw error;
  }
  fs.rmSync(legacyKeyPath, { force: true });
  return published;
}

function loadTlsIdentity() {
  const encryptionAvailable = safeStorage.isEncryptionAvailable();
  const identityFile = 'identity/tls.json';
  const legacyKeyPath = store.filePath('identity/key.pem');
  const saved = readOptional(store.filePath(identityFile));
  if (saved !== null) {
    const { encryptedKey, certPem } = JSON.parse(saved);
    let keyPem;
    try {
      if (!encryptionAvailable) throw new Error('Mac identity encryption is unavailable');
      keyPem = safeStorage.decryptString(Buffer.from(encryptedKey, 'base64'));
    } catch (err) {
      const legacyKey = readOptional(legacyKeyPath);
      if (legacyKey === null) throw err;
      // Use the saved certificate so the fallback retains the exact paired fingerprint.
      return checkedIdentity(legacyKey, certPem);
    }
    const identity = checkedIdentity(keyPem, certPem);
    // A launch interrupted after the write can finish migration without reimporting the key.
    fs.rmSync(legacyKeyPath, { force: true });
    return identity;
  }

  const legacyKey = readOptional(legacyKeyPath);
  const legacyCert = legacyKey === null ? null : readOptional(store.filePath('identity/cert.pem'));
  if (!encryptionAvailable) {
    if (legacyCert === null) throw new Error('Mac identity encryption is unavailable');
    return checkedIdentity(legacyKey, legacyCert);
  }

  const keyPem = legacyKey ?? crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  }).privateKey;
  const certPem = legacyCert ?? makeCert(keyPem);
  const identity = checkedIdentity(keyPem, certPem);
  let encryptedKey;
  try {
    encryptedKey = safeStorage.encryptString(keyPem).toString('base64');
  } catch (err) {
    if (legacyCert === null) throw err;
    return identity;
  }
  // Publish the encrypted key and its certificate together, and retire the old key only
  // after that sealed copy reads back as the same identity.
  return publishSealedIdentity(identityFile, { encryptedKey, certPem }, legacyKeyPath, identity.fp);
}

// Returns {macId, macName, keyPem, certPem, fp}. Persists a new macId in settings if needed.
function load(settings) {
  const identity = loadTlsIdentity();
  if (!settings.macId) {
    settings.macId = crypto.randomUUID();
    store.saveSettings(settings);
  }
  // MACSHARE_DEV_NAME: dev only, tells two copies on one Mac apart.
  const macName = process.env.MACSHARE_DEV_NAME || os.hostname().replace(/\.local$/i, '');
  return { macId: settings.macId, macName, ...identity };
}

function loadForStartup(settings) {
  try {
    return load(settings);
  } catch {
    dialog.showErrorBox('TwinDesk could not load its device identity',
      'Check that your login Keychain is unlocked and allows TwinDesk access, then reopen TwinDesk.');
    app.quit();
    return null;
  }
}

module.exports = { load, loadForStartup };

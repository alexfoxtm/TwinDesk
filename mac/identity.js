// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's identity: macId/macName in settings.json, a self-signed TLS cert and its fingerprint.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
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

function readOptionalBytes(file) {
  try {
    return fs.readFileSync(file);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return null;
  }
}

function sameBytes(a, b) {
  if (a === null || b === null) return a === b;
  return a.equals(b);
}

// Another copy of TwinDesk owns the sealed file now. Its bytes stay, the legacy key stays,
// and the message names neither a path nor any key material.
function identityChangedError() {
  const error = new Error('The saved Mac identity changed while it was being verified');
  error.code = 'IDENTITY_CHANGED';
  return error;
}

// The rollback itself failed: a recovery problem, not a Keychain denial. Its own code lets
// startup say so, and its message carries no path and none of the underlying error text.
function identityRestoreError(cause) {
  const error = new Error('The saved Mac identity could not be restored');
  error.code = 'IDENTITY_ROLLBACK';
  error.cause = cause;
  return error;
}

// Create the sealed key and its certificate as one file, prove they read back, and only then
// retire the legacy key. The file is created exclusively: a tls.json another copy published
// meanwhile is never overwritten, and a copy that replaces it during the proof is never
// deleted, restored over, or returned as if it were ours.
function publishSealedIdentity(identityFile, value, legacyKeyPath, fingerprint) {
  const target = store.filePath(identityFile);
  // Migration is reached only when tls.json was absent, so one on disk now is another copy's.
  if (readOptionalBytes(target) !== null) throw identityChangedError();
  const ours = Buffer.from(JSON.stringify(value, null, 2));
  const tmp = `${target}.${process.pid}.publish.tmp`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(tmp, ours);
  try {
    try {
      // A hard link publishes the bytes atomically and fails if the file appeared meanwhile.
      fs.linkSync(tmp, target);
    } catch (err) {
      if (err.code === 'EEXIST') throw identityChangedError();
      // Only a filesystem that has no hard links falls back; a real write error is not one.
      if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'EMLINK'].includes(err.code)) throw err;
      if (readOptionalBytes(target) !== null) throw identityChangedError();
      fs.renameSync(tmp, target);
    }
  } finally {
    fs.rmSync(tmp, { force: true });
  }

  let published = null;
  try {
    const { encryptedKey, certPem } = JSON.parse(fs.readFileSync(target, 'utf8'));
    published = checkedIdentity(safeStorage.decryptString(Buffer.from(encryptedKey, 'base64')), certPem);
  } catch {
    published = null;
  }

  // The decrypt may have let another copy replace the file. Read it again: only our bytes
  // may be rolled back, and only our bytes may retire the legacy key.
  if (!sameBytes(readOptionalBytes(target), ours)) throw identityChangedError();

  if (published !== null && published.fp === fingerprint) {
    fs.rmSync(legacyKeyPath, { force: true });
    return published;
  }

  try {
    if (!sameBytes(readOptionalBytes(target), ours)) throw identityChangedError();
    fs.rmSync(target, { force: true });
  } catch (err) {
    if (err.code === 'IDENTITY_CHANGED') throw err;
    throw identityRestoreError(err);
  }
  throw new Error('The saved Mac identity did not read back');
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
  } catch (err) {
    // A rollback that failed, or a sealed file another copy replaced, is a recovery problem:
    // say so without naming a path, the inner error, or the Keychain.
    if (err && err.code === 'IDENTITY_ROLLBACK') {
      dialog.showErrorBox('TwinDesk could not restore its saved device identity',
        'Quit every other copy of TwinDesk, then reopen it. Your existing identity was kept.');
    } else if (err && err.code === 'IDENTITY_CHANGED') {
      dialog.showErrorBox('TwinDesk found a different saved device identity',
        'Another copy of TwinDesk may be running. Quit every other copy, then reopen TwinDesk.');
    } else {
      dialog.showErrorBox('TwinDesk could not load its device identity',
        'Check that your login Keychain is unlocked and allows TwinDesk access, then reopen TwinDesk.');
    }
    app.quit();
    return null;
  }
}

module.exports = { load, loadForStartup };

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

function loadTlsIdentity() {
  const encryptionAvailable = safeStorage.isEncryptionAvailable();
  const identityFile = 'identity/tls.json';
  const pendingFile = 'identity/tls.pending.json';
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
    let identity;
    try {
      identity = checkedIdentity(keyPem, certPem);
    } catch (err) {
      // A decrypt can return a string that is not the saved key without throwing. Before giving
      // up, try the legacy key against the saved certificate, and keep both files when it fits.
      const legacyKey = readOptional(legacyKeyPath);
      if (legacyKey === null) throw err;
      return checkedIdentity(legacyKey, certPem);
    }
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
  // Write the sealed key and its certificate under a name no start ever loads, prove that file
  // reads back as this identity, and only then give it the real name. So tls.json is always a
  // proven copy: a stop in between, or a failed cleanup, leaves the plaintext key in charge of
  // the next start. One copy migrates at a time: both mains take the single-instance lock
  // before this runs, per data folder.
  store.write(pendingFile, { encryptedKey, certPem });
  try {
    const saved = JSON.parse(readOptional(store.filePath(pendingFile)));
    const readBack = checkedIdentity(
      safeStorage.decryptString(Buffer.from(saved.encryptedKey, 'base64')), saved.certPem);
    // It must be the identity sealed above, not merely a key and certificate that agree with
    // each other: a damaged certificate or a substituted pair would pass that check.
    if (readBack.keyPem !== identity.keyPem || readBack.certPem !== identity.certPem
      || readBack.fp !== identity.fp) {
      throw new Error('The saved Mac identity did not read back');
    }
  } catch (err) {
    // Drop the copy that did not verify; one that will not go is never loaded, and the next
    // try overwrites it. The legacy pair is kept and still starts; a fresh identity has nothing
    // to fall back to, so it fails instead of keeping a dead seal.
    try { fs.rmSync(store.filePath(pendingFile), { force: true }); } catch { /* never loaded */ }
    if (legacyCert === null) throw err;
    return identity;
  }
  fs.renameSync(store.filePath(pendingFile), store.filePath(identityFile));
  fs.rmSync(legacyKeyPath, { force: true });
  return identity;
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

// One identity load per process. The flight is published before the loader runs, so a call
// that reenters from inside the loader shares it and starts no second load. A settled
// success is reused as is, and a rejection is kept: a denial is never retried, so it costs
// no second decrypt and no second dialog.
function singleFlight(loader) {
  let flight = null;
  return (...args) => {
    if (flight) return flight;
    flight = { settled: false };
    try {
      flight.value = loader(...args);
    } catch (err) {
      flight.error = err;
    }
    flight.settled = true;
    return flight;
  };
}

const ready = singleFlight(load);

function loadForStartup(settings) {
  const flight = ready(settings);
  if (!flight.settled) return null; // asked from inside the loader: nothing to start with yet
  if (flight.error) {
    // Only the call that fails reports it; a later call reuses the same denial.
    if (!flight.reported) {
      flight.reported = true;
      dialog.showErrorBox('TwinDesk could not load its device identity',
        'Check that your login Keychain is unlocked and allows TwinDesk access, then reopen TwinDesk.');
      app.quit();
    }
    return null;
  }
  return flight.value;
}

module.exports = { load, loadForStartup, ready, singleFlight };

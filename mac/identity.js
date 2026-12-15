// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's identity: macId/macName in settings.json, a self-signed TLS cert and its fingerprint.
// The private key is kept by mac/keychain.js (the app's data protection keychain item when the
// signature grants one, else Electron's safeStorage). A profiled data protection seal also keeps
// a verified login-keychain encryptedKey, which a regular build can still open. identity/key.pem
// is removed once that copy is stored, and kept only when the login keychain cannot make one.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { app, dialog } = require('electron');
const P = require('../shared/protocol.js');
const store = require('./store');
const Keychain = require('./keychain.js');

const IDENTITY = 'identity/tls.json';
const MARKER = 'identity/keychain-v2';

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

// The native data protection item, only for the packaged app: a dev copy must never touch the
// installed app's keychain item. Without the helper (or the signature's keychain group, which
// the helper then reports) the store falls back to the login keychain. A build that authorized
// the keychain group ships the helper app-like with its embedded profile (build-app.sh), so the
// bundle's executable is preferred; the plain helper is the always-executable fallback.
function dataProtection() {
  if (process.platform !== 'darwin' || !app.isPackaged) return null;
  const release = path.join(__dirname, '..', 'mac-helper', '.build', 'release');
  const bundled = path.join(release, 'twindesk-keychain.app', 'Contents', 'MacOS', 'twindesk-keychain');
  const plain = path.join(release, 'twindesk-keychain');
  const helper = fs.existsSync(bundled) ? bundled : fs.existsSync(plain) ? plain : null;
  if (!helper) return null;
  return require('./dp-keychain.js').create({ helper });
}

function secrets() {
  return Keychain.createStore({ dp: dataProtection(), safeStorage: require('electron').safeStorage });
}

function readSavedIdentity() {
  const text = readOptional(store.filePath(IDENTITY));
  if (text === null) return null;
  const saved = JSON.parse(text);
  return saved && typeof saved === 'object' ? saved : null;
}

function savedLoginFallback(saved) {
  return saved && typeof saved.encryptedKey === 'string' && saved.encryptedKey ? saved.encryptedKey : '';
}

// encryptedKey is the login-keychain copy. A regular build cannot open a data protection seal, so
// this is the copy it reads. An existing value is kept byte for byte: sealing another one would
// write the login item again, and a differently signed build is prompted on every write.
function loginCopy(vault, keyPem, saved) {
  const existing = savedLoginFallback(saved);
  if (existing) return existing;
  if (!vault || typeof vault.loginFallback !== 'function') return '';
  return vault.loginFallback(keyPem) || '';
}

// With a verified login copy, key.pem is removed: that copy is what a regular build reads, so the
// profile does not also keep a plaintext key. Without one, a data protection seal is unreadable
// on a regular build, and key.pem is the last recoverable key. An imported file stays; a fresh
// key is written.
function settleLegacyKey(keyPem) {
  const legacyKeyPath = store.filePath('identity/key.pem');
  const saved = readSavedIdentity();
  const dpOnly = !!(saved && typeof saved.key === 'string' && saved.key.startsWith(Keychain.PREFIX)
    && !savedLoginFallback(saved));
  if (dpOnly) {
    if (!fs.existsSync(legacyKeyPath)) {
      fs.mkdirSync(path.dirname(legacyKeyPath), { recursive: true });
      fs.writeFileSync(legacyKeyPath, keyPem, { mode: 0o600 });
    }
    return;
  }
  fs.rmSync(legacyKeyPath, { force: true });
}

function rememberLoginFallback(vault, keyPem) {
  const saved = readSavedIdentity();
  if (!saved || savedLoginFallback(saved)) return;
  if (typeof saved.key !== 'string' || !saved.key.startsWith(Keychain.PREFIX)) return;
  const encryptedKey = loginCopy(vault, keyPem, saved);
  if (!encryptedKey) return;
  store.write(IDENTITY, { ...saved, encryptedKey });
}

// Move the saved key to the data protection item once, and only after the file written for it
// reads back. The old login copy stays in encryptedKey: a build that cannot open the new item
// starts from the login keychain instead of losing the identity. The marker is what makes it once.
// Migration is an upgrade, never a requirement: a failed re-seal or write leaves the legacy value
// in the file, writes no marker and returns normally, so the identity that already loaded is used
// and the next launch tries again. A failed read-back happens after the write: the migrated value
// stays in the file, keychain.js declines to re-seal an already-migrated value, so the next
// launch loads it and writes no marker either. No identity is lost in any of these cases.
function keepUnderDataProtection(secrets, sealed, keyPem, certPem) {
  const marker = store.filePath(MARKER);
  if (fs.existsSync(marker)) return;
  try {
    const resealed = secrets.reseal(sealed);
    if (!resealed) return;
    const saved = readSavedIdentity() || {};
    const next = { key: resealed, certPem };
    // A primary that is not the login seal can still have an encryptedKey beside it. The rewrite
    // keeps those bytes. Only a missing copy is sealed, and only when it reads back.
    const encryptedKey = savedLoginFallback(saved)
      || (sealed.startsWith('enc:') ? sealed.slice(4) : '')
      || loginCopy(secrets, keyPem, saved);
    if (encryptedKey) next.encryptedKey = encryptedKey;
    store.write(IDENTITY, next);
    const written = JSON.parse(fs.readFileSync(store.filePath(IDENTITY), 'utf8'));
    if (secrets.unseal(written.key) === keyPem) fs.writeFileSync(marker, 'v2\n', { mode: 0o600 });
  } catch (_) {
    // No marker: the next launch tries again. The legacy value is still in the file.
  }
}

function loadTlsIdentity() {
  const vault = secrets();
  const encryptionAvailable = vault.available();
  const legacyKeyPath = store.filePath('identity/key.pem');
  const saved = readOptional(store.filePath(IDENTITY));
  if (saved !== null) {
    const { key, encryptedKey, certPem } = JSON.parse(saved);
    // key is the newest form; encryptedKey is the old one, kept as the fallback.
    const sealed = typeof key === 'string' && key ? key
      : typeof encryptedKey === 'string' && encryptedKey ? 'enc:' + encryptedKey : null;
    if (!sealed) throw new Error('the saved Mac identity has no key');
    let keyPem;
    try {
      if (!encryptionAvailable) throw new Error('Mac identity encryption is unavailable');
      keyPem = vault.unseal(sealed);
    } catch (err) {
      const fallback = sealed === key && typeof encryptedKey === 'string' && encryptedKey;
      if (fallback) {
        try { keyPem = vault.unseal('enc:' + encryptedKey); } catch (_) { /* reported below */ }
      }
      if (!keyPem) {
        const legacyKey = readOptional(legacyKeyPath);
        if (legacyKey === null) throw err;
        // Use the saved certificate so the fallback retains the exact paired fingerprint.
        return checkedIdentity(legacyKey, certPem);
      }
    }
    const identity = checkedIdentity(keyPem, certPem);
    // A launch interrupted after the write can finish migration without reimporting the key.
    // The login copy is stored before the legacy file is settled, including when a marker
    // already stopped the one-time re-seal below.
    rememberLoginFallback(vault, keyPem);
    settleLegacyKey(keyPem);
    keepUnderDataProtection(vault, sealed, keyPem, certPem);
    settleLegacyKey(keyPem);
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
  let sealed;
  try {
    sealed = vault.seal(keyPem);
  } catch (err) {
    if (legacyCert === null) throw err;
    return identity;
  }
  // An old build only understands encryptedKey, so a legacy seal keeps that shape. A data
  // protection seal has a prefix only this store reads, and also keeps a verified login copy
  // when this build can read that copy back. The legacy file is removed only in that case.
  const next = { certPem };
  if (sealed.startsWith(Keychain.PREFIX)) {
    next.key = sealed;
    const encryptedKey = loginCopy(vault, keyPem, null);
    if (encryptedKey) next.encryptedKey = encryptedKey;
  } else {
    next.encryptedKey = sealed.slice(4);
  }
  store.write(IDENTITY, next);
  settleLegacyKey(keyPem);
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

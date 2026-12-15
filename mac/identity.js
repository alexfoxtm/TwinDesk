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
    if (err.code !== 'ENOENT') throw tag(err, 'storage');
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
    if (err.code !== 'ENOENT') throw tag(err, 'storage');
    return null;
  }
}

// A filesystem that cannot hard-link has no way to publish exclusively. It keeps the matching
// legacy pair (the encryption-failure fallback) instead of writing a plaintext key.
const UNSUPPORTED_LINK_CODES = ['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'EMLINK'];

// Mark where a failure came from, so startup can choose its message: a filesystem problem is
// storage, a safeStorage problem is the Keychain, and anything else is generic. The original
// error object is kept (its message and code are unchanged), only tagged once.
function tag(err, kind) {
  if (err && typeof err === 'object' && err.kind === undefined) err.kind = kind;
  return err;
}

// Another copy of TwinDesk owns the sealed file now. Its bytes stay, the legacy key stays,
// and the message names neither a path nor any key material.
function identityChangedError() {
  const error = new Error('The saved Mac identity changed while it was being verified');
  error.code = 'IDENTITY_CHANGED';
  return error;
}

// Read the whole of an open file descriptor from the start, without trusting the path (the
// name could have been replaced while this process still holds the original inode).
function readAllFromFd(fd) {
  const size = fs.fstatSync(fd).size;
  const buffer = Buffer.alloc(size);
  let read = 0;
  while (read < size) {
    const n = fs.readSync(fd, buffer, read, size - read, read);
    if (n === 0) break;
    read += n;
  }
  return buffer.subarray(0, read);
}

// Prove the bytes in the still-open temp decrypt to the expected identity. Nothing is
// published if this throws: a parse or mismatch failure is generic, a decrypt failure is
// the Keychain.
function verifySealedBytes(bytes, fingerprint) {
  let parsed;
  try {
    parsed = JSON.parse(bytes.toString('utf8'));
  } catch (err) {
    throw tag(err, 'generic');
  }
  let keyPem;
  try {
    keyPem = safeStorage.decryptString(Buffer.from(parsed.encryptedKey, 'base64'));
  } catch (err) {
    throw tag(err, 'keychain');
  }
  let verified;
  try {
    verified = checkedIdentity(keyPem, parsed.certPem);
  } catch (err) {
    throw tag(err, 'generic');
  }
  if (verified.fp !== fingerprint) {
    throw tag(new Error('The saved Mac identity did not read back'), 'generic');
  }
  return verified;
}

// Write the sealed key and certificate to an exclusive random temp, prove that temp reads
// back as this identity, and only then publish it with one exclusive hard link and retire
// the legacy key. A tls.json on disk is never renamed over and never removed: another
// copy's file stays exactly as it is, and the legacy key stays with it.
//
// Single-writer assumption: one copy of TwinDesk publishes at a time. The link and the
// inode check are each atomic, but there is no portable compare-and-swap between them, so a
// replacement that lands after the check cannot be detected; see docs/mac-identity-startup.md.
function publishSealedIdentity(identityFile, value, legacyKeyPath, identity, fallback) {
  const target = store.filePath(identityFile);
  // Migration is reached only when tls.json was absent, so one on disk now is another copy's.
  if (readOptionalBytes(target) !== null) throw identityChangedError();
  const ours = Buffer.from(JSON.stringify(value, null, 2));
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
  } catch (err) {
    throw tag(err, 'storage');
  }
  const tmp = `${target}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.publish.tmp`;
  let fd;
  try {
    // wx+ is an exclusive create (never an existing name) that also allows the read-back.
    fd = fs.openSync(tmp, 'wx+', 0o600);
  } catch (err) {
    throw tag(err, 'storage');
  }
  try {
    try {
      fs.writeFileSync(fd, ours);
      fs.fsyncSync(fd);
    } catch (err) {
      throw tag(err, 'storage');
    }

    // Verify before publishing: the temp is read through its open descriptor, decrypted and
    // checked against the stored certificate and fingerprint. A failure publishes nothing.
    const verified = verifySealedBytes(readAllFromFd(fd), identity.fp);

    try {
      // The only publish: an exclusive hard link. An existing tls.json is EEXIST, never
      // overwritten, and this never renames.
      fs.linkSync(tmp, target);
    } catch (err) {
      if (err.code === 'EEXIST') throw identityChangedError();
      if (!UNSUPPORTED_LINK_CODES.includes(err.code)) throw tag(err, 'storage');
      // No hard links here: keep the matching legacy pair, or fail without writing a key.
      if (fallback === null) throw tag(err, 'storage');
      return fallback;
    }

    // The link is ours only if the still-open temp and the published name are one inode.
    // A rename over it since then is another copy's file: refuse, and leave it in place.
    let sameFile;
    try {
      const tempStat = fs.fstatSync(fd);
      const targetStat = fs.statSync(target);
      sameFile = tempStat.dev === targetStat.dev && tempStat.ino === targetStat.ino;
    } catch (err) {
      throw tag(err, 'storage');
    }
    if (!sameFile) throw identityChangedError();

    try {
      fs.rmSync(legacyKeyPath, { force: true });
    } catch (err) {
      throw tag(err, 'storage');
    }
    return verified;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* the temp is removed below regardless */ }
    }
    try { fs.rmSync(tmp, { force: true }); } catch { /* best effort: never touches tls.json */ }
  }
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
      tag(err, 'keychain');
      const legacyKey = readOptional(legacyKeyPath);
      if (legacyKey === null) throw err;
      // Use the saved certificate so the fallback retains the exact paired fingerprint.
      return checkedIdentity(legacyKey, certPem);
    }
    const identity = checkedIdentity(keyPem, certPem);
    // A launch interrupted after the write can finish migration without reimporting the key.
    try {
      fs.rmSync(legacyKeyPath, { force: true });
    } catch (err) {
      throw tag(err, 'storage');
    }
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
    if (legacyCert === null) throw tag(err, 'keychain');
    return identity;
  }
  // Publish the encrypted key and its certificate together, and retire the old key only
  // after that sealed copy reads back as the same identity. `fallback` is the matching legacy
  // pair, kept when the filesystem cannot hard-link; a fresh identity has none.
  return publishSealedIdentity(identityFile, { encryptedKey, certPem }, legacyKeyPath, identity,
    legacyCert === null ? null : identity);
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
    // Each message names no path and no inner error. The source tag decides which one:
    // another copy's file, a filesystem problem, the Keychain, or a generic refusal.
    if (err && err.code === 'IDENTITY_CHANGED') {
      dialog.showErrorBox('TwinDesk found a different saved device identity',
        'Another copy of TwinDesk may be running. Quit every other copy, then reopen TwinDesk.');
    } else if (err && err.kind === 'storage') {
      dialog.showErrorBox('TwinDesk could not save its device identity',
        'Check that the disk has free space and TwinDesk can write its data folder, then reopen TwinDesk.');
    } else if (err && err.kind === 'keychain') {
      dialog.showErrorBox('TwinDesk could not load its device identity',
        'Check that your login Keychain is unlocked and allows TwinDesk access, then reopen TwinDesk.');
    } else {
      dialog.showErrorBox('TwinDesk could not load its device identity',
        'Your saved identity could not be verified. Quit every other copy of TwinDesk, then reopen it.');
    }
    app.quit();
    return null;
  }
}

module.exports = { load, loadForStartup };

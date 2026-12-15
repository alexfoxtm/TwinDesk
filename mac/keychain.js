// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's keychain-backed secrets, in one place.
//
// Two backings, best first:
//   1. The data protection keychain (SecItem with kSecUseDataProtectionKeychain, through
//      mac/dp-keychain.js and mac-helper/Sources/twindesk-keychain): items belong to the app's
//      own access group, so a rebuilt or re-signed binary of this app still reads its own item
//      and macOS never asks the person to allow it. Only a build whose signature grants a
//      keychain group can use it; without one the OS answers errSecMissingEntitlement and we
//      fall back (mac/dp-keychain.js says how).
//   2. Electron's safeStorage: one "<app name> Safe Storage" item in the login keychain. Its ACL
//      is tied to the binary that made it, so a differently signed build of the same app gets
//      the "wants to use your confidential information" prompt. It stays as the fallback while
//      the login keychain (opened by the Mac's own password) is the only item available.
//
// Nothing here ever lists the keychain or looks up a name it was not given: OWN_ITEMS is the
// whole set of items this app made (d). A value that does not carry this store's own prefix is
// handed to the legacy backing only; an unknown shape is refused, never guessed.
'use strict';

const crypto = require('crypto');

const PREFIX = 'tdk2:'; // this store's sealed values; everything else is a legacy value
const AAD = Buffer.from('twindesk secret store v2');
const INFO = Buffer.from('twindesk secret store v2');
const MASTER_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

// Every keychain item this app owns. A name outside this table is a bug, not a lookup.
const OWN_ITEMS = Object.freeze({
  secrets: Object.freeze({ service: 'io.github.alexfoxtm.twindesk.secrets', account: 'master-v2' }),
});

// Only an own entry of the table is an item: a plain lookup would also find inherited names
// ('constructor', 'toString'), and an inherited function must never reach the helper's argv.
function ownItem(name) {
  const item = Object.prototype.hasOwnProperty.call(OWN_ITEMS, name) ? OWN_ITEMS[name] : null;
  if (!item) throw new Error('not a TwinDesk keychain item');
  return item;
}

// The app's own access group is the one macOS derives from its signature. Nothing here passes
// kSecAttrAccessGroup: naming a group of our own would be a guess, and naming another app's is
// exactly what the old ACL prompts punished.

function derive(master) {
  return Buffer.from(crypto.hkdfSync('sha256', master, Buffer.alloc(0), INFO, 32));
}

function sealWith(master, text) {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', derive(master), iv);
  cipher.setAAD(AAD);
  const body = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

function openWith(master, value) {
  const raw = Buffer.from(value.slice(PREFIX.length), 'base64');
  if (raw.length < IV_BYTES + TAG_BYTES) throw new Error('the sealed value is too short');
  const iv = raw.subarray(0, IV_BYTES);
  const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const body = raw.subarray(IV_BYTES + TAG_BYTES);
  const decipher = crypto.createDecipheriv('aes-256-gcm', derive(master), iv);
  decipher.setAAD(AAD);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}

// dp: {get(name) → Buffer|null, set(name, Buffer), remove(name)} (mac/dp-keychain.js).
// safeStorage: Electron's, for legacy values. fallback: {seal(text), unseal(value)} only for a
// caller that explicitly allows a plain value (the Mac password path); off by default.
function createStore({ dp = null, safeStorage = null, fallback = null } = {}) {
  let master = null; // this session's data protection key, once read or made
  let dpFailed = false; // one failed attempt a session; the login keychain is the fallback

  function masterKey() {
    if (master) return master;
    if (!dp || dpFailed) throw new Error('the data protection keychain is not available');
    try {
      const saved = dp.get('secrets');
      if (saved) {
        if (saved.length !== MASTER_BYTES) throw new Error('the saved key has the wrong length');
        master = Buffer.from(saved);
        return master;
      }
      const made = crypto.randomBytes(MASTER_BYTES);
      dp.set('secrets', made);
      const back = dp.get('secrets');
      if (!back || !back.equals(made)) throw new Error('the key could not be read back');
      master = made;
      return master;
    } catch (err) {
      dpFailed = true; // no retry this session, and the error carries no key material
      throw err;
    }
  }

  function dataProtectionReady() {
    try { masterKey(); return true; } catch (_) { return false; }
  }

  function legacyAvailable() {
    try { return !!(safeStorage && safeStorage.isEncryptionAvailable()); } catch (_) { return false; }
  }

  function seal(text) {
    if (dp && !dpFailed) {
      try { return sealWith(masterKey(), text); } catch (_) { /* the fallback below */ }
    }
    if (legacyAvailable()) {
      return 'enc:' + safeStorage.encryptString(String(text)).toString('base64');
    }
    if (fallback) return fallback.seal(String(text));
    throw new Error('no keychain is available to keep this secret');
  }

  function unseal(value) {
    if (typeof value !== 'string' || !value) return '';
    if (value.startsWith(PREFIX)) return openWith(masterKey(), value);
    if (value.startsWith('enc:')) {
      if (!safeStorage) throw new Error('the login keychain is not available');
      return safeStorage.decryptString(Buffer.from(value.slice(4), 'base64'));
    }
    if (fallback && fallback.owns(value)) return fallback.unseal(value);
    // Not this store's value and not a legacy one this build knows: refuse without touching
    // either keychain. It may belong to another app, and reading it would ask the person.
    throw new Error('not a TwinDesk sealed value');
  }

  // A login-keychain copy of text, base64 without the enc: prefix, or null. This is the copy a
  // build that cannot open the data protection item still reads. It never seals with that item,
  // and it is kept only when this same build can read the identical text back. Never throws.
  function loginFallback(text) {
    if (!legacyAvailable()) return null;
    try {
      const sealed = 'enc:' + safeStorage.encryptString(String(text)).toString('base64');
      return unseal(sealed) === String(text) ? sealed.slice(4) : null;
    } catch (_) {
      return null;
    }
  }

  // The value re-sealed under the data protection item, or null when that cannot be done and
  // read back. Never throws and never logs: a failure just leaves the legacy value in place.
  function reseal(value) {
    if (!value || value.startsWith(PREFIX) || !dp || dpFailed) return null;
    try {
      const text = unseal(value);
      const sealed = sealWith(masterKey(), text);
      return openWith(masterKey(), sealed) === text ? sealed : null;
    } catch (_) {
      return null;
    }
  }

  return {
    seal,
    unseal,
    reseal,
    loginFallback,
    // A read-only question: the login keychain is checked first, so a build without the data
    // protection entitlement does not attempt a keychain write just to answer it.
    available: () => legacyAvailable() || dataProtectionReady() || !!fallback,
    usesDataProtection: dataProtectionReady,
  };
}

module.exports = { createStore, ownItem, OWN_ITEMS, PREFIX, MASTER_BYTES };

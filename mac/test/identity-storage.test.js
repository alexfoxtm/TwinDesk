// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with node --test mac/test/identity-storage.test.js.
'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createPrivateKey, generateKeyPairSync, X509Certificate } = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const P = require('../../shared/protocol.js');
const store = require('../store');

// Reuse only the immutable PEM strings. Each fixture still migrates its own files.
let legacyPair;
function fixture(t, encryptionAvailable = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-identity-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  store.init(dir);
  let decryptFailure = false;
  let decryptWrongKey = false;
  // A valid key that is not the one sealed: a damaged seal can decrypt to this without throwing.
  const otherKey = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  }).privateKey;
  const safeStorage = {
    isEncryptionAvailable: () => encryptionAvailable,
    // Reversible byte transform stands in for Electron without using the login Keychain.
    encryptString: (value) => Buffer.from(value).reverse(),
    decryptString(data) {
      if (decryptFailure) throw new Error('test Keychain denied access');
      if (decryptWrongKey) return otherKey;
      return Buffer.from(data).reverse().toString('utf8');
    },
  };
  const startupEvents = [];
  const electron = {
    app: {
      whenReady: () => Promise.resolve(),
      getPath: () => dir,
      getLocale: () => 'en',
      quit: () => startupEvents.push('quit'),
    },
    dialog: { showErrorBox: (title, message) => startupEvents.push({ title, message }) },
    safeStorage,
  };
  const originalLoad = Module._load;
  t.mock.method(Module, '_load', function (request, ...args) {
    if (request === 'electron') return electron;
    return originalLoad.call(this, request, ...args);
  });
  function identityModule() {
    delete require.cache[require.resolve('../identity')];
    return require('../identity');
  }
  return {
    dir,
    otherKey,
    load() {
      return identityModule().load(store.loadSettings());
    },
    setEncryptionAvailable(value) { encryptionAvailable = value; },
    setDecryptFailure(value) { decryptFailure = value; },
    setDecryptWrongKey(value) { decryptWrongKey = value; },
    async startWithUnreadableIdentity(main) {
      const source = fs.readFileSync(path.join(__dirname, '..', main), 'utf8');
      const begin = source.indexOf('app.whenReady().then(() => {');
      const end = source.indexOf('  Object.assign(state, { macName: id.macName', begin);
      assert.ok(begin >= 0 && end > begin, `startup identity block missing from ${main}`);
      startupEvents.length = 0;
      // Run the real whenReady prefix through the identity gate, before any server or UI setup.
      const prefix = `'use strict';\nlet settings, modulesAtStart, i18n, id;\n${source.slice(begin, end)}`;
      const boot = vm.runInNewContext(`${prefix}\ncontinueStartup();\n});`, {
        ...electron, store, identity: identityModule(),
        Mods: { normalize: () => ({ off: [] }) },
        I18n: require('../../shared/i18n.js'),
        require: () => ({ normalize: () => ({ off: [] }), setLaneProtocol() {}, use() {} }),
        setTimeout() {},
        continueStartup() { assert.fail(`${main} continued startup without an identity`); },
      });
      await assert.doesNotReject(boot, `${main} rejected its startup promise`);
      assert.equal(startupEvents.length, 2);
      assert.match(startupEvents[0].title, /identity/i);
      assert.match(startupEvents[0].message, /Keychain/i);
      assert.equal(startupEvents[1], 'quit');
    },
    generateLegacy({ fresh = false } = {}) {
      fs.mkdirSync(store.filePath('identity'));
      const key = store.filePath('identity/key.pem');
      const cert = store.filePath('identity/cert.pem');
      if (!fresh && legacyPair) {
        fs.writeFileSync(key, legacyPair.keyPem, { mode: 0o600 });
        fs.writeFileSync(cert, legacyPair.certPem);
      } else {
        execFileSync('/usr/bin/openssl', [
          'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
          '-keyout', key, '-out', cert, '-days', '3650', '-subj', '/CN=MacShare',
        ], { stdio: 'ignore' });
      }
      const pair = { keyPem: fs.readFileSync(key, 'utf8'), certPem: fs.readFileSync(cert, 'utf8') };
      legacyPair ??= Object.freeze({ ...pair });
      return pair;
    },
  };
}

function assertNoPlaintextKey(dir) {
  for (const entry of fs.readdirSync(dir, { recursive: true })) {
    const file = path.join(dir, entry);
    if (!fs.statSync(file).isFile()) continue;
    assert.equal(fs.readFileSync(file).includes('PRIVATE KEY'), false, `plaintext key in ${entry}`);
  }
}

test('new and legacy Mac identities keep their fingerprint without a plaintext key file', async (t) => {
  for (const legacy of [false, true]) {
    await t.test(legacy ? 'legacy identity' : 'new identity', (t) => {
      const { dir, load, generateLegacy } = fixture(t);
      const previous = legacy ? generateLegacy() : null;
      const first = load();
      assert.equal(fs.existsSync(store.filePath('identity/key.pem')), false, 'plaintext key remains');
      assertNoPlaintextKey(dir);
      if (previous) {
        assert.equal(first.keyPem === previous.keyPem, true, 'legacy key changed');
        assert.equal(first.certPem, previous.certPem);
      }
      const cert = new X509Certificate(first.certPem);
      assert.equal(cert.checkPrivateKey(createPrivateKey(first.keyPem)), true);
      assert.equal(first.fp, P.normFingerprint(cert.fingerprint256));
      const second = load();
      assert.equal(second.fp, first.fp);
      assert.equal(second.macId, first.macId);
      assert.equal(second.keyPem === first.keyPem, true, 'key changed on reload');
      assertNoPlaintextKey(dir);
    });
  }
});

test('an unavailable encryption provider stops identity loading before writing a new key', (t) => {
  const { dir, load } = fixture(t, false);
  assert.throws(load, /encryption.*unavailable/i);
  assert.equal(fs.existsSync(store.filePath('identity/key.pem')), false);
  assertNoPlaintextKey(dir);
});

test('a legacy identity can start with encryption unavailable and migrate later', (t) => {
  const { dir, load, generateLegacy, setEncryptionAvailable } = fixture(t, false);
  const legacy = generateLegacy();
  const fp = P.normFingerprint(new X509Certificate(legacy.certPem).fingerprint256);
  assert.equal(load().fp, fp);
  assert.equal(fs.readFileSync(store.filePath('identity/key.pem'), 'utf8') === legacy.keyPem, true);
  assert.equal(fs.existsSync(store.filePath('identity/tls.json')), false);

  setEncryptionAvailable(true);
  assert.equal(load().fp, fp);
  assert.equal(fs.existsSync(store.filePath('identity/key.pem')), false);
  assertNoPlaintextKey(dir);
});

test('a decrypt failure can use the legacy key or report a startup error while preserving the identity', async (t) => {
  const { dir, load, generateLegacy, setDecryptFailure, startWithUnreadableIdentity } = fixture(t);
  const legacy = generateLegacy();
  const original = load();
  const legacyKey = store.filePath('identity/key.pem');
  const encryptedFile = store.filePath('identity/tls.json');
  const encryptedIdentity = fs.readFileSync(encryptedFile);
  setDecryptFailure(true);

  await t.test('legacy key is available', () => {
    fs.writeFileSync(legacyKey, legacy.keyPem, { mode: 0o600 });
    try {
      assert.equal(load().fp, original.fp);
      assert.equal(fs.readFileSync(legacyKey, 'utf8') === legacy.keyPem, true);
      assert.deepEqual(fs.readFileSync(encryptedFile), encryptedIdentity);
    } finally {
      fs.unlinkSync(legacyKey);
    }
  });
  for (const main of ['main.js', 'mesh/main.js']) {
    await t.test(`${main} handles the failed startup`, async () => {
      await startWithUnreadableIdentity(main);
      assert.deepEqual(fs.readFileSync(encryptedFile), encryptedIdentity);
      assertNoPlaintextKey(dir);
    });
  }
  setDecryptFailure(false);
  assert.equal(load().fp, original.fp);
});

test('a decrypt that returns the wrong key can use the matching legacy key', async (t) => {
  const { dir, otherKey, load, generateLegacy, setDecryptWrongKey, startWithUnreadableIdentity } =
    fixture(t);
  const legacy = generateLegacy();
  const original = load();
  const legacyKey = store.filePath('identity/key.pem');
  const encryptedFile = store.filePath('identity/tls.json');
  const encryptedIdentity = fs.readFileSync(encryptedFile);
  setDecryptWrongKey(true);

  await t.test('legacy key matches the saved certificate', () => {
    fs.writeFileSync(legacyKey, legacy.keyPem, { mode: 0o600 });
    try {
      const loaded = load();
      assert.equal(loaded.fp, original.fp);
      assert.equal(loaded.keyPem, legacy.keyPem);
      assert.equal(loaded.certPem, original.certPem);
      // The fallback keeps both the legacy file and the sealed identity in place.
      assert.equal(fs.readFileSync(legacyKey, 'utf8'), legacy.keyPem);
      assert.deepEqual(fs.readFileSync(encryptedFile), encryptedIdentity);
    } finally {
      fs.unlinkSync(legacyKey);
    }
  });
  for (const main of ['main.js', 'mesh/main.js']) {
    await t.test(`${main} reports the error when the legacy key is missing`, async () => {
      await startWithUnreadableIdentity(main);
      assert.deepEqual(fs.readFileSync(encryptedFile), encryptedIdentity);
      assertNoPlaintextKey(dir);
    });
  }
  await t.test('a legacy key that does not match the saved certificate reports the error', () => {
    fs.writeFileSync(legacyKey, otherKey, { mode: 0o600 });
    try {
      assert.throws(load, /certificate does not match its private key/i);
      assert.deepEqual(fs.readFileSync(encryptedFile), encryptedIdentity);
    } finally {
      fs.unlinkSync(legacyKey);
    }
  });
  setDecryptWrongKey(false);
  assert.equal(load().fp, original.fp);
});

test('migration rejects a legacy key that does not match its certificate', (t) => {
  const { load, generateLegacy } = fixture(t);
  const identityDir = store.filePath('identity');
  const legacy = generateLegacy();
  fs.renameSync(identityDir, store.filePath('original'));
  generateLegacy({ fresh: true });
  fs.writeFileSync(store.filePath('identity/cert.pem'), legacy.certPem);
  assert.throws(load, /certificate does not match its private key/i);
  assert.equal(fs.existsSync(store.filePath('identity/key.pem')), true);
  assert.equal(fs.existsSync(store.filePath('identity/tls.json')), false);
});

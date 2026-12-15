// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with node --test mac/test/identity-storage.test.js.
'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createPrivateKey, X509Certificate } = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const P = require('../../shared/protocol.js');
const store = require('../store');

function fixture(t, encryptionAvailable = true, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-identity-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  store.init(dir);
  let decryptFailure = false;
  let decrypts = 0;
  let encrypts = 0;
  const safeStorage = {
    isEncryptionAvailable: () => encryptionAvailable,
    // Reversible byte transform stands in for Electron without using the login Keychain.
    encryptString: (value) => {
      encrypts += 1;
      return Buffer.from(value).reverse();
    },
    decryptString(data) {
      decrypts += 1;
      if (decryptFailure) throw new Error('test Keychain denied access');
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
    // keychain: a stand-in for ../keychain.js, to control the vault the migration sees.
    if (options.keychain && request === './keychain.js') return options.keychain;
    return originalLoad.call(this, request, ...args);
  });
  function identityModule() {
    delete require.cache[require.resolve('../identity')];
    return require('../identity');
  }
  return {
    dir,
    safeStorage,
    startupEvents,
    decrypts: () => decrypts,
    encrypts: () => encrypts,
    load() {
      return identityModule().load(store.loadSettings());
    },
    loadForStartup() {
      return identityModule().loadForStartup(store.loadSettings());
    },
    setEncryptionAvailable(value) { encryptionAvailable = value; },
    setDecryptFailure(value) { decryptFailure = value; },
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
    generateLegacy() {
      fs.mkdirSync(store.filePath('identity'));
      execFileSync('/usr/bin/openssl', [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
        '-keyout', store.filePath('identity/key.pem'), '-out', store.filePath('identity/cert.pem'),
        '-days', '3650', '-subj', '/CN=MacShare',
      ], { stdio: 'ignore' });
      return {
        keyPem: fs.readFileSync(store.filePath('identity/key.pem'), 'utf8'),
        certPem: fs.readFileSync(store.filePath('identity/cert.pem'), 'utf8'),
      };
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

test('migration rejects a legacy key that does not match its certificate', (t) => {
  const { load, generateLegacy } = fixture(t);
  const identityDir = store.filePath('identity');
  const legacy = generateLegacy();
  fs.renameSync(identityDir, store.filePath('original'));
  generateLegacy();
  fs.writeFileSync(store.filePath('identity/cert.pem'), legacy.certPem);
  assert.throws(load, /certificate does not match its private key/i);
  assert.equal(fs.existsSync(store.filePath('identity/key.pem')), true);
  assert.equal(fs.existsSync(store.filePath('identity/tls.json')), false);
});

test('a failed one-time re-seal keeps the loaded identity, the saved file and no marker', (t) => {
  const options = { keychain: null };
  const { load, generateLegacy } = fixture(t, true, options);
  const legacy = generateLegacy();
  const first = load(); // migrates key.pem into tls.json through the login keychain
  const identityFile = store.filePath('identity/tls.json');
  const marker = store.filePath('identity/keychain-v2');
  const saved = fs.readFileSync(identityFile);
  assert.equal(fs.existsSync(marker), false, 'no marker yet');

  // The saved legacy value still opens, but the one-time re-seal under the data protection
  // item throws. The migration is an upgrade: it must not turn into a startup failure.
  options.keychain = {
    PREFIX: 'tdk2:',
    createStore: () => ({
      available: () => true,
      unseal: () => legacy.keyPem,
      reseal: () => { throw new Error('the vault failed mid-migration'); },
      seal: () => { throw new Error('the vault failed mid-migration'); },
    }),
  };
  const second = load();
  assert.equal(second.fp, first.fp);
  assert.equal(second.keyPem, first.keyPem);
  assert.deepEqual(fs.readFileSync(identityFile), saved, 'the file was rewritten');
  assert.equal(fs.existsSync(marker), false, 'a marker was written without a read-back');
});

test('a read-back failure after the write loses no identity, and the next healthy launch writes no marker', (t) => {
  const options = { keychain: null };
  const { load, generateLegacy } = fixture(t, true, options);
  const legacy = generateLegacy();
  const first = load(); // migrates key.pem into tls.json through the login keychain
  const identityFile = store.filePath('identity/tls.json');
  const marker = store.filePath('identity/keychain-v2');
  assert.equal(fs.existsSync(marker), false, 'no marker yet');

  // The re-seal succeeds and the write lands, but reading the written value back fails: the
  // migrated value stays in the file and no marker is written. keychain.js declines to re-seal
  // an already-migrated value, so the next healthy launch writes no marker either.
  let resealed = false;
  options.keychain = {
    PREFIX: 'tdk2:',
    createStore: () => ({
      available: () => true,
      unseal: (value) => {
        if (value.startsWith('tdk2:')) throw new Error('the read-back failed');
        return legacy.keyPem;
      },
      reseal: (value) => {
        if (value.startsWith('tdk2:')) return null;
        resealed = true;
        return 'tdk2:migrated';
      },
      seal: () => 'tdk2:migrated',
    }),
  };
  const second = load();
  assert.equal(second.fp, first.fp);
  assert.equal(second.keyPem, first.keyPem);
  assert.equal(resealed, true, 'the re-seal ran');
  assert.match(fs.readFileSync(identityFile, 'utf8'), /"key":\s*"tdk2:migrated"/, 'the migrated value was written');
  assert.equal(fs.existsSync(marker), false, 'a marker was written without a read-back');

  // A healthy data protection item on the next launch: the migrated value opens, and the marker
  // is still not written because there is nothing left to migrate.
  options.keychain = {
    PREFIX: 'tdk2:',
    createStore: () => ({
      available: () => true,
      unseal: (value) => legacy.keyPem,
      reseal: () => null,
      seal: () => 'tdk2:migrated',
    }),
  };
  const third = load();
  assert.equal(third.fp, first.fp);
  assert.equal(third.keyPem, first.keyPem);
  assert.equal(fs.existsSync(marker), false, 'the already-migrated value was re-sealed into a marker');
});

// A readable legacy value must still boot when the data protection helper cannot be used: the
// login keychain opens it, the identity loads, startup is not stopped, the file keeps its
// encryptedKey, and no keychain-v2 marker claims a migration that did not happen.
function legacyBootFixture(t, keychain) {
  const options = { keychain: null };
  const fixtureParts = fixture(t, true, options);
  fixtureParts.generateLegacy();
  const first = fixtureParts.load(); // migrates key.pem into tls.json through the login keychain
  const identityFile = store.filePath('identity/tls.json');
  const { encryptedKey } = JSON.parse(fs.readFileSync(identityFile, 'utf8'));
  assert.ok(encryptedKey, 'the legacy shape was written');
  options.keychain = keychain(fixtureParts.safeStorage);
  const before = fixtureParts.decrypts();
  const second = fixtureParts.loadForStartup();
  assert.equal(second.fp, first.fp);
  assert.equal(fixtureParts.decrypts() - before, 1, 'the legacy value was decrypted once');
  assert.equal(JSON.parse(fs.readFileSync(identityFile, 'utf8')).encryptedKey, encryptedKey,
    'the legacy value was dropped');
  assert.equal(fs.existsSync(store.filePath('identity/keychain-v2')), false, 'a marker was written');
  assert.deepEqual(fixtureParts.startupEvents, [], 'startup was stopped or reported an error');
}

test('a readable legacy identity starts when the helper is missing', (t) => {
  legacyBootFixture(t, (safeStorage) => {
    const real = require('../keychain.js');
    return { PREFIX: real.PREFIX, createStore: () => real.createStore({ safeStorage }) };
  });
});

test('a readable legacy identity starts when the helper is unsigned', (t) => {
  legacyBootFixture(t, (safeStorage) => ({
    PREFIX: 'tdk2:',
    createStore: () => ({
      available: () => true,
      unseal(value) {
        if (value.startsWith('tdk2:')) throw new Error('the helper refused the item');
        return safeStorage.decryptString(Buffer.from(value.slice(4), 'base64'));
      },
      reseal() { throw new Error('the helper is unsigned'); },
      seal() { throw new Error('the helper is unsigned'); },
    }),
  }));
});

// A profiled helper can seal with the data protection item. A regular build's helper cannot
// open that item. The in-memory item stands in for both; nothing touches the login keychain.
function profiledDp() {
  const items = new Map();
  return {
    enabled: true,
    get(name) {
      if (!this.enabled) throw new Error('errSecMissingEntitlement');
      return items.has(name) ? Buffer.from(items.get(name)) : null;
    },
    set(name, data) {
      if (!this.enabled) throw new Error('errSecMissingEntitlement');
      items.set(name, Buffer.from(data));
    },
    remove(name) { items.delete(name); },
  };
}

function profiledKeychain(dp) {
  const real = require('../keychain.js');
  return {
    PREFIX: real.PREFIX,
    createStore: ({ safeStorage }) => real.createStore({ dp, safeStorage }),
  };
}

function assertExactIdentity(actual, expected) {
  assert.equal(actual.keyPem, expected.keyPem);
  assert.equal(actual.certPem, expected.certPem);
  assert.equal(actual.fp, expected.fp);
}

test('a profiled data protection seal keeps a login fallback a regular build can read', async (t) => {
  async function sealedThenRestarted(imported) {
    const dp = profiledDp();
    const fx = fixture(t, true, { keychain: profiledKeychain(dp) });
    const previous = imported ? fx.generateLegacy() : null;
    const first = fx.load();
    if (previous) {
      assert.equal(first.keyPem, previous.keyPem);
      assert.equal(first.certPem, previous.certPem);
    }
    const identityFile = store.filePath('identity/tls.json');
    const saved = JSON.parse(fs.readFileSync(identityFile, 'utf8'));
    assert.ok(saved.key.startsWith('tdk2:'), 'the profiled helper sealed the data protection item');
    assert.equal(typeof saved.encryptedKey, 'string');
    assert.ok(saved.encryptedKey, 'the login fallback was stored');
    assert.equal(fx.safeStorage.decryptString(Buffer.from(saved.encryptedKey, 'base64')), first.keyPem);
    assert.equal(fs.existsSync(store.filePath('identity/key.pem')), false, 'plaintext key remains beside a verified fallback');
    assertNoPlaintextKey(fx.dir);
    const encrypts = fx.encrypts();
    const again = fx.load();
    assertExactIdentity(again, first);
    assert.equal(fx.encrypts(), encrypts, 'a profiled reload sealed the login item again');
    assert.equal(JSON.parse(fs.readFileSync(identityFile, 'utf8')).encryptedKey, saved.encryptedKey);

    dp.enabled = false;
    const decrypts = fx.decrypts();
    const restarted = fx.load();
    assertExactIdentity(restarted, first);
    assert.equal(fx.decrypts() - decrypts, 1, 'the regular build decrypted the login fallback once');
    assert.equal(fx.encrypts(), encrypts, 'the regular build sealed the login item again');
    assert.equal(JSON.parse(fs.readFileSync(identityFile, 'utf8')).encryptedKey, saved.encryptedKey);
  }

  await t.test('fresh identity', () => sealedThenRestarted(false));
  await t.test('imported PEM', () => sealedThenRestarted(true));
});

test('a profiled seal with no login fallback keeps the legacy key for a regular build', async (t) => {
  async function keepsLegacy(imported) {
    const dp = profiledDp();
    const fx = fixture(t, false, { keychain: profiledKeychain(dp) });
    const previous = imported ? fx.generateLegacy() : null;
    if (!imported) {
      assert.throws(() => fx.load(), /Mac identity encryption is unavailable/);
      assert.equal(fs.existsSync(store.filePath('identity/key.pem')), false);
      assert.equal(fs.existsSync(store.filePath('identity/tls.json')), false);
      return;
    }
    const first = fx.load();
    const legacyKey = store.filePath('identity/key.pem');
    const saved = JSON.parse(fs.readFileSync(store.filePath('identity/tls.json'), 'utf8'));
    assert.ok(saved.key.startsWith('tdk2:'));
    assert.equal(saved.encryptedKey, undefined, 'a login fallback was stored without the login keychain');
    assert.equal(fs.readFileSync(legacyKey, 'utf8'), first.keyPem);
    if (previous) assert.equal(fs.readFileSync(legacyKey, 'utf8'), previous.keyPem);
    dp.enabled = false;
    const restarted = fx.load();
    assertExactIdentity(restarted, first);
    assert.equal(fs.readFileSync(legacyKey, 'utf8'), first.keyPem);
    assert.equal(JSON.parse(fs.readFileSync(store.filePath('identity/tls.json'), 'utf8')).key, saved.key);
  }

  await t.test('fresh identity', () => keepsLegacy(false));
  await t.test('imported PEM', () => keepsLegacy(true));
});

test('re-seal keeps an existing login fallback', (t) => {
  const options = { keychain: null };
  const fx = fixture(t, true, options);
  const real = require('../keychain.js');
  fx.generateLegacy();
  const first = fx.load();
  const identityFile = store.filePath('identity/tls.json');
  const saved = JSON.parse(fs.readFileSync(identityFile, 'utf8'));
  assert.ok(saved.encryptedKey);
  saved.key = 'not-yet-dp';
  fs.writeFileSync(identityFile, JSON.stringify(saved, null, 2));
  options.keychain = {
    PREFIX: real.PREFIX,
    createStore: () => ({
      available: () => true,
      unseal: (value) => {
        if (value === 'not-yet-dp' || value.startsWith('tdk2:')) return first.keyPem;
        return fx.safeStorage.decryptString(Buffer.from(value.slice(4), 'base64'));
      },
      reseal: (value) => (value.startsWith('tdk2:') ? null : 'tdk2:resealed'),
      seal: () => 'tdk2:resealed',
    }),
  };
  const second = fx.load();
  assertExactIdentity(second, first);
  const rewritten = JSON.parse(fs.readFileSync(identityFile, 'utf8'));
  assert.equal(rewritten.key, 'tdk2:resealed');
  assert.equal(rewritten.encryptedKey, saved.encryptedKey, 're-seal dropped the login fallback');
});

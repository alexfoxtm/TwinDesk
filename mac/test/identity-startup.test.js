// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The entitlement-free Mac identity startup design (docs/mac-identity-startup.md).
// Run with node --test mac/test/identity-startup.test.js.
//
// Synthetic only: the electron module is stubbed and safeStorage is a reversible byte
// transform. This never reads the real Keychain, the app's data or a real key. The
// "design:" tests at the end are the doc's algorithms in miniature because the runtime
// does not have them yet; everything before them runs the real mac/identity.js.
'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { generateKeyPairSync, X509Certificate } = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const P = require('../../shared/protocol.js');
const store = require('../store');

function fixture(t, { encryptionAvailable = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-identity-startup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  store.init(dir);
  const calls = { available: 0, encrypt: 0, decrypt: 0, quit: 0, dialog: 0 };
  // failNextDecrypt: a Keychain that sealed the key but will not open it once.
  const state = { encryptionAvailable, decryptDenied: false, failNextDecrypt: null };
  const safeStorage = {
    isEncryptionAvailable() { calls.available++; return state.encryptionAvailable; },
    // A reversible byte transform stands in for Electron's safeStorage wrap: same shape,
    // no login Keychain.
    encryptString(value) { calls.encrypt++; return Buffer.from(value).reverse(); },
    decryptString(data) {
      calls.decrypt++;
      if (state.decryptDenied) throw new Error('Keychain denied access');
      if (state.failNextDecrypt) {
        const err = state.failNextDecrypt;
        state.failNextDecrypt = null;
        throw err;
      }
      return Buffer.from(data).reverse().toString('utf8');
    },
  };
  const electron = {
    app: { getPath: () => dir, quit() { calls.quit++; } },
    dialog: { showErrorBox() { calls.dialog++; } },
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
    dir, calls, state,
    load() { return identityModule().load(store.loadSettings()); },
    loadForStartup() { return identityModule().loadForStartup(store.loadSettings()); },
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

function fingerprint(certPem) {
  return P.normFingerprint(new X509Certificate(certPem).fingerprint256);
}

function assertNoPlaintextKey(dir) {
  for (const entry of fs.readdirSync(dir, { recursive: true })) {
    const file = path.join(dir, entry);
    if (!fs.statSync(file).isFile()) continue;
    assert.equal(fs.readFileSync(file).includes('PRIVATE KEY'), false, `plaintext key in ${entry}`);
  }
}

// Damage the sealed file on disk right after it is written, whatever name it has at that
// point, and leave it damaged: a restart reads the same bytes. rmFails: the cleanup of that
// file fails too. stop: the app dies right after the write.
function damageWrites(t, change, { rmFails = false, stop = false } = {}) {
  const isSealed = (file) => /^tls\b.*\.json$/.test(path.basename(String(file)));
  const write = store.write;
  const rm = fs.rmSync;
  const mocks = [t.mock.method(store, 'write', (name, data) => {
    write(name, data);
    if (!isSealed(name)) return;
    const file = store.filePath(name);
    fs.writeFileSync(file, JSON.stringify(change(JSON.parse(fs.readFileSync(file, 'utf8')))));
    if (stop) throw new Error('stopped after the write');
  })];
  if (rmFails) {
    mocks.push(t.mock.method(fs, 'rmSync', (file, ...rest) => {
      if (isSealed(file)) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
      return rm(file, ...rest);
    }));
  }
  return () => mocks.forEach((m) => m.mock.restore());
}

// The certificate still parses and still holds the same public key (checkPrivateKey passes);
// only its signature bytes change, so only its fingerprint shows the damage.
function flipCertSignature(certPem) {
  const der = Buffer.from(certPem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64');
  der[der.length - 1] ^= 1; // the last DER bytes are the signature value
  const lines = der.toString('base64').match(/.{1,64}/g);
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}

// A different key with its own matching certificate: it would pass a key-matches-cert check.
function otherPair() {
  const keyPem = generateKeyPairSync('rsa', {
    modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  }).privateKey;
  const certPem = execFileSync('/usr/bin/openssl', [
    'req', '-x509', '-new', '-key', '/dev/stdin', '-days', '3650', '-subj', '/CN=Other',
  ], { input: keyPem, encoding: 'utf8' });
  return { keyPem, certPem };
}

// ---------------------------------------------------------------------------
// The real mac/identity.js, with the synthetic safeStorage above.

test('a denied decrypt is one attempt, and the sealed identity is left byte for byte', (t) => {
  const { dir, calls, state, load } = fixture(t);
  const first = load();
  const sealed = store.filePath('identity/tls.json');
  const before = fs.readFileSync(sealed);
  assertNoPlaintextKey(dir);

  state.decryptDenied = true;
  const at = { ...calls };
  assert.throws(load, /Keychain denied access/);
  assert.equal(calls.decrypt - at.decrypt, 1, 'one decrypt attempt, no internal retry');
  assert.equal(calls.encrypt - at.encrypt, 0, 'a denial writes nothing');
  assert.deepEqual(fs.readFileSync(sealed), before, 'tls.json is unchanged');
  assert.equal(fs.existsSync(store.filePath('identity/key.pem')), false, 'no plaintext key');

  state.decryptDenied = false;
  assert.equal(load().fp, first.fp, 'the identity is intact after the denial');
});

test('a denied decrypt is a recoverable fallback with a legacy key, and fatal without one', (t) => {
  const { calls, state, load, loadForStartup } = fixture(t);
  const first = load();
  const sealed = store.filePath('identity/tls.json');
  const before = fs.readFileSync(sealed);

  // Recoverable: the legacy key still on disk starts with the saved certificate.
  fs.writeFileSync(store.filePath('identity/key.pem'), first.keyPem);
  state.decryptDenied = true;
  const recovered = load();
  assert.equal(recovered.fp, first.fp, 'the fallback keeps the paired fingerprint');
  assert.equal(recovered.certPem, first.certPem, 'the saved certificate is used');
  assert.deepEqual(fs.readFileSync(sealed), before, 'tls.json is unchanged');
  assert.equal(fs.existsSync(store.filePath('identity/key.pem')), true, 'the legacy key is kept');

  // Fatal: no legacy key, so startup shows one dialog and quits once.
  fs.rmSync(store.filePath('identity/key.pem'));
  assert.equal(loadForStartup(), null);
  assert.equal(calls.dialog, 1, 'one dialog');
  assert.equal(calls.quit, 1, 'one quit');
});

test('a denial falls back only to a legacy key that matches the saved certificate', (t) => {
  const { calls, state, load, loadForStartup } = fixture(t);
  const first = load();
  const sealed = store.filePath('identity/tls.json');
  const before = fs.readFileSync(sealed);
  // A stale key of the same shape on disk: it would pair with the saved certificate only by
  // force, advertising a fingerprint it does not back.
  const other = generateKeyPairSync('rsa', {
    modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  }).privateKey;
  fs.writeFileSync(store.filePath('identity/key.pem'), other);

  state.decryptDenied = true;
  assert.throws(load, /does not match/);
  assert.equal(loadForStartup(), null);
  assert.equal(calls.dialog, 1, 'one dialog');
  assert.equal(calls.quit, 1, 'one quit');
  assert.deepEqual(fs.readFileSync(sealed), before, 'tls.json is unchanged');
  assert.equal(fs.readFileSync(store.filePath('identity/key.pem'), 'utf8'), other,
    'the mismatched legacy key is kept, not deleted');

  state.decryptDenied = false;
  assert.equal(load().fp, first.fp, 'the saved identity still opens once access returns');
});

test('an unavailable provider asks for no decrypt and writes no key', (t) => {
  const { dir, calls, load } = fixture(t, { encryptionAvailable: false });
  assert.throws(load, /encryption.*unavailable/i);
  assert.equal(calls.decrypt, 0);
  assert.equal(calls.encrypt, 0);
  assert.deepEqual(fs.readdirSync(dir), [], 'nothing is written');
});

test('a legacy identity starts with the provider unavailable and stays plaintext until it can migrate', (t) => {
  const { calls, state, load, generateLegacy } = fixture(t, { encryptionAvailable: false });
  const legacy = generateLegacy();
  const fp = fingerprint(legacy.certPem);
  assert.equal(load().fp, fp);
  assert.equal(calls.encrypt, 0, 'no seal while unavailable');
  assert.equal(fs.readFileSync(store.filePath('identity/key.pem'), 'utf8'), legacy.keyPem);
  assert.equal(fs.existsSync(store.filePath('identity/tls.json')), false);

  state.encryptionAvailable = true;
  assert.equal(load().fp, fp);
  assert.equal(fs.existsSync(store.filePath('identity/key.pem')), false, 'migrated after');
});

test('one load resolves the full identity: macId, macName and the TLS material', (t) => {
  const { load } = fixture(t);
  const first = load();
  assert.match(first.macId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'a UUID macId');
  assert.equal(typeof first.macName, 'string');
  assert.ok(first.macName.length > 0, 'a non-empty macName');
  assert.match(first.fp, /^[0-9a-f]{64}$/, 'the normalized fingerprint');
  assert.match(first.keyPem, /PRIVATE KEY/);
  assert.match(first.certPem, /BEGIN CERTIFICATE/);
  assert.equal(store.loadSettings().macId, first.macId, 'the macId is saved');
  assert.equal(load().macId, first.macId, 'and the next load keeps it');
});

test('a second load reuses the sealed key and certificate without sealing again', (t) => {
  const { calls, load } = fixture(t);
  const first = load();
  const sealedPath = store.filePath('identity/tls.json');
  const sealed = fs.readFileSync(sealedPath);
  const at = { ...calls };
  const second = load();
  assert.equal(second.fp, first.fp);
  assert.equal(second.keyPem, first.keyPem);
  assert.equal(second.certPem, first.certPem);
  assert.equal(calls.encrypt - at.encrypt, 0, 'an existing encryptedKey is never re-sealed');
  assert.deepEqual(fs.readFileSync(sealedPath), sealed, 'tls.json is unchanged');
});

test('a failed publish keeps the legacy key and leaves no sealed identity', (t) => {
  const { load, generateLegacy } = fixture(t);
  const legacy = generateLegacy();
  const original = store.write;
  let fail = true;
  t.mock.method(store, 'write', (name, data) => {
    if (fail) throw new Error('disk full');
    return original(name, data);
  });
  assert.throws(load, /disk full/);
  assert.equal(fs.readFileSync(store.filePath('identity/key.pem'), 'utf8'), legacy.keyPem, 'legacy key kept');
  assert.equal(fs.existsSync(store.filePath('identity/tls.json')), false, 'nothing published');

  fail = false;
  assert.equal(load().fp, fingerprint(legacy.certPem));
  assert.equal(fs.existsSync(store.filePath('identity/key.pem')), false);
});

test('a sealed copy that cannot be read back is never trusted, and the legacy key is kept', (t) => {
  const { load, generateLegacy, state } = fixture(t);
  const legacy = generateLegacy();
  const sealed = store.filePath('identity/tls.json');
  const legacyKey = store.filePath('identity/key.pem');
  // The Keychain seals the key, then refuses to open it (or opens it to something else).
  state.failNextDecrypt = new Error('sealed copy denied');

  const first = load();
  assert.equal(first.fp, fingerprint(legacy.certPem), 'the legacy identity is still what starts');
  assert.equal(fs.readFileSync(legacyKey, 'utf8'), legacy.keyPem, 'the legacy key is kept');
  assert.equal(fs.existsSync(sealed), false, 'the copy that did not verify is not left behind');

  assert.equal(load().fp, first.fp, 'with access back, the next load migrates for good');
  assert.equal(fs.existsSync(legacyKey), false);
});

// Both damages pass a check that only asks whether the key and the certificate agree.
const damages = {
  'a certificate with one changed signature byte': () => (saved) => ({ ...saved, certPem: flipCertSignature(saved.certPem) }),
  'another key with its own matching certificate': () => {
    const other = otherPair();
    return () => ({ encryptedKey: Buffer.from(other.keyPem).reverse().toString('base64'), certPem: other.certPem });
  },
};
const failures = {
  'is refused': {},
  'is refused, and so it is after a restart when its removal failed': { rmFails: true },
  'is never loaded after a stop right after the write': { stop: true },
};
for (const [damage, make] of Object.entries(damages)) {
  for (const [outcome, options] of Object.entries(failures)) {
    test(`${damage} ${outcome}`, (t) => {
      const { load, generateLegacy } = fixture(t);
      const legacy = generateLegacy();
      const fp = fingerprint(legacy.certPem);
      const legacyKey = store.filePath('identity/key.pem');
      const restore = damageWrites(t, make(), options);
      try {
        if (options.stop) assert.throws(load, /stopped after the write/);
        else assert.equal(load().fp, fp, 'the legacy identity is still what starts');
        assert.equal(fs.readFileSync(legacyKey, 'utf8'), legacy.keyPem, 'the legacy key is kept');
        assert.equal(fs.existsSync(store.filePath('identity/tls.json')), false, 'the damaged copy never gets the real name');
        if (!options.stop && !options.rmFails) {
          assert.deepEqual(fs.readdirSync(store.filePath('identity')).sort(), ['cert.pem', 'key.pem'], 'it is removed');
        }
      } finally {
        restore();
      }
      // The same folder, with the damaged bytes still there if nothing removed them.
      const next = load();
      assert.equal(next.fp, fp, 'the next start has the same fingerprint');
      assert.equal(next.keyPem, legacy.keyPem);
      assert.deepEqual(fs.readdirSync(store.filePath('identity')).sort(), ['cert.pem', 'tls.json'], 'and finishes the move');
      assert.equal(load().fp, fp);
    });
  }
}

test('a fresh identity whose seal cannot be opened is fatal, never started', (t) => {
  const { calls, dir, loadForStartup, state } = fixture(t);
  state.failNextDecrypt = new Error('sealed copy denied');
  assert.equal(loadForStartup(), null);
  assert.equal(calls.dialog, 1, 'one dialog');
  assert.equal(calls.quit, 1, 'one quit');
  assert.equal(fs.existsSync(store.filePath('identity/tls.json')), false, 'no dead seal is left');
  assertNoPlaintextKey(dir);
});

test('a crash between the publish and the key removal finishes on the next load', (t) => {
  const { load, generateLegacy } = fixture(t);
  const legacy = generateLegacy();
  const fp = fingerprint(legacy.certPem);
  assert.equal(load().fp, fp);
  // Put the Mac back in the crash window: the sealed copy is on disk, the key is not gone yet.
  fs.writeFileSync(store.filePath('identity/key.pem'), legacy.keyPem);
  assert.equal(load().fp, fp, 'the sealed identity is the same one');
  assert.equal(fs.existsSync(store.filePath('identity/key.pem')), false, 'the key is retired then');
});

test('a failed final rename keeps the legacy key, and the next load finishes the move', (t) => {
  const { load, generateLegacy } = fixture(t);
  const legacy = generateLegacy();
  const fp = fingerprint(legacy.certPem);
  const sealed = store.filePath('identity/tls.json');
  const legacyKey = store.filePath('identity/key.pem');
  const rename = fs.renameSync;
  const mock = t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === sealed) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
    return rename(from, to);
  });
  try {
    assert.throws(load, /EIO/);
  } finally {
    mock.mock.restore();
  }
  assert.equal(fs.readFileSync(legacyKey, 'utf8'), legacy.keyPem, 'the key goes only after the rename');
  assert.equal(fs.existsSync(sealed), false);
  assert.equal(load().fp, fp, 'the fingerprint is the same');
  assert.deepEqual(fs.readdirSync(store.filePath('identity')).sort(), ['cert.pem', 'tls.json']);
});

test('a seal that cannot be opened leaves no pending copy behind', (t) => {
  for (const legacy of [true, false]) {
    const { load, generateLegacy, state } = fixture(t);
    if (legacy) generateLegacy();
    state.failNextDecrypt = new Error('sealed copy denied');
    if (legacy) load();
    else assert.throws(load, /sealed copy denied/);
    const left = fs.readdirSync(store.filePath('identity')).sort();
    assert.deepEqual(left, legacy ? ['cert.pem', 'key.pem'] : [], legacy ? 'legacy' : 'fresh');
  }
});

test('a partial temp write publishes nothing and keeps the legacy key', (t) => {
  const { load, generateLegacy } = fixture(t);
  const legacy = generateLegacy();
  const sealed = store.filePath('identity/tls.json');
  const legacyKey = store.filePath('identity/key.pem');
  const original = fs.writeFileSync;
  // The store writes its temp file through an open descriptor now (fsync before the rename), so
  // both a path ending in .tmp and a descriptor are the partial write.
  const mock = t.mock.method(fs, 'writeFileSync', (file, data, ...rest) => {
    if ((typeof file === 'string' && file.endsWith('.tmp')) || typeof file === 'number') {
      original(file, String(data).slice(0, 10)); // half the JSON, then the disk fills
      const err = new Error('ENOSPC: no space left on device');
      err.code = 'ENOSPC';
      throw err;
    }
    return original(file, data, ...rest);
  });
  try {
    assert.throws(load, /ENOSPC/);
  } finally {
    mock.mock.restore();
  }
  assert.equal(fs.readFileSync(legacyKey, 'utf8'), legacy.keyPem, 'the legacy key is kept');
  assert.equal(fs.existsSync(sealed), false, 'a half-written temp is never renamed into place');
  assert.equal(load().fp, fingerprint(legacy.certPem), 'a later clean load still migrates');
  assert.equal(fs.existsSync(legacyKey), false);
});

// ---------------------------------------------------------------------------
// The one identity load and the listener gate in both real mains.

function gateProblems(source, listeners, consumers = []) {
  const problems = [];
  const loads = source.split('identity.loadForStartup(settings)').length - 1;
  if (loads !== 1) problems.push(`identity.loadForStartup appears ${loads} times, not once`);
  const loadAt = source.indexOf('identity.loadForStartup(settings)');
  const gateAt = source.indexOf('if (!id) return;', loadAt);
  if (loadAt < 0 || gateAt < loadAt) problems.push('the identity gate does not follow the load');
  // The full identity, not just the TLS material: both mains read macId and macName from
  // the one load, and Mesh's selfId is that same macId (never settings or a second read).
  for (const consumer of consumers) {
    if (source.indexOf(consumer, gateAt) < 0) problems.push(`${consumer} is not read from the loaded identity after the gate`);
  }
  let previousAt = gateAt;
  let previousName = 'the identity gate';
  for (const listener of listeners) {
    const at = source.indexOf(listener);
    if (at < 0) { problems.push(`${listener} not found`); continue; }
    if (at < gateAt) problems.push(`${listener} can start before the identity gate`);
    else if (at < previousAt) problems.push(`${listener} starts before ${previousName}`);
    previousAt = at;
    previousName = listener;
  }
  return problems;
}

// Move one source line (the first containing needle) just before another (anchor).
function moveLineBefore(source, needle, anchor) {
  const lines = source.split('\n');
  const at = lines.findIndex((line) => line.includes(needle));
  assert.ok(at >= 0, `${needle} not found`);
  const [line] = lines.splice(at, 1);
  const to = lines.findIndex((l) => l.includes(anchor));
  assert.ok(to >= 0, `${anchor} not found`);
  lines.splice(to, 0, line);
  return lines.join('\n');
}

test('both mains start no listener before the one identity load succeeds, in order, and read the full identity from it', () => {
  const cases = [
    ['main.js', ['server = new Server(', 'discovery = new Discovery('],
      ['macName: id.macName', 'macId: id.macId']],
    [path.join('mesh', 'main.js'),
      ['server = new Server(', 'discovery = new Discovery(', 'mesh = new Mesh(', 'hub = new Hub('],
      ['macName: id.macName', 'macId: id.macId', 'new Mesh({ selfId: id.macId })']],
  ];
  for (const [main, listeners, consumers] of cases) {
    const source = fs.readFileSync(path.join(__dirname, '..', main), 'utf8');
    assert.deepEqual(gateProblems(source, listeners, consumers), [], main);
    // The check itself: without the gate it must go red.
    const mutant = source.replace('if (!id) return;', '');
    assert.notDeepEqual(gateProblems(mutant, listeners, consumers), [], `${main}: the check catches a missing gate`);
    // And a listener moved before the gate, Discovery first, must go red too.
    const reordered = moveLineBefore(source, 'discovery = new Discovery(', 'id = identity.loadForStartup(settings);');
    assert.notDeepEqual(gateProblems(reordered, listeners, consumers), [],
      `${main}: the check catches Discovery moved before the gate`);
    // A macId read from settings instead of the load leaves the identity's macId unused.
    const copied = source.replace('macId: id.macId', "macId: settings.macId || ''");
    assert.notDeepEqual(gateProblems(copied, listeners, consumers), [],
      `${main}: the check catches macId read from settings, not the load`);
    // Mesh must take selfId from the loaded identity: settings.macId is empty on a first run.
    if (consumers.includes('new Mesh({ selfId: id.macId })')) {
      const meshId = source.replace('new Mesh({ selfId: id.macId })', 'new Mesh({ selfId: settings.macId })');
      assert.notDeepEqual(gateProblems(meshId, listeners, consumers), [],
        `${main}: the check catches a Mesh selfId that is not the loaded macId`);
    }
  }
});

test('both mains take the single-instance lock before the identity load, and a refused lock quits', () => {
  for (const main of ['main.js', path.join('mesh', 'main.js')]) {
    const source = fs.readFileSync(path.join(__dirname, '..', main), 'utf8');
    const loadAt = source.indexOf('identity.loadForStartup(settings)');
    const at = source.indexOf('requestSingleInstanceLock');
    assert.ok(at >= 0 && loadAt >= 0, `${main}: lock or identity load missing`);
    // Take the guard as written and run it, so disabling the lock (false && ...) is caught.
    const guard = source.slice(source.lastIndexOf('if (', at)).match(/^if \(([^]*?)\) \{([^}]*)\}/);
    assert.ok(guard, `${main}: no single-instance guard`);
    assert.ok(source.lastIndexOf('if (', at) < loadAt, `${main}: the lock is taken before the load`);
    for (const [locked, expected] of [[false, ['quit', 'exit 0']], [true, []]]) {
      const events = [];
      const app = { requestSingleInstanceLock: () => locked, quit: () => events.push('quit') };
      const process = { exit: (code) => events.push(`exit ${code}`) };
      vm.runInNewContext(`if (${guard[1]}) { ${guard[2]} }`, { app, process });
      assert.deepEqual(events, expected, `${main}: a ${locked ? 'taken' : 'refused'} lock`);
    }
  }
});

// ---------------------------------------------------------------------------
// The design's algorithms (docs/mac-identity-startup.md). The runtime does not have
// these yet; they are the doc's rules in miniature so a later round can lift them into
// mac/identity.js and keep these checks as the contract.

// One in-flight readiness: the promise is published before the loader runs, so the
// first caller starts the load and every later caller, even one that reenters from
// inside the loader, gets that same promise. A rejection is kept too.
function readinessGate(load) {
  let flight = null;
  return () => {
    if (flight) return flight;
    let resolve, reject;
    flight = new Promise((res, rej) => { resolve = res; reject = rej; });
    try { resolve(load()); } catch (err) { reject(err); }
    return flight;
  };
}

test('design: the in-flight promise is published before the loader runs, so a synchronous reentry shares it', async () => {
  let loads = 0;
  let reentered = null;
  const gate = readinessGate(() => {
    loads++;
    reentered = gate(); // asks again from inside the loader, before it returns
    return 'identity';
  });
  const outer = gate();
  assert.equal(loads, 1, 'the reentry starts no second load');
  assert.equal(reentered, outer, 'the reentry gets the same in-flight promise');
  assert.equal(await outer, 'identity');
});

test('design: one in-flight identity load serves Direct and Mesh, and a denial is final', async () => {
  let loads = 0;
  let release;
  const gate = readinessGate(() => {
    loads++;
    return new Promise((resolve) => { release = resolve; });
  });
  const direct = gate();
  const mesh = gate();
  assert.equal(loads, 1, 'a second listener starts no second load');
  // The whole identity, as load(settings) returns it: both mains and Mesh share one object.
  const identity = {
    macId: '11111111-2222-4333-8444-555555555555', macName: 'Design Mac',
    keyPem: 'private key', certPem: 'certificate', fp: 'a'.repeat(64),
  };
  release(identity);
  assert.deepEqual(await direct, identity);
  assert.deepEqual(await mesh, identity);
  assert.deepEqual(await gate(), identity, 'a settled success is reused');
  assert.equal(loads, 1);

  const denial = new Error('Keychain denied access');
  let deniedLoads = 0;
  const denied = readinessGate(() => { deniedLoads++; throw denial; });
  const first = denied();
  const second = denied();
  assert.equal(deniedLoads, 1);
  await assert.rejects(first, (err) => err === denial);
  await assert.rejects(second, (err) => err === denial);
  await assert.rejects(denied(), (err) => err === denial, 'a late caller gets the same denial');
  assert.equal(deniedLoads, 1, 'a denial is never retried');
});

// Listeners gated until success: both mains await the one readiness, start nothing on
// a failure, and quit once.
async function startGated(ready, start) {
  const seen = { direct: null, mesh: null, quits: 0 };
  let id;
  try { id = await ready(); } catch { seen.quits++; return seen; }
  seen.direct = start.direct(id);
  seen.mesh = start.mesh(id);
  return seen;
}

test('design: neither listener starts when identity readiness fails, and there is one quit', async () => {
  const starts = [];
  const start = {
    direct: (id) => { starts.push('direct'); return id; },
    mesh: (id) => { starts.push('mesh'); return id; },
  };
  const identity = { fp: 'b'.repeat(64) };
  assert.deepEqual(await startGated(() => Promise.resolve(identity), start),
    { direct: identity, mesh: identity, quits: 0 });
  assert.deepEqual(starts, ['direct', 'mesh']);

  starts.length = 0;
  assert.deepEqual(await startGated(() => Promise.reject(new Error('Keychain denied access')), start),
    { direct: null, mesh: null, quits: 1 });
  assert.deepEqual(starts, [], 'no listener on a denial');
});

// Publish and rollback: write the sealed identity, read it back and verify it, and only
// then remove the legacy key. A failed check restores what was there and keeps the key.
function publishVerified(files, candidate, verify) {
  const had = files.has('identity/tls.json');
  const previous = had ? files.get('identity/tls.json') : null;
  files.set('identity/tls.json', candidate);
  let ok = false;
  try { ok = verify(files.get('identity/tls.json')); } catch { ok = false; }
  if (!ok) {
    if (had) files.set('identity/tls.json', previous);
    else files.delete('identity/tls.json');
    throw new Error('the published identity did not read back');
  }
  files.delete('identity/key.pem');
}

test('design: a verified publish removes the legacy key, a failed one restores and keeps it', () => {
  const legacy = 'legacy private key';
  const fresh = () => new Map([['identity/key.pem', legacy]]);
  const verify = (value) => value === 'sealed';

  let files = fresh();
  publishVerified(files, 'sealed', verify);
  assert.equal(files.get('identity/tls.json'), 'sealed');
  assert.equal(files.has('identity/key.pem'), false, 'the legacy key goes only after verification');

  files = fresh();
  assert.throws(() => publishVerified(files, 'corrupt', verify), /did not read back/);
  assert.equal(files.has('identity/tls.json'), false, 'an unverified first publish is removed');
  assert.equal(files.get('identity/key.pem'), legacy, 'the legacy key is kept');

  files = fresh();
  files.set('identity/tls.json', 'older sealed');
  assert.throws(() => publishVerified(files, 'corrupt', verify), /did not read back/);
  assert.equal(files.get('identity/tls.json'), 'older sealed', 'the previous copy is restored');
  assert.equal(files.get('identity/key.pem'), legacy);

  files = fresh();
  assert.throws(() => publishVerified(files, 'sealed', () => { throw new Error('decrypt failed'); }),
    /did not read back/);
  assert.equal(files.get('identity/key.pem'), legacy, 'a verification that throws still keeps it');
});

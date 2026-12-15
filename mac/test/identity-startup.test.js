// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The entitlement-free Mac identity startup design (docs/mac-identity-startup.md).
// Run with node --test mac/test/identity-startup.test.js.
//
// Synthetic only: the electron module is stubbed and safeStorage is a reversible byte
// transform. This never reads the real Keychain, the app's data or a real key. The
// "design:" test at the end is the readiness gate in miniature because the runtime does
// not have it yet; everything before it runs the real mac/identity.js.
'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { generateKeyPairSync, X509Certificate } = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const P = require('../../shared/protocol.js');
const store = require('../store');

function fixture(t, { encryptionAvailable = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-identity-startup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  store.init(dir);
  const calls = { available: 0, encrypt: 0, decrypt: 0, quit: 0, dialog: 0 };
  // decryptPlan lets one test make a later decrypt throw or return other plaintext, so a
  // migration's read-back can fail without touching the real identity code. onEncrypt runs
  // before a seal is written, standing in for a second process publishing at that moment.
  const state = { encryptionAvailable, decryptDenied: false, decryptPlan: [], onEncrypt: null };
  const safeStorage = {
    isEncryptionAvailable() { calls.available++; return state.encryptionAvailable; },
    // A reversible byte transform stands in for Electron's safeStorage wrap: same shape,
    // no login Keychain.
    encryptString(value) {
      calls.encrypt++;
      if (state.onEncrypt) state.onEncrypt();
      return Buffer.from(value).reverse();
    },
    decryptString(data) {
      calls.decrypt++;
      if (state.decryptDenied) throw new Error('Keychain denied access');
      const plain = Buffer.from(data).reverse().toString('utf8');
      if (state.decryptPlan.length === 0) return plain;
      const next = state.decryptPlan.shift();
      if (next instanceof Error) throw next;
      return next(plain);
    },
  };
  const electron = {
    app: { getPath: () => dir, quit() { calls.quit++; } },
    dialog: { showErrorBox(title, message) { calls.dialog++; calls.dialogText = { title, message }; } },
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

// The random exclusive temp is removed on every path; nothing may be left beside tls.json.
function publishTemps() {
  const dir = store.filePath('identity');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((name) => name.endsWith('.publish.tmp'));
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
  const mock = t.mock.method(fs, 'linkSync', () => {
    const err = new Error('disk full');
    err.code = 'ENOSPC';
    throw err;
  });
  try {
    assert.throws(load, (err) => err.kind === 'storage' && /disk full/.test(err.message));
  } finally {
    mock.mock.restore();
  }
  assert.equal(fs.readFileSync(store.filePath('identity/key.pem'), 'utf8'), legacy.keyPem, 'legacy key kept');
  assert.equal(fs.existsSync(store.filePath('identity/tls.json')), false, 'nothing published');
  assert.deepEqual(publishTemps(), [], 'the temp is removed');

  assert.equal(load().fp, fingerprint(legacy.certPem));
  assert.equal(fs.existsSync(store.filePath('identity/key.pem')), false);
});

test('a temp that does not verify is never published: the legacy key is kept', (t) => {
  const { load, generateLegacy, state } = fixture(t);
  const legacy = generateLegacy();
  const sealed = store.filePath('identity/tls.json');
  const legacyKey = store.filePath('identity/key.pem');

  // A decrypt failure while reading the temp back is tagged as the Keychain.
  state.decryptPlan = [new Error('read-back denied')];
  assert.throws(load, (err) => err.kind === 'keychain' && /read-back denied/.test(err.message));
  assert.equal(fs.readFileSync(legacyKey, 'utf8'), legacy.keyPem, 'the legacy key is kept');
  assert.equal(fs.existsSync(sealed), false, 'nothing is published');
  assert.deepEqual(publishTemps(), []);

  // A read-back that decrypts to something else is a generic refusal, not a reason to retire.
  state.decryptPlan = [() => 'not a private key'];
  assert.throws(load, (err) => err.kind === 'generic');
  assert.equal(fs.readFileSync(legacyKey, 'utf8'), legacy.keyPem);
  assert.equal(fs.existsSync(sealed), false);
  assert.deepEqual(publishTemps(), []);

  assert.equal(load().fp, fingerprint(legacy.certPem), 'a later clean publish still migrates');
  assert.equal(fs.existsSync(legacyKey), false);
});

test('a tls.json another writer published before the publish is never overwritten', (t) => {
  const { load, generateLegacy, state, calls } = fixture(t);
  const legacy = generateLegacy();
  const sealed = store.filePath('identity/tls.json');
  const legacyKey = store.filePath('identity/key.pem');
  const other = Buffer.from('{"encryptedKey":"other","certPem":"other"}');
  state.onEncrypt = () => fs.writeFileSync(sealed, other);

  assert.throws(load, (err) => err.code === 'IDENTITY_CHANGED');
  assert.equal(calls.decrypt, 0, 'the existing copy is refused before any read-back');
  assert.deepEqual(fs.readFileSync(sealed), other, "the other writer's copy is untouched");
  assert.equal(fs.readFileSync(legacyKey, 'utf8'), legacy.keyPem, 'the legacy key is kept');
});

test('a tls.json that appears during the read-back is preserved and publishes nothing', (t) => {
  const { load, generateLegacy, state } = fixture(t);
  const legacy = generateLegacy();
  const sealed = store.filePath('identity/tls.json');
  const legacyKey = store.filePath('identity/key.pem');
  const other = Buffer.from('{"encryptedKey":"other","certPem":"other"}');
  // The read-back is on our still-open temp; meanwhile another copy writes the real name and
  // our verification throws. Nothing may remove or restore over that copy.
  state.decryptPlan = [() => { fs.writeFileSync(sealed, other); throw new Error('read-back denied'); }];

  assert.throws(load, /read-back denied/);
  assert.deepEqual(fs.readFileSync(sealed), other, 'the other copy is left in place, never removed');
  assert.equal(fs.readFileSync(legacyKey, 'utf8'), legacy.keyPem, 'the legacy key is kept');
  assert.deepEqual(publishTemps(), []);
});

test('a verified publish does not retire the legacy key when tls.json was replaced meanwhile', (t) => {
  const { load, generateLegacy, state } = fixture(t);
  const legacy = generateLegacy();
  const sealed = store.filePath('identity/tls.json');
  const legacyKey = store.filePath('identity/key.pem');
  const other = Buffer.from('{"encryptedKey":"other","certPem":"other"}');
  // The decrypt succeeds on our ciphertext, but the disk now holds another copy.
  state.decryptPlan = [(plain) => { fs.writeFileSync(sealed, other); return plain; }];

  assert.throws(load, (err) => err.code === 'IDENTITY_CHANGED');
  assert.deepEqual(fs.readFileSync(sealed), other, 'the other copy stays');
  assert.equal(fs.readFileSync(legacyKey, 'utf8'), legacy.keyPem, 'the legacy key is not retired');
});

test('a filesystem error is a storage dialog, not the Keychain one', (t) => {
  const { calls, loadForStartup, generateLegacy } = fixture(t);
  generateLegacy();
  const mock = t.mock.method(fs, 'linkSync', () => {
    const err = new Error('EIO: i/o error');
    err.code = 'EIO';
    throw err;
  });
  try {
    assert.equal(loadForStartup(), null);
  } finally {
    mock.mock.restore();
  }
  assert.equal(calls.dialog, 1, 'one dialog');
  assert.equal(calls.quit, 1, 'one quit');
  const shown = `${calls.dialogText.title} ${calls.dialogText.message}`;
  assert.match(shown, /identity/i, 'it names the identity');
  assert.match(shown, /save|disk/i, 'it names the storage problem');
  assert.doesNotMatch(shown, /Keychain|tls\.json|EIO|\//i, 'no Keychain prompt, path or inner error');
  assert.equal(fs.existsSync(store.filePath('identity/tls.json')), false, 'nothing published');
  assert.equal(fs.existsSync(store.filePath('identity/key.pem')), true, 'the legacy key is kept');
});

test('a replacement after the link is caught by its inode: it stays and retires no legacy key', (t) => {
  const { load, generateLegacy } = fixture(t);
  const legacy = generateLegacy();
  const sealed = store.filePath('identity/tls.json');
  const legacyKey = store.filePath('identity/key.pem');
  const otherPath = store.filePath('identity/other.json');
  const other = Buffer.from('{"encryptedKey":"other","certPem":"other"}');
  fs.writeFileSync(otherPath, other);
  const originalLink = fs.linkSync;
  const mock = t.mock.method(fs, 'linkSync', (from, to) => {
    originalLink(from, to);
    // Another copy renames its file over the name we just linked.
    fs.renameSync(otherPath, to);
  });
  try {
    assert.throws(load, (err) => err.code === 'IDENTITY_CHANGED');
  } finally {
    mock.mock.restore();
  }
  assert.deepEqual(fs.readFileSync(sealed), other, 'the replacement stays, never removed or restored over');
  assert.equal(fs.readFileSync(legacyKey, 'utf8'), legacy.keyPem, 'the legacy key is not retired');
  assert.deepEqual(publishTemps(), []);
});

test('a filesystem without hard links keeps the matching legacy pair, and a fresh identity fails safely', (t) => {
  const { load, generateLegacy, dir } = fixture(t);
  const legacy = generateLegacy();
  const sealed = store.filePath('identity/tls.json');
  const legacyKey = store.filePath('identity/key.pem');
  const mock = t.mock.method(fs, 'linkSync', () => {
    const err = new Error('operation not supported');
    err.code = 'ENOTSUP';
    throw err;
  });
  try {
    const kept = load();
    assert.equal(kept.fp, fingerprint(legacy.certPem), 'the legacy fingerprint is kept');
    assert.equal(fs.readFileSync(legacyKey, 'utf8'), legacy.keyPem, 'the legacy key is kept');
    assert.equal(fs.existsSync(sealed), false, 'nothing is published');
    assert.deepEqual(publishTemps(), []);

    // A fresh identity has no legacy pair to keep: it fails instead of writing a plaintext key.
    fs.rmSync(store.filePath('identity'), { recursive: true, force: true });
    assert.throws(load, (err) => err.kind === 'storage');
    assert.equal(fs.existsSync(sealed), false);
    assertNoPlaintextKey(dir);
  } finally {
    mock.mock.restore();
  }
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

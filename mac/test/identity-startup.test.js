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
const { createPrivateKey, X509Certificate } = require('node:crypto');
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
  const state = { encryptionAvailable, decryptDenied: false };
  const safeStorage = {
    isEncryptionAvailable() { calls.available++; return state.encryptionAvailable; },
    // A reversible byte transform stands in for Electron's safeStorage wrap: same shape,
    // no login Keychain.
    encryptString(value) { calls.encrypt++; return Buffer.from(value).reverse(); },
    decryptString(data) {
      calls.decrypt++;
      if (state.decryptDenied) throw new Error('Keychain denied access');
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

// ---------------------------------------------------------------------------
// The one identity load and the listener gate in both real mains.

function gateProblems(source, listeners) {
  const problems = [];
  const loads = source.split('identity.loadForStartup(settings)').length - 1;
  if (loads !== 1) problems.push(`identity.loadForStartup appears ${loads} times, not once`);
  const loadAt = source.indexOf('identity.loadForStartup(settings)');
  const gateAt = source.indexOf('if (!id) return;', loadAt);
  if (loadAt < 0 || gateAt < loadAt) problems.push('the identity gate does not follow the load');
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

test('both mains start no listener before the one identity load succeeds, in order', () => {
  const cases = [
    ['main.js', ['server = new Server(', 'discovery = new Discovery(']],
    [path.join('mesh', 'main.js'),
      ['server = new Server(', 'discovery = new Discovery(', 'mesh = new Mesh(', 'hub = new Hub(']],
  ];
  for (const [main, listeners] of cases) {
    const source = fs.readFileSync(path.join(__dirname, '..', main), 'utf8');
    assert.deepEqual(gateProblems(source, listeners), [], main);
    // The check itself: without the gate it must go red.
    const mutant = source.replace('if (!id) return;', '');
    assert.notDeepEqual(gateProblems(mutant, listeners), [], `${main}: the check catches a missing gate`);
    // And a listener moved before the gate, Discovery first, must go red too.
    const reordered = moveLineBefore(source, 'discovery = new Discovery(', 'id = identity.loadForStartup(settings);');
    assert.notDeepEqual(gateProblems(reordered, listeners), [],
      `${main}: the check catches Discovery moved before the gate`);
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
  const identity = { fp: 'a'.repeat(64) };
  release(identity);
  assert.equal(await direct, identity);
  assert.equal(await mesh, identity);
  assert.equal(await gate(), identity, 'a settled success is reused');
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

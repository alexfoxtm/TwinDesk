// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/store.js: a missing file is a default; an unparseable or wrongly typed one is kept as .kept
// before anything replaces it; an unreadable one is never replaced blind; a save is whole. Real
// files and modes in a temporary folder, with a restart between the steps. Run: node mac/test/store-read.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-read-'));
const at = (name) => path.join(dir, name);
const raw = (name) => (fs.existsSync(at(name)) ? fs.readFileSync(at(name), 'utf8') : undefined);
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

// A restart: the modules' memory starts over, and the folder is read again.
function fresh() {
  for (const m of ['../store.js', '../../shared/safefile.js']) delete require.cache[require.resolve(m)];
  const store = require('../store.js');
  store.init(dir);
  return store;
}

let store = fresh();

// Missing: defaults, and nothing made.
assert.strictEqual(store.loadSettings().macId, null);
assert.deepStrictEqual(store.read('paired.json', []), []);
assert.ok(!fs.existsSync(at('paired.json')) && !fs.existsSync(at('paired.json.kept')));

// A short settings file: defaults, the bytes kept, and the next save does not replace them.
fs.writeFileSync(at('settings.json'), '{"kvm":{"speed":');
store = fresh();
assert.strictEqual(store.loadSettings().macId, null, 'starts on defaults');
assert.strictEqual(raw('settings.json.kept'), '{"kvm":{"speed":');
store.saveSettings({ ...store.loadSettings(), macName: 'Desk' });
assert.strictEqual(raw('settings.json.kept'), '{"kvm":{"speed":', 'the kept copy survives the save');
store = fresh();
assert.strictEqual(store.loadSettings().macName, 'Desk', 'the new setting is saved');

// An empty file (a power cut after the rename): the same.
fs.writeFileSync(at('multi.json'), '');
store = fresh();
assert.deepStrictEqual(store.read('multi.json', {}), {});
assert.strictEqual(raw('multi.json.kept'), '');

// Wrong type: {} where a list belongs is kept, not taken as an empty list.
fs.writeFileSync(at('paired.json'), '{"id":"not a list"}');
store = fresh();
assert.deepStrictEqual(store.read('paired.json', []), []);
assert.strictEqual(raw('paired.json.kept'), '{"id":"not a list"}');
store.write('paired.json', [{ id: 'A', tokenHash: 'ha' }]);
assert.deepStrictEqual(JSON.parse(raw('paired.json')).map((e) => e.id), ['A']);

// Two saves in a row.
store.write('paired.json', [{ id: 'A' }, { id: 'B' }]);
store.write('paired.json', [{ id: 'A' }, { id: 'B' }, { id: 'C' }]);
assert.deepStrictEqual(JSON.parse(raw('paired.json')).map((e) => e.id), ['A', 'B', 'C']);

// A half-written file: defaults now, the bytes kept, and the save after it does not replace them.
fs.writeFileSync(at('paired.json'), '[{"id":"A"},{"id":');
store = fresh();
assert.deepStrictEqual(store.read('paired.json', []), []);
assert.strictEqual(raw('paired.json.kept'), '[{"id":"A"},{"id":');
store.write('paired.json', [{ id: 'Z' }]);
assert.strictEqual(raw('paired.json.kept'), '[{"id":"A"},{"id":', 'kept through the save');

// Forget with a kept copy: a list that only lost a device drops it from the kept copy too.
fs.writeFileSync(at('paired.json'), JSON.stringify([{ id: 'A', tokenHash: 'ha' }, { id: 'B', tokenHash: 'hb' }]));
fs.writeFileSync(at('paired.json.kept'), JSON.stringify([{ id: 'A', tokenHash: 'ha' }, { id: 'B', tokenHash: 'hb' }]));
fs.chmodSync(at('paired.json.kept'), 0o600);
store = fresh();
assert.deepStrictEqual(store.read('paired.json', []).map((e) => e.id), ['A', 'B']);
store.write('paired.json', [{ id: 'A', tokenHash: 'ha' }]); // Forget B
assert.deepStrictEqual(JSON.parse(raw('paired.json.kept')).map((e) => e.id), ['A'], "B's token is gone from the kept copy");
assert.strictEqual(fs.statSync(at('paired.json.kept')).mode & 0o777, 0o600, 'still private');
// A new pairing after a bad read is not a Forget: the kept copy stays whole for recovery.
store.write('paired.json', [{ id: 'A' }, { id: 'C' }]);
store.write('paired.json', [{ id: 'A' }, { id: 'C' }, { id: 'D' }]);
assert.deepStrictEqual(JSON.parse(raw('paired.json.kept')).map((e) => e.id), ['A']);
fs.rmSync(at('paired.json'), { force: true });
fs.writeFileSync(at('paired.json.kept'), JSON.stringify([{ id: 'X', tokenHash: 'hx' }]));
store = fresh();
assert.deepStrictEqual(store.read('paired.json', []), []);
store.write('paired.json', [{ id: 'Y', tokenHash: 'hy' }]); // paired after the bad read
assert.deepStrictEqual(JSON.parse(raw('paired.json.kept')).map((e) => e.id), ['X'], 'the kept copy is left for recovery');

// The kept copy of a secret file keeps its mode.
fs.chmodSync(at('paired.json.kept'), 0o600);
fs.writeFileSync(at('paired.json'), 'not json');
fs.chmodSync(at('paired.json'), 0o600);
store = fresh();
store.read('paired.json', []);
assert.strictEqual(fs.statSync(at('paired.json.kept')).mode & 0o777, 0o600);

// The usual kept copy is a cut-off file: Forget cannot take one entry out of broken text, so a copy
// that names the forgotten device goes whole, and one that does not stays.
for (const [forgotten, stays] of [['A', false], ['Z', true]]) {
  fs.rmSync(at('paired.json.kept'), { force: true });
  fs.writeFileSync(at('paired.json'), '[{"id":"dev-A","tokenHash":"ha"},{"id":"dev-B","tok', { mode: 0o600 });
  store = fresh();
  assert.deepStrictEqual(store.read('paired.json', []), []);
  store.write('paired.json', [{ id: `dev-${forgotten}`, tokenHash: 'new' }, { id: 'dev-C', tokenHash: 'hc' }]);
  assert.ok(fs.existsSync(at('paired.json.kept')), 'pairing again keeps the copy');
  store.write('paired.json', [{ id: 'dev-C', tokenHash: 'hc' }]);
  assert.strictEqual(fs.existsSync(at('paired.json.kept')), stays, `Forget ${forgotten} with a cut-off copy`);
}

if (isRoot) {
  console.log('store-read: ok (permission cases skipped as root)');
} else {
  // Unreadable: defaults now, the file untouched, and the next save keeps it aside.
  fs.rmSync(at('paired.json.kept'), { force: true });
  fs.writeFileSync(at('paired.json'), JSON.stringify([{ id: 'A', tokenHash: 'ha' }]), { mode: 0o600 });
  fs.chmodSync(at('paired.json'), 0o000);
  store = fresh();
  assert.deepStrictEqual(store.read('paired.json', []), []);
  assert.ok(!fs.existsSync(at('paired.json.kept')), 'nothing kept by a read alone');
  fs.chmodSync(at('paired.json'), 0o600);
  assert.deepStrictEqual(JSON.parse(raw('paired.json')).map((e) => e.id), ['A'], 'still there');
  fs.chmodSync(at('paired.json'), 0o000);
  store.write('paired.json', [{ id: 'B', tokenHash: 'hb' }]);
  fs.chmodSync(at('paired.json.kept'), 0o600);
  assert.deepStrictEqual(JSON.parse(raw('paired.json.kept')).map((e) => e.id), ['A'], 'the old pairing is kept');
  assert.deepStrictEqual(JSON.parse(raw('paired.json')).map((e) => e.id), ['B'], 'and the new one is saved');

  // A failed rename: no kept copy can be made, so the save refuses and the file stays.
  fs.chmodSync(at('paired.json'), 0o000);
  fs.chmodSync(dir, 0o500);
  store = fresh();
  assert.deepStrictEqual(store.read('paired.json', []), []);
  assert.throws(() => store.write('paired.json', [{ id: 'C' }]), (e) => e.code === 'EUNREADABLE');
  fs.chmodSync(dir, 0o700);
  fs.chmodSync(at('paired.json'), 0o600);
  assert.deepStrictEqual(JSON.parse(raw('paired.json')).map((e) => e.id), ['B'], 'nothing overwritten');
  // A restart after the permission is fixed reads it again.
  store = fresh();
  assert.deepStrictEqual(store.read('paired.json', []).map((e) => e.id), ['B']);
  console.log('store-read: ok');
}

fs.rmSync(dir, { recursive: true, force: true });

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/safefile.js: a missing file is a default, a file that cannot be parsed is kept as .kept
// before anything replaces it, a file that cannot be read is never replaced blind, and a write is
// whole or not there at all. Real files, real modes, in a temporary folder. Run: node shared/test/safefile.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'safefile-'));
const at = (name) => path.join(dir, name);
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
// A restart: the module's memory (what could not be read, what was said) starts over.
function fresh() {
  delete require.cache[require.resolve('../safefile.js')];
  return require('../safefile.js');
}
let Safe = fresh();

// Missing: the default, and nothing made.
assert.deepStrictEqual(Safe.readJson(at('none.json'), []), { value: [], state: 'missing' });
assert.ok(!fs.existsSync(at('none.json')) && !fs.existsSync(at('none.json.kept')));

// Empty and short files (a power cut after the rename): the default, and the file kept.
fs.writeFileSync(at('empty.json'), '');
let r = Safe.readJson(at('empty.json'), []);
assert.deepStrictEqual(r, { value: [], state: 'corrupt' });
assert.ok(!fs.existsSync(at('empty.json')), 'the bad file is out of the way');
assert.strictEqual(fs.readFileSync(at('empty.json.kept'), 'utf8'), '', 'the bytes are kept');

fs.writeFileSync(at('short.json'), '[{"id":"a"},{"id"');
r = Safe.readJson(at('short.json'), []);
assert.deepStrictEqual(r, { value: [], state: 'corrupt' });
assert.strictEqual(fs.readFileSync(at('short.json.kept'), 'utf8'), '[{"id":"a"},{"id"');

// Wrong type: handled like a file that cannot be parsed.
fs.writeFileSync(at('type.json'), '{"ids":[]}');
r = Safe.readJson(at('type.json'), [], { valid: Array.isArray });
assert.deepStrictEqual(r, { value: [], state: 'corrupt' });
assert.ok(fs.existsSync(at('type.json.kept')));

// One kept copy per file, not a pile: a second bad file replaces the first copy.
fs.writeFileSync(at('twice.json'), 'one');
Safe.readJson(at('twice.json'), null);
fs.writeFileSync(at('twice.json'), 'two');
Safe.readJson(at('twice.json'), null);
assert.deepStrictEqual(fs.readdirSync(dir).filter((n) => n.startsWith('twice.json.kept')), ['twice.json.kept']);
assert.strictEqual(fs.readFileSync(at('twice.json.kept'), 'utf8'), 'two', 'the newest copy');

// Two saves in a row: the second is what is there.
Safe.writeJson(at('save.json'), { n: 1 });
Safe.writeJson(at('save.json'), { n: 2 });
assert.deepStrictEqual(JSON.parse(fs.readFileSync(at('save.json'), 'utf8')), { n: 2 });
assert.deepStrictEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp')), [], 'no temp files left');

// Mode: a secret file keeps its mode, and so does its kept copy (a rename keeps both).
Safe.writeJson(at('secret.json'), { token: 'old' }, { mode: 0o600 });
assert.strictEqual(fs.statSync(at('secret.json')).mode & 0o777, 0o600);
fs.writeFileSync(at('secret.json'), '{"token":'); // a short file, mode stays 0600
assert.strictEqual(fs.statSync(at('secret.json')).mode & 0o777, 0o600);
Safe.readJson(at('secret.json'), {});
assert.strictEqual(fs.statSync(at('secret.json.kept')).mode & 0o777, 0o600, 'the kept tokens stay private');

// A restart reads the kept file as a normal missing file and starts fresh.
Safe = fresh();
assert.deepStrictEqual(Safe.readJson(at('secret.json'), { nothing: true }), { value: { nothing: true }, state: 'missing' });

if (isRoot) {
  console.log('safefile: ok (permission cases skipped as root)');
} else {
  // Unreadable: the default, the file untouched, and a write keeps it aside instead of replacing it.
  fs.writeFileSync(at('locked.json'), '{"token":"kept"}', { mode: 0o600 });
  fs.chmodSync(at('locked.json'), 0o000);
  r = Safe.readJson(at('locked.json'), {});
  assert.deepStrictEqual(r, { value: {}, state: 'unreadable' });
  assert.ok(!fs.existsSync(at('locked.json.kept')), 'nothing kept yet: not replaced');
  fs.chmodSync(at('locked.json'), 0o600);
  assert.strictEqual(fs.readFileSync(at('locked.json'), 'utf8'), '{"token":"kept"}', 'the file is as it was');
  fs.chmodSync(at('locked.json'), 0o000);
  Safe.writeJson(at('locked.json'), { token: 'new' }, { mode: 0o600 });
  assert.strictEqual(fs.statSync(at('locked.json.kept')).mode & 0o777, 0o000, 'the kept copy is as private as the original was');
  fs.chmodSync(at('locked.json.kept'), 0o600);
  assert.strictEqual(fs.readFileSync(at('locked.json.kept'), 'utf8'), '{"token":"kept"}', 'the old bytes are kept');
  assert.strictEqual(fs.readFileSync(at('locked.json'), 'utf8'), '{"token":"new"}', 'and the new data is saved');
  assert.strictEqual(fs.statSync(at('locked.json')).mode & 0o777, 0o600);

  // A failed rename: the file cannot be kept aside, so the write refuses and the file stays.
  fs.writeFileSync(at('stuck.json'), '{"v":1}', { mode: 0o600 });
  fs.chmodSync(at('stuck.json'), 0o000);
  fs.chmodSync(dir, 0o500);
  r = Safe.readJson(at('stuck.json'), {});
  assert.strictEqual(r.state, 'unreadable');
  assert.throws(() => Safe.writeJson(at('stuck.json'), { v: 2 }), (e) => e.code === 'EUNREADABLE');
  fs.chmodSync(dir, 0o700);
  fs.chmodSync(at('stuck.json'), 0o600);
  assert.strictEqual(fs.readFileSync(at('stuck.json'), 'utf8'), '{"v":1}', 'nothing was overwritten');
  assert.ok(!fs.existsSync(at('stuck.json.kept')));

  // A restart after the permission is fixed: the file is read normally again.
  Safe = fresh();
  assert.deepStrictEqual(Safe.readJson(at('stuck.json'), {}), { value: { v: 1 }, state: 'ok' });

  console.log('safefile: ok');
}

fs.rmSync(dir, { recursive: true, force: true });

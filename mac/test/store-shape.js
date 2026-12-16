// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A settings file whose JSON is valid but not an object (`null`, an array, a number) is not a
// settings file: the app starts with the defaults instead of throwing before its window exists.
// The same for the mesh's multi.json. A temporary profile only; no real settings are read.
// Run with: node mac/test/store-shape.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const store = require('../store.js');
const meshStore = require('../mesh/store.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-store-shape-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
store.init(dir);

const write = (name, text) => fs.writeFileSync(path.join(dir, name), text);

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('settings.json holding null starts with the defaults', () => {
  write('settings.json', 'null');
  const s = store.loadSettings();
  assert.strictEqual(s.ui.setupDone, false);
  assert.strictEqual(s.kvm.pcSide, 'right');
});

test('settings.json holding an array or a number starts with the defaults', () => {
  for (const text of ['[]', '7', '"text"']) {
    write('settings.json', text);
    const s = store.loadSettings();
    assert.strictEqual(s.ui.setupDone, false, text);
    assert.strictEqual(s.kvm.pcSide, 'right', text);
  }
});

test('a real settings object is still read', () => {
  write('settings.json', JSON.stringify({ kvm: { pcSide: 'left' }, ui: { setupDone: true } }));
  const s = store.loadSettings();
  assert.strictEqual(s.kvm.pcSide, 'left');
  assert.strictEqual(s.ui.setupDone, true);
});

test('a newer version’s keys survive a load and a save', () => {
  write('settings.json', JSON.stringify({ future: { x: 1 }, kvm: { pcSide: 'left', futureKvm: 2 } }));
  const s = store.loadSettings();
  store.saveSettings(s);
  const back = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
  assert.deepStrictEqual(back.future, { x: 1 }, 'a top-level key this version does not know');
  assert.strictEqual(back.kvm.futureKvm, 2, 'a key inside a settings group');
  assert.strictEqual(back.kvm.pcSide, 'left', 'the known value is kept too');
});

test('mesh: multi.json holding null starts with the defaults', () => {
  write('settings.json', '{}');
  write('multi.json', 'null');
  const s = meshStore.loadSettings();
  assert.strictEqual(s.mesh.autoJoin, true);
  assert.strictEqual(s.layout, undefined);
});

test('mesh: a null multi.json does not throw when a one-to-one pairing is merged', () => {
  write('settings.json', '{}');
  write('multi.json', 'null');
  write('paired.json', JSON.stringify([{ id: 'a'.repeat(32), name: 'Phone', os: 'android', tokenHash: 'cd'.repeat(32), pairedAt: 1, lastSeen: 1 }]));
  write('hosts.json', JSON.stringify([{ macId: 'b'.repeat(32), macName: 'Other', token: 'ef'.repeat(32), address: '10.0.0.2', port: 47800 }]));
  const paired = meshStore.read('paired.json', []);
  const hosts = meshStore.read('hosts.json', []);
  assert.ok(Array.isArray(paired) && paired.some((e) => e && e.id === 'a'.repeat(32)));
  assert.ok(Array.isArray(hosts) && hosts.some((e) => e && e.macId === 'b'.repeat(32)));
});

test('mesh: a multi.json object is still read', () => {
  write('multi.json', JSON.stringify({ on: true, layout: { rev: 4 }, mesh: { autoJoin: false, chosen: true } }));
  const s = meshStore.loadSettings();
  assert.strictEqual(s.layout.rev, 4);
  assert.strictEqual(s.mesh.autoJoin, false);
});

(async () => {
  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`passed: ${name}`);
    } catch (e) {
      failed++;
      console.log(`FAILED: ${name}\n${e.stack || e}`);
    }
  }
  process.exit(failed ? 1 : 0);
})();

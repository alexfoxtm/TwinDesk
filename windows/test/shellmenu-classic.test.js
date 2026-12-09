// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tests for windows/shellmenu.js: when the old full right-click menu is on (its CLSID key exists),
// the packaged TwinDesk.Shell menu is removed once and not registered; with that key gone it is
// registered again. Runs without Windows (the registry check and PowerShell are given in).
// Run with: node --test windows/test/shellmenu-classic.test.js
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { app: { isPackaged: true, getAppPath: () => '', getPath: () => os.tmpdir() } };
  return load.call(this, id, ...args);
};
const { ShellMenu, plan } = require('../shellmenu');
Module._load = load;

function fixture(t, { classic, mark } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shellmenu-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const markFile = path.join(dir, 'shellmenu.json');
  if (mark) fs.writeFileSync(markFile, JSON.stringify(mark));
  const calls = [];
  const sm = new ShellMenu({
    markFile,
    isClassic: async () => classic,
    runScript: async (name, args) => { calls.push({ name, args }); return '{"ok":true}'; },
  });
  sm.on = true; // Windows 11 with the package built: not true on the machine running this test
  sm._set = () => {}; // the registry values are not this test's
  const readMark = () => { try { return JSON.parse(fs.readFileSync(markFile, 'utf8')); } catch { return null; } };
  return { sm, calls, readMark };
}

test('plan: classic menu on removes once, then keeps', () => {
  assert.equal(plan(true, {}).action, 'remove');
  assert.equal(plan(true, null).action, 'remove');
  assert.equal(plan(true, { removed: true }).action, 'keep');
});

test('plan: no classic key registers, forcing only when moved or another architecture', () => {
  assert.deepEqual(plan(false, { removed: true, root: 'r', arch: 'x64' }, 'r', 'x64'), { action: 'register', force: false });
  assert.equal(plan(false, { root: 'old', arch: 'x64' }, 'r', 'x64').force, true);
  assert.equal(plan(false, {}, 'r', 'x64').force, true);
});

test('classic menu on: the package is removed once and not registered', async (t) => {
  const f = fixture(t, { classic: true });
  await f.sm.start();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].name, 'calls-register');
  assert.equal(f.calls[0].args.Remove, true);
  assert.equal(f.calls[0].args.Name, 'TwinDesk.Shell');
  assert.equal(f.calls[0].args.Msix, undefined);
  assert.equal(f.readMark().removed, true);
  await f.sm.start(); // the next launch: the mark says it is already gone
  assert.equal(f.calls.length, 1);
});

test('classic menu on and already removed: nothing runs', async (t) => {
  const f = fixture(t, { classic: true, mark: { removed: true } });
  await f.sm.start();
  assert.equal(f.calls.length, 0);
});

test('a failed removal is not marked, so the next launch tries again', async (t) => {
  const f = fixture(t, { classic: true });
  f.sm.runScript = async (name, args) => { f.calls.push({ name, args }); return '{"error":"busy"}'; };
  await f.sm.start();
  assert.equal(f.readMark(), null);
  await f.sm.start();
  assert.equal(f.calls.length, 2);
});

test('no classic key: the package is registered, and registered again after a removal', async (t) => {
  const f = fixture(t, { classic: false });
  await f.sm.start();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].args.Remove, undefined);
  assert.equal(f.calls[0].args.Version, '1.0.0.0');
  assert.ok(f.calls[0].args.Msix.endsWith('.msix'));
  assert.equal(f.readMark().removed, undefined);

  const g = fixture(t, { classic: false, mark: { removed: true, root: f.readMark().root, arch: f.readMark().arch } });
  await g.sm.start();
  assert.equal(g.calls.length, 1);
  assert.equal(g.calls[0].args.Remove, undefined);
  assert.equal(g.readMark().removed, undefined); // the mark no longer says removed
});

test('a failed registry check leaves the classic path off: the package registers as before', async (t) => {
  const f = fixture(t, {});
  f.sm.isClassic = async () => { throw new Error('reg failed'); };
  await f.sm.start();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].args.Remove, undefined);
});

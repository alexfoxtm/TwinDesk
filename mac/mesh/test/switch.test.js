// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The Multi-device switch (docs/multi-device.md, rules 1 and 2), with `electron` stubbed: off (no
// multi.json, or on: false), mac/main.js loads nothing of mac/mesh/ or the mesh core, and its own
// modules (link.js among them) load only once the app is ready, from loadLater(); on, it hands
// over to mesh/main.js, which loads with every module it requires. Each case runs in a child
// process of its own, as each is a start of the app.
// Run with: node mac/mesh/test/switch.test.js  (NODE_PATH as in CI)
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const execFile = require('node:util').promisify(require('node:child_process').execFile);
const { describe, test: run } = require('node:test');

const MAC = path.resolve(__dirname, '..', '..');

const tempDirs = [];
process.on('exit', () => { for (const d of tempDirs) fs.rmSync(d, { recursive: true, force: true }); });
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-switch-'));
  tempDirs.push(dir);
  return dir;
}

// One start: electron stubbed (userData = dir), then mac/main.js. Prints the app files it loaded at
// startup and again after the whenReady callback, which is the real startup path and runs
// loadLater(). `ready: false` stops at startup, for the mesh handover whose own callback this is not.
async function start(dir, { ready = true } = {}) {
  const script = `
    const Module = require('module');
    const values = { getPath: () => ${JSON.stringify(dir)}, getVersion: () => '0.0.0-test', isPackaged: false, hasSwitch: () => false,
      // The identity load opens what it sealed before it trusts it (mac/identity.js), so this must be reversible.
      safeStorage: { isEncryptionAvailable: () => true, encryptString: (v) => Buffer.from(v).reverse(), decryptString: (d) => Buffer.from(d).reverse().toString('utf8') } };
    let whenReadyCb = null;
    const target = function stub() {};
    const stub = new Proxy(target, {
      get(t, key) {
        if (key === Symbol.toPrimitive) return () => '';
        if (key === 'then') return (fn) => { whenReadyCb = fn; return stub; }; // app.whenReady().then(start): keep start
        if (key in values) return values[key];
        return stub;
      },
      apply() { return stub; },
      construct() { return stub; },
    });
    const realLoad = Module._load;
    Module._load = function (request) { return request === 'electron' ? stub : realLoad.apply(this, arguments); };
    require(${JSON.stringify(path.join(MAC, 'main.js'))});
    const root = ${JSON.stringify(path.resolve(MAC, '..'))};
    const files = () => Object.keys(require.cache).map((f) => path.relative(root, f).split(path.sep).join('/'));
    const before = files();
    let error = null;
    if (${ready} && whenReadyCb) { try { whenReadyCb(); } catch (e) { error = String((e && e.stack) || e); } }
    console.log(JSON.stringify({ before, after: files(), error }));
    process.exit(0); // startup leaves timers and listeners; the snapshot above is all this child is for
  `;
  const { stdout } = await execFile(process.execPath, ['-e', `const path = require('path');${script}`], { env: process.env, encoding: 'utf8' });
  return JSON.parse(stdout.trim().split('\n').pop());
}

const MESH_CORE = ['shared/mesh.js', 'shared/intro.js', 'shared/layout.js', 'shared/kvm-edges.js', 'shared/screen-mesh.js'];

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('off (no multi.json): main.js loads nothing of the mesh, and the one-to-one app only once ready', async () => {
  const dir = tempDir();
  const { before, after, error } = await start(dir);
  assert.ok(before.includes('mac/main.js'), 'mac/main.js loaded');
  assert.ok(!before.includes('mac/link.js'), 'mac/link.js waits for the window (loadLater), not startup');
  assert.ok(after.includes('mac/link.js'), `the one-to-one app loaded once ready${error ? ` (startup: ${error})` : ''}`);
  assert.deepStrictEqual(before.filter((f) => f.startsWith('mac/mesh/')), [], 'no mac/mesh/ module');
  assert.deepStrictEqual(before.filter((f) => MESH_CORE.includes(f)), [], 'no mesh core');
});

test('off (on: false): the same', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'multi.json'), JSON.stringify({ on: false, layout: { rev: 3 } }));
  const { before, after } = await start(dir);
  assert.deepStrictEqual(before.filter((f) => f.startsWith('mac/mesh/') || MESH_CORE.includes(f)), []);
  assert.ok(after.includes('mac/link.js'), 'the one-to-one app loaded once ready');
});

test('on: main.js hands over to mesh/main.js, which loads with all it requires', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'multi.json'), JSON.stringify({ on: true }));
  const { before } = await start(dir, { ready: false });
  for (const f of ['mac/mesh/main.js', 'mac/mesh/hub.js', 'mac/mesh/server.js', 'mac/mesh/kvm.js', 'mac/mesh/ipc.js', 'mac/mesh/services.js', 'shared/mesh.js']) {
    assert.ok(before.includes(f), `${f} loaded`);
  }
});

describe('Multi-device switch', { concurrency: 4 }, () => {
  for (const [name, fn] of tests) run(name, fn);
});

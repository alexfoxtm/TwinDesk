// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/selfupdate.js (#204): the app's sign of life for a Mac update waiting to keep it, and the note of
// one that didn't start, said once; the swap script keeps the old app until the marker comes.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const { SelfUpdate, STARTED_MS } = require('../selfupdate.js');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'selfupdate-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const lines = [];
const su = new SelfUpdate({ platform: 'mac', dir: path.join(root, 'updates'), app: null, log: (...a) => lines.push(a.join(' ')) });
assert.strictEqual(su.markerFile(), path.join(root, '.update-started'));
assert.strictEqual(su.markStarted(), '');
assert.ok(fs.existsSync(su.markerFile()), 'the marker is there');
fs.writeFileSync(su.failedFile(), '3.3.0\n');
assert.strictEqual(su.markStarted(), '3.3.0', 'a version that did not start');
assert.ok(lines.some((l) => /3\.3\.0 didn’t start/.test(l)));
assert.strictEqual(su.markStarted(), '', 'said once');
assert.strictEqual(STARTED_MS, 90000);
// The script waits for the marker before it removes the old app, and puts it back otherwise.
const src = fs.readFileSync(path.join(__dirname, '..', 'selfupdate.js'), 'utf8');
const i = src.indexOf("'rm -f \"$marker\"'");
assert.ok(i > 0 && src.indexOf("'if [ -f \"$marker\" ]; then rm -rf \"$old\"; exit 0; fi'") > i, 'old removed only after the marker');
assert.ok(src.includes('mv "$old" "$app"') && src.includes('echo "$ver" > "$note"'), 'put back, with a note');

// Run the actual detached shell with a disposable bundle and fake macOS commands. The app
// can be reopened after the initiating pid has exited, or remain running after rollback's quit.
const script = vm.runInNewContext(src.slice(src.indexOf('    const script = ['), src.indexOf('    const p = spawn')) + '\nscript', { STARTED_MS });
const bin = path.join(root, 'bin');
fs.mkdirSync(bin);
function stub(name, body) { fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 }); }
// The two 90-second polls call sleep 900 times. Keep every iteration in the same shell.
const fixtureScript = 'sleep() { :; }\n' + script;
stub('pkill', 'exit 1');
stub('open', 'cat "$1/build" >> "$TEST_OPENED"; [ "$TEST_MODE" != started ] || touch "$TEST_MARKER"');
stub('ps', `
if [ "$TEST_MODE" = reopened ] || { [ "$TEST_MODE" = rollback ] && [ -f "$TEST_OPENED" ]; }; then
  printf '  2147483647 %s --flag\\n' "$TEST_MAIN"
fi
if [ "$TEST_MODE" = started ] || [ "$TEST_MODE" = rollback-notify ]; then
  printf '  2147483646 %s %s/bin/twindesk-notify.js -- sleep 600\\n' "$TEST_MAIN" "\${TEST_MARKER%/*}"
fi
exit 0`);

for (const mode of ['reopened', 'rollback', 'started', 'rollback-notify']) {
  const dir = path.join(root, 'Test Profile', mode);
  const app = path.join(dir, 'TwinDesk Fork.app');
  const staged = path.join(dir, 'staged.app');
  const main = path.join(app, 'Contents', 'MacOS', 'TwinDesk');
  const marker = path.join(dir, 'started');
  const note = path.join(dir, 'failed');
  const opened = path.join(dir, 'opened');
  for (const [bundle, value] of [[app, 'old'], [staged, 'new']]) {
    fs.mkdirSync(bundle, { recursive: true });
    fs.writeFileSync(path.join(bundle, 'build'), value + '\n');
  }
  const run = spawnSync('/bin/sh', ['-c', fixtureScript, 'test-update', '2147483647', app, staged, marker, note, '3.3.4', main], {
    env: { ...process.env, PATH: `${bin}:/usr/bin:/bin`, TEST_MODE: mode, TEST_MAIN: main, TEST_OPENED: opened, TEST_MARKER: marker },
    encoding: 'utf8',
  });
  assert.ifError(run.error);
  const rolledBack = mode === 'rollback-notify';
  const success = mode === 'started' || rolledBack;
  assert.equal(run.status, success ? 0 : 1, `${mode}: ${run.stderr}`);
  assert.equal(fs.readFileSync(path.join(app, 'build'), 'utf8'), mode === 'reopened' || rolledBack ? 'old\n' : 'new\n');
  if (mode === 'reopened') {
    assert.equal(fs.existsSync(opened), false);
  } else {
    assert.equal(fs.readFileSync(opened, 'utf8'), rolledBack ? 'new\nold\n' : 'new\n');
  }
  if (rolledBack) {
    assert.equal(fs.readFileSync(note, 'utf8'), '3.3.4\n');
  } else {
    assert.equal(fs.existsSync(note), false);
  }
  if (success) {
    assert.equal(fs.existsSync(staged), false);
    assert.deepEqual(fs.readdirSync(dir).filter((entry) => entry.startsWith('TwinDesk Fork.app.')), []);
  }
}
console.log('selfupdate-started: ok');

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/updates.js install: one transaction (asset, version, file) is captured before the final
// hash await, and only that confirmed snapshot reaches the installer. A release refreshed during
// the await (the same tag with a new digest, a new tag, or a 404) fails this install cleanly:
// never old bytes under a new version, an empty path or a null version. A retry installs the new
// asset, and two installs at once dispatch the installer once. The installer is a stub: no disk
// image is mounted and nothing is installed.
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');
const { Updates } = require('../updates.js');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'updates-install-race-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const tick = () => new Promise((r) => setImmediate(r));
let n = 0;
const fileOf = (text) => { const p = path.join(root, `file-${++n}.dmg`); fs.writeFileSync(p, text); return p; };
const URL_A = 'https://github.com/alexfoxtm/TwinDesk/releases/download/v3.3.4-173/TwinDesk-3.3.4-arm64.dmg';
const URL_B = 'https://github.com/alexfoxtm/TwinDesk/releases/download/v3.3.4-174/TwinDesk-3.3.4-arm64.dmg';
const asset = (tag, name, text) => ({
  name,
  browser_download_url: `https://github.com/alexfoxtm/TwinDesk/releases/download/${tag}/${name}`,
  size: Buffer.byteLength(text),
  digest: 'sha256:' + sha(text),
});
const release = (tag, name, text) => ({ tag_name: tag, assets: [asset(tag, name, text)] });

// The final hash reads the ready file through fs.createReadStream; holding that read open is the
// window in which a check can refresh the release.
const realRead = fs.createReadStream;
let held = [];
function holdReads() {
  held = [];
  fs.createReadStream = (file) => { const stream = new PassThrough(); held.push({ file, stream }); return stream; };
}
function releaseOne() {
  const h = held.shift();
  assert.ok(h, 'a held read to release');
  h.stream.end(fs.readFileSync(h.file));
  return h;
}
function stopHolding() {
  while (held.length) { const h = held.shift(); try { h.stream.end(fs.readFileSync(h.file)); } catch {} }
  fs.createReadStream = realRead;
}
async function waitFor(fn, what) {
  for (let i = 0; i < 500; i++) { if (fn()) return; await tick(); }
  throw new Error(`timed out waiting for ${what}`);
}

// A synthetic updater: a stub installer that records exactly what it was given, a download that
// serves the file registered for the current asset URL, and GitHub answers the test controls.
function fixture() {
  const downloads = [];
  const installs = [];
  const files = new Map();
  let current = null;
  let gone = false;
  let failNext = false;
  const self = {
    kind: 'mac',
    fits: () => true,
    download: async (d) => { downloads.push(d); return files.get(d.url); },
    install: async (file, version) => {
      let bytes = null;
      try { bytes = fs.readFileSync(file, 'utf8'); } catch {}
      installs.push({ file, version, bytes });
      if (failNext) { failNext = false; throw new Error('the installer did not start'); }
    },
  };
  const u = new Updates({
    current: '3.3.4-172', platform: 'mac', arch: 'arm64', repo: 'alexfoxtm/TwinDesk',
    getSettings: () => ({ updates: { auto: false, notified: '', skipped: '', install: false } }),
    save: () => {}, notify: () => {}, selfUpdate: self,
    fetch: async () => (gone
      ? { ok: false, status: 404, json: async () => ({}) }
      : { ok: true, status: 200, json: async () => current }),
  });
  return {
    u, downloads, installs, files,
    release: (r) => { gone = false; current = r; },
    notFound: () => { gone = true; },
    failOnce: () => { failNext = true; },
  };
}

const failures = [];
async function race(name, body) {
  try { await body(); console.log(`ok: ${name}`); }
  catch (e) { failures.push(`${name}: ${(e && e.message) || e}`); }
  finally { stopHolding(); }
}

(async () => {
  // The same tag and URL, a new digest and size while the hash runs: the old bytes are never
  // installed under the refreshed asset, and a retry installs exactly the new ones.
  await race('a same-tag asset refreshed during the final hash', async () => {
    const f = fixture();
    const first = 'the first bytes';
    const second = 'the second bytes!';
    f.files.set(URL_A, fileOf(first));
    f.release(release('v3.3.4-173', 'TwinDesk-3.3.4-arm64.dmg', first));
    await f.u.check(true);
    holdReads();
    const installing = f.u.install();
    await waitFor(() => held.length === 1, 'the final hash read');
    f.files.set(URL_A, fileOf(second));
    f.release(release('v3.3.4-173', 'TwinDesk-3.3.4-arm64.dmg', second));
    await f.u.check(true);
    releaseOne();
    await installing;
    assert.deepStrictEqual(f.installs, [], 'the old bytes are not installed under the refreshed asset');
    assert.ok(f.u.status.installError, 'the install says why it stopped');
    const retry = f.u.install();
    await waitFor(() => held.length === 1, 'the retry’s hash read');
    releaseOne();
    await retry;
    assert.deepStrictEqual(f.installs.map((i) => [i.bytes, i.version]), [[second, '3.3.4-173']], 'the retry installs the new asset');
  });

  // A new tag while the hash runs: no empty path and no new version with the old bytes.
  await race('a new tag during the final hash', async () => {
    const f = fixture();
    const first = 'the first bytes';
    const next = 'the next release';
    f.files.set(URL_A, fileOf(first));
    f.files.set(URL_B, fileOf(next));
    f.release(release('v3.3.4-173', 'TwinDesk-3.3.4-arm64.dmg', first));
    await f.u.check(true);
    holdReads();
    const installing = f.u.install();
    await waitFor(() => held.length === 1, 'the final hash read');
    f.release(release('v3.3.4-174', 'TwinDesk-3.3.4-arm64.dmg', next)); // a genuinely newer tag: 174 > 172
    await f.u.check(true);
    releaseOne();
    await installing;
    assert.deepStrictEqual(f.installs, [], 'no empty path and no new version with the old bytes');
    assert.strictEqual(f.u.view.installError, '', 'an obsolete operation cannot report a failure on the new release');
    const retry = f.u.install();
    await waitFor(() => held.length === 1, 'the retry’s hash read');
    releaseOne();
    await retry;
    assert.deepStrictEqual(f.installs.map((i) => [i.bytes, i.version]), [[next, '3.3.4-174']], 'the retry installs the new tag');
  });

  // A 404 while the hash runs: no null version reaches the installer.
  await race('a 404 during the final hash', async () => {
    const f = fixture();
    const first = 'the first bytes';
    f.files.set(URL_A, fileOf(first));
    f.release(release('v3.3.4-173', 'TwinDesk-3.3.4-arm64.dmg', first));
    await f.u.check(true);
    holdReads();
    const installing = f.u.install();
    await waitFor(() => held.length === 1, 'the final hash read');
    f.notFound();
    await f.u.check(true);
    releaseOne();
    await installing;
    assert.deepStrictEqual(f.installs, [], 'no null version is installed');
  });

  // Two installs at once: one download and one dispatch of the installer.
  await race('two installs at once', async () => {
    const f = fixture();
    const bytes = 'one file';
    f.files.set(URL_A, fileOf(bytes));
    f.release(release('v3.3.4-173', 'TwinDesk-3.3.4-arm64.dmg', bytes));
    await f.u.check(true);
    holdReads();
    f.failOnce();
    const warm = f.u.install(); // downloads, and the installer fails so the file stays ready
    await waitFor(() => held.length === 1, 'the warm hash read');
    releaseOne();
    await warm;
    assert.strictEqual(f.installs.length, 1);
    const failure = f.u.view;
    assert.strictEqual(failure.installErrorSeq, 1);
    f.failOnce();
    const one = f.u.install();
    const two = f.u.install();
    let settled = false;
    const both = Promise.all([one, two]).then(() => { settled = true; });
    for (let i = 0; i < 200 && !settled; i++) {
      while (held.length) releaseOne();
      await tick();
    }
    assert.strictEqual(settled, true, 'both installs finished');
    await both;
    assert.strictEqual(f.installs.length, 2, 'the installer is dispatched once per transaction');
    assert.strictEqual(f.u.view.installError, failure.installError);
    assert.strictEqual(f.u.view.installErrorSeq, 2, 'joined retries publish one new failure');
  });

  // Regresses a refresh of A while its final hash is pending. Automatic B used to start, then A's
  // failure would clear B's busy stage, and a manual retry created a second writer for B.
  await race('new automatic B and manual retries share one operation after A retires', async () => {
    const name = 'TwinDesk-3.3.4-arm64.dmg';
    const first = 'synthetic A';
    const second = 'synthetic B';
    const oldFile = fileOf(first);
    const newFile = fileOf(second);
    let current = release('v3.3.4-173', name, first);
    let finishB;
    const calls = [];
    const installs = [];
    const settings = { updates: { auto: false, notified: '', skipped: '', install: false } };
    const u = new Updates({ current: '3.3.4-172', platform: 'mac', arch: 'arm64', repo: 'alexfoxtm/TwinDesk',
      getSettings: () => settings,
      fetch: async () => ({ ok: true, status: 200, json: async () => current }),
      selfUpdate: {
        kind: 'mac', fits: () => true,
        download: async (d) => {
          calls.push(d.url);
          if (d.url === URL_A) return oldFile;
          return new Promise((r) => { finishB = r; });
        },
        install: async (file, version) => installs.push([fs.readFileSync(file, 'utf8'), version]),
      },
    });

    await u.check(true);
    holdReads();
    const a = u.install();
    await waitFor(() => held.length === 1, 'A hashing');
    settings.updates.install = true;
    current = release('v3.3.4-174', name, second);
    await u.check(true);
    assert.deepStrictEqual(calls, [URL_A], 'automatic B waits until A retires');
    const firstRetry = u.install();
    releaseOne();
    await waitFor(() => typeof finishB === 'function', 'one B download');
    await a;
    assert.equal(u.status.stage, 'downloading', 'A does not clear B’s stage');
    const secondRetry = u.install();
    await tick();
    assert.deepStrictEqual(calls, [URL_A, URL_B], 'manual retries do not start a second B download');
    finishB(newFile);
    await waitFor(() => held.length === 1, 'one B hash');
    releaseOne();
    await Promise.all([firstRetry, secondRetry]);
    assert.deepStrictEqual(installs, [[second, '3.3.4-174']]);
    clearInterval(u.idleTimer);
  });

  if (failures.length) {
    console.error(failures.join('\n'));
    process.exit(1);
  }
  console.log('updates-install-race: ok');
})().catch((e) => { console.error(e); process.exit(1); });

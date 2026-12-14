// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/selfupdate.js download: a file is used only after its SHA-256 matches the release's
// published digest (a digest that can't be read is never replaced by a size check), and a failed
// or interrupted download removes only its own .part, never another download's or a finished file.
// An older release is refused by the automatic update and the manual (release page) path remains.
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SelfUpdate } = require('../selfupdate.js');
const { Updates, installedVersion } = require('../updates.js');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'selfupdate-download-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const dir = (name) => { const p = path.join(root, name); fs.mkdirSync(p, { recursive: true }); return p; };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const answer = (body) => new Response(body, { headers: { 'content-length': String(body.length) } });
// A body that sends one piece and then loses the connection.
const broken = (chunk) => new Response(new ReadableStream({
  start(c) { c.enqueue(chunk); },
  pull(c) { c.error(new Error('the connection dropped')); },
}));
const updater = (d, fetch) => new SelfUpdate({ platform: 'mac', dir: d, app: null, fetch, log: () => {} });

(async () => {
  // A matching digest: the file is kept under its release name.
  {
    const d = dir('match');
    const body = Buffer.from('the release, whole');
    const su = updater(d, async () => answer(body));
    const file = await su.download({ name: 'TwinDesk.dmg', url: 'u', size: body.length, digest: 'sha256:' + sha(body) });
    assert.strictEqual(file, path.join(d, 'TwinDesk.dmg'));
    assert.deepStrictEqual(fs.readFileSync(file), body);
    assert.deepStrictEqual(fs.readdirSync(d), ['TwinDesk.dmg']);
  }

  // A body that doesn't match the digest is never kept.
  {
    const d = dir('mismatch');
    const body = Buffer.from('the release, whole');
    const su = updater(d, async () => answer(Buffer.from('another file!!')));
    await assert.rejects(su.download({ name: 'TwinDesk.dmg', url: 'u', size: body.length, digest: 'sha256:' + sha(body) }), /didn’t match/);
    assert.deepStrictEqual(fs.readdirSync(d), [], 'no file and no .part');
  }

  // A digest that was published but can't be read is refused, not replaced by the size check;
  // an existing same-size file is not trusted, and is left alone.
  {
    const d = dir('unusable-digest');
    const body = Buffer.from('the release, whole');
    fs.writeFileSync(path.join(d, 'TwinDesk.dmg'), Buffer.alloc(body.length, 1));
    const su = updater(d, async () => answer(body));
    await assert.rejects(su.download({ name: 'TwinDesk.dmg', url: 'u', size: body.length, digest: 'sha256:beef' }), /usable SHA-256/);
    assert.deepStrictEqual(fs.readdirSync(d), ['TwinDesk.dmg']);
  }

  // Interrupted midway: only its own .part goes; another download's and a finished file stay.
  {
    const d = dir('interrupted');
    fs.writeFileSync(path.join(d, 'another.dmg.part'), 'another download');
    fs.writeFileSync(path.join(d, 'TwinDesk-finished.dmg'), 'a finished download');
    fs.writeFileSync(path.join(d, 'TwinDesk.dmg'), 'an earlier file of this update');
    const su = updater(d, async () => broken(Buffer.from('half')));
    await assert.rejects(su.download({ name: 'TwinDesk.dmg', url: 'u', size: 99, digest: 'sha256:' + sha('the whole file') }), /dropped/);
    assert.strictEqual(fs.existsSync(path.join(d, 'TwinDesk.dmg.part')), false, 'its own .part is gone');
    assert.strictEqual(fs.readFileSync(path.join(d, 'another.dmg.part'), 'utf8'), 'another download');
    assert.strictEqual(fs.readFileSync(path.join(d, 'TwinDesk-finished.dmg'), 'utf8'), 'a finished download');
    assert.strictEqual(fs.readFileSync(path.join(d, 'TwinDesk.dmg'), 'utf8'), 'an earlier file of this update');
  }

  // The download never started (offline): nothing is removed either.
  {
    const d = dir('offline');
    fs.writeFileSync(path.join(d, 'another.dmg.part'), 'another download');
    fs.writeFileSync(path.join(d, 'TwinDesk-finished.dmg'), 'a finished download');
    const su = updater(d, async () => { throw new Error('offline'); });
    await assert.rejects(su.download({ name: 'TwinDesk.dmg', url: 'u', size: 9, digest: 'sha256:' + sha('anything!') }), /offline/);
    assert.deepStrictEqual(fs.readdirSync(d).sort(), ['TwinDesk-finished.dmg', 'another.dmg.part']);
  }

  // A write that fails (its .part can't be opened) rejects the download instead of crashing it,
  // and the other files are not touched.
  {
    const d = dir('write-failed');
    const blocked = path.join(d, 'not-a-file');
    fs.mkdirSync(blocked);
    fs.writeFileSync(path.join(d, 'another.dmg.part'), 'another download');
    const body = Buffer.alloc(1024 * 1024, 7);
    const su = updater(d, async () => answer(body));
    const createWriteStream = fs.createWriteStream;
    fs.createWriteStream = (_name, options) => createWriteStream(blocked, options);
    try {
      await assert.rejects(su.download({ name: 'TwinDesk.dmg', url: 'u', size: body.length, digest: 'sha256:' + sha(body) }), /EEXIST|EISDIR/);
    } finally {
      fs.createWriteStream = createWriteStream;
    }
    assert.strictEqual(fs.readFileSync(path.join(d, 'another.dmg.part'), 'utf8'), 'another download');
  }

  // Even two instances with the same download folder and the same release filename must write
  // different partial files. When one fails, the other's writer and its finished file survive.
  {
    const d = dir('same-filename');
    const body = Buffer.from('valid payload');
    const bad = Buffer.from('wrong payload');
    const streams = [];
    const fakeFetch = async () => new Response(new ReadableStream({ start(c) { streams.push(c); } }));
    const asset = { name: 'TwinDesk.dmg', url: 'u', size: body.length, digest: 'sha256:' + sha(body) };
    const first = updater(d, fakeFetch).download(asset);
    const firstOutcome = assert.rejects(first, /didn’t match/);
    const second = updater(d, fakeFetch).download(asset);
    const parts = () => fs.readdirSync(d).filter(n => n.endsWith('.part'));
    for (let i = 0; i < 300 && parts().length !== 2; i++) await new Promise(r => setTimeout(r, 2));
    assert.equal(parts().length, 2, 'one part per writer');
    streams[0].enqueue(bad); streams[0].close();
    await firstOutcome;
    assert.equal(parts().length, 1, 'failure only cleans the failed attempt');
    streams[1].enqueue(body); streams[1].close();
    assert.deepStrictEqual(fs.readFileSync(await second), body);
    assert.deepStrictEqual(fs.readdirSync(d), ['TwinDesk.dmg']);
  }

  // An older release than the installed build: the automatic update takes nothing, and opening
  // the update leaves the manual path (the release page).
  {
    let calls = [];
    const self = {
      kind: 'mac', fits: () => true,
      download: async () => { calls.push('download'); return path.join(root, 'never.dmg'); },
      install: async () => { calls.push('install'); },
    };
    const settings = () => ({ updates: { auto: true, notified: '', skipped: '', install: true } });
    const opened = [];
    const release = (tag) => async () => ({
      ok: true, status: 200,
      json: async () => ({
        tag_name: tag,
        assets: [{
          name: 'TwinDesk.dmg', size: 1, digest: 'sha256:' + sha('x'),
          browser_download_url: `https://github.com/alexfoxtm/TwinDesk/releases/download/${tag}/TwinDesk.dmg`,
        }],
      }),
    });
    const make = (tag, current) => new Updates({
      current, platform: 'mac', repo: 'alexfoxtm/TwinDesk',
      getSettings: settings, save: () => {}, notify: () => {}, openUrl: (url) => opened.push(url),
      selfUpdate: self, fetch: release(tag),
    });
    const older = make('v3.3.4-171', installedVersion('3.3.4', '172'));
    await older.check(true);
    assert.strictEqual(older.status.available, false, 'an older build is not an update');
    assert.deepStrictEqual(calls, [], 'nothing is downloaded or installed');
    older.open();
    assert.deepStrictEqual(opened, [older.releasesPage], 'the manual path remains');
    assert.deepStrictEqual(calls, []);
    // The same release is an update when the installed side is lower (the build is what refuses it).
    const newer = make('v3.3.4-173', installedVersion('3.3.4', '172'));
    await newer.check(true);
    assert.strictEqual(newer.status.available, true);
    assert.deepStrictEqual(calls, ['download']);
    // The updater is given the installed build, in both Mac entrypoints.
    for (const f of ['mac/main.js', 'mac/mesh/main.js']) {
      assert.match(fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8'), /current: installedVersion\(app\.getVersion\(\), forkBuild\(\)\)/, f);
    }
  }

  // The ready download is pinned to the release's asset identity (tag, URL, digest and size), not
  // to the tag and URL: an asset replaced under the same tag and URL is fetched again and the old
  // bytes are never installed, while an unchanged identity reuses the ready file. A ready file
  // that is not the release's bytes is refused at the install seam.
  {
    const calls = [];
    let served = '';
    let failInstall = true;
    const self = {
      kind: 'mac', fits: () => true,
      download: async (d) => {
        calls.push(`download ${d.digest}`);
        const file = path.join(root, `ready-${calls.length}.dmg`);
        fs.writeFileSync(file, served);
        return file;
      },
      install: async (file) => {
        calls.push(`install ${fs.readFileSync(file, 'utf8')}`);
        if (failInstall) { failInstall = false; throw new Error('the installer did not start'); }
      },
    };
    const url = 'https://github.com/alexfoxtm/TwinDesk/releases/download/v3.3.4-173/TwinDesk.dmg';
    let asset;
    const u = new Updates({
      current: '3.3.4-172', platform: 'mac', repo: 'alexfoxtm/TwinDesk',
      getSettings: () => ({ updates: { auto: true, notified: '', skipped: '', install: false } }),
      save: () => {}, notify: () => {}, selfUpdate: self,
      fetch: async () => ({ ok: true, status: 200, json: async () => ({ tag_name: 'v3.3.4-173', assets: [asset] }) }),
    });
    const first = 'the first bytes';
    served = first;
    asset = { name: 'TwinDesk.dmg', size: first.length, digest: 'sha256:' + sha(first), browser_download_url: url };
    await u.check(true);
    await u.install(); // downloaded; the installer fails, so the first file stays ready
    assert.deepStrictEqual(calls, [`download ${asset.digest}`, `install ${first}`]);
    assert.strictEqual(u.status.stage, 'ready');

    // Same tag and URL, a changed SHA-256: a second fetch, and the first bytes are never installed.
    const second = 'the second bytes!';
    served = second;
    failInstall = true;
    asset = { ...asset, size: second.length, digest: 'sha256:' + sha(second) };
    await u.check(true);
    await u.install();
    assert.strictEqual(calls.filter((c) => c.startsWith('download')).length, 2, 'the changed digest downloads again');
    assert.strictEqual(calls.at(-1), `install ${second}`, 'the new bytes are installed, never the first');

    // The same identity again: the ready file is reused, with no third fetch.
    failInstall = true;
    await u.check(true);
    await u.install();
    assert.strictEqual(calls.filter((c) => c.startsWith('download')).length, 2, 'an unchanged identity reuses the ready file');
    assert.strictEqual(calls.at(-1), `install ${second}`);

    // A ready file that is not the release's bytes: the install seam refuses it, install is not called.
    served = 'tampered bytes';
    asset = { ...asset, size: served.length, digest: 'sha256:' + sha('what the release has') };
    await u.check(true);
    await u.install();
    assert.strictEqual(calls.at(-1), `download ${asset.digest}`, 'the mismatched file is never installed');
    assert.match(u.status.installError, /doesn’t match/);
    assert.strictEqual(u.status.stage, '', 'nothing is left ready to install');
  }

  console.log('selfupdate-download: ok');
})().catch((e) => { console.error(e); process.exit(1); });

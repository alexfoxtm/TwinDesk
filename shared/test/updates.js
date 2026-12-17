// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/updates.js pickAsset: each computer finds its own download among a release's files,
// with the Mac's disk images named TwinDesk-<version>-<arch>.dmg (mac/build-dmg.sh) and as before.
'use strict';

const assert = require('assert');
const { Updates, pickAsset, formatReleaseNotes, compare, parse, installedVersion } = require('../updates.js');

const ordered = ['2.5.0-alpha', '2.5.0-alpha.1', '2.5.0-alpha.beta', '2.5.0-beta', '2.5.0-beta.2', '2.5.0-beta.10', '2.5.0-rc.1', '2.5.0'];
for (let i = 1; i < ordered.length; i++) {
  assert(compare(ordered[i], ordered[i - 1]) > 0, `${ordered[i]} follows ${ordered[i - 1]}`);
  assert(compare(ordered[i - 1], ordered[i]) < 0);
}
assert.strictEqual(compare('v2.4.0+build.10', '2.4.0+build.2'), 0);
for (const invalid of ['2.4.0junk', '2.4.0-beta..1', '2.4.0-', '2.4.0.1.2', '2.4.0-beta.01']) assert.strictEqual(parse(invalid), null, invalid);

// The fork's tags are v<marketing version>-<build> (v3.3.4-172): a numeric suffix is the build
// after that version, not a semver pre-release, so it does not lose to the installed 3.3.4.
assert.strictEqual(compare('3.3.4-172', '3.3.4'), 1);
assert.strictEqual(compare('3.3.4', '3.3.4-172'), -1);
assert.strictEqual(compare('3.3.4-172', '3.3.4-168'), 1);
assert.strictEqual(compare('3.3.4-168', '3.3.4-172'), -1);
assert.strictEqual(compare('3.3.4-168', '3.3.4-168'), 0);
assert.strictEqual(compare('3.3.5-1', '3.3.4-172'), -1); // the global build decides: 1 is not above 172
assert.strictEqual(compare('3.3.3-200', '3.3.4'), -1);
// A named pre-release still stays older than its release, as before.
assert(compare('3.3.4-beta.1', '3.3.4') < 0);
assert(compare('3.3.5-beta.1', '3.3.4') > 0);

const files = (...names) => names.map((name) => ({ name, browser_download_url: 'https://example.invalid/' + name, size: 1 }));
const pick = (assets, platform, arch, prefer) => (pickAsset(assets, platform, arch, prefer) || {}).name || null;
const OTHERS = ['TwinDesk-2.3.0-amd64.deb', 'TwinDesk-2.3.0-x86_64.AppImage', 'TwinDesk-2.3.0.apk', 'TwinDesk-2.3.0-full.apk',
  'TwinDesk-Setup-2.3.0.exe', 'TwinDesk-Setup-2.3.0-arm64.exe'];

// Versioned, both Macs: each its own.
const both = files(...OTHERS, 'TwinDesk-2.3.0-arm64.dmg', 'TwinDesk-2.3.0-x64.dmg');
assert.strictEqual(pick(both, 'mac', 'arm64'), 'TwinDesk-2.3.0-arm64.dmg');
assert.strictEqual(pick(both, 'mac', 'x64'), 'TwinDesk-2.3.0-x64.dmg');
// The order on the release doesn't matter.
assert.strictEqual(pick(both.slice().reverse(), 'mac', 'arm64'), 'TwinDesk-2.3.0-arm64.dmg');
assert.strictEqual(pick(both.slice().reverse(), 'mac', 'x64'), 'TwinDesk-2.3.0-x64.dmg');
// Only Apple Silicon's on the release yet: an Intel Mac isn't given it (the release page opens instead).
const armOnly = files(...OTHERS, 'TwinDesk-2.3.0-arm64.dmg');
assert.strictEqual(pick(armOnly, 'mac', 'arm64'), 'TwinDesk-2.3.0-arm64.dmg');
assert.strictEqual(pick(armOnly, 'mac', 'x64'), null);
// The names up to 2.2.0 still work.
const old = files(...OTHERS, 'TwinDesk.dmg', 'Twindesk_intel.dmg');
assert.strictEqual(pick(old, 'mac', 'arm64'), 'TwinDesk.dmg');
assert.strictEqual(pick(old, 'mac', 'x64'), 'Twindesk_intel.dmg');
// The other platforms are unaffected by the Mac's names.
assert.strictEqual(pick(both, 'win', 'x64'), 'TwinDesk-Setup-2.3.0.exe');
assert.strictEqual(pick(both, 'win', 'arm64'), 'TwinDesk-Setup-2.3.0-arm64.exe');
assert.strictEqual(pick(both, 'linux', 'x64'), 'TwinDesk-2.3.0-x86_64.AppImage');
assert.strictEqual(pick(both, 'linux', 'x64', 'deb'), 'TwinDesk-2.3.0-amd64.deb');

// One release, every edition (3.2.0 on): Full KVM's and Portable's files listed first on purpose.
const pickE = (assets, platform, arch, prefer, full) => (pickAsset(assets, platform, arch, prefer, full) || {}).name || null;
const editions = files('TwinDesk-FullKVM-Setup-3.2.0.exe', 'TwinDesk-FullKVM-Setup-3.2.0-arm64.exe', 'TwinDesk-FullKVM-3.2.0-x86_64.AppImage',
  'TwinDesk-FullKVM-3.2.0-amd64.deb', 'TwinDesk-Portable-3.2.0.exe', 'TwinDesk-Portable-3.2.0-arm64.exe',
  'TwinDesk-Setup-3.2.0.exe', 'TwinDesk-Setup-3.2.0-arm64.exe', 'TwinDesk-3.2.0-x86_64.AppImage', 'TwinDesk-3.2.0-amd64.deb', 'TwinDesk-3.2.0-arm64.dmg');
assert.strictEqual(pickE(editions, 'win', 'x64'), 'TwinDesk-Setup-3.2.0.exe');
assert.strictEqual(pickE(editions, 'win', 'arm64'), 'TwinDesk-Setup-3.2.0-arm64.exe');
assert.strictEqual(pickE(editions, 'linux', 'x64'), 'TwinDesk-3.2.0-x86_64.AppImage');
assert.strictEqual(pickE(editions, 'linux', 'x64', 'deb'), 'TwinDesk-3.2.0-amd64.deb');
assert.strictEqual(pickE(editions, 'win', 'x64', 'portable'), 'TwinDesk-Portable-3.2.0.exe');
assert.strictEqual(pickE(editions, 'win', 'arm64', 'portable'), 'TwinDesk-Portable-3.2.0-arm64.exe');
assert.strictEqual(pickE(editions, 'win', 'x64', '', true), 'TwinDesk-FullKVM-Setup-3.2.0.exe');
assert.strictEqual(pickE(editions, 'win', 'arm64', '', true), 'TwinDesk-FullKVM-Setup-3.2.0-arm64.exe');
assert.strictEqual(pickE(editions, 'linux', 'x64', '', true), 'TwinDesk-FullKVM-3.2.0-x86_64.AppImage');
assert.strictEqual(pickE(editions, 'linux', 'x64', 'deb', true), 'TwinDesk-FullKVM-3.2.0-amd64.deb');
// A Full KVM build never takes the normal edition's file (a release without Full KVM: no update offered).
assert.strictEqual(pickE(both, 'win', 'x64', '', true), null);
assert.strictEqual(pickE(editions, 'mac', 'arm64'), 'TwinDesk-3.2.0-arm64.dmg');

// Release notes formatting (Quotio-style markdown parser)
const notes = `## What's Changed
* Fix KVM socket backpressure coalescing by @InukaAsith in #54
* Add Homebrew Cask and headless installer by @user in #60
* Performance **improvements** and \`zero-gc\` latency

Check details at https://github.com/InukaAsith/TwinDesk`;

const formatted = formatReleaseNotes(notes);
assert(formatted.includes('<h4 class="updater-heading">What&#39;s Changed</h4>') || formatted.includes('What&#39;s Changed') || formatted.includes('What\'s Changed'));
assert(formatted.includes('<ul class="updater-list">'));
assert(formatted.includes('<span class="updater-mention">@InukaAsith</span>'));
assert(formatted.includes('<span class="updater-issue">#54</span>'));
assert(formatted.includes('<strong>improvements</strong>'));
assert(formatted.includes('<code class="mono">zero-gc</code>'));
assert(formatted.includes('https://github.com/InukaAsith/TwinDesk') && !formatted.includes('<a '));

// HTML escaping verification
const dirty = '## <script>alert(1)</script>\n* <img src=x onerror=alert(2)>';
const safe = formatReleaseNotes(dirty);
assert(!safe.includes('<script>'));
assert(!safe.includes('<img'));
assert(safe.includes('&lt;script&gt;'));
assert(safe.includes('&lt;img'));

// Empty notes fallback
assert(formatReleaseNotes('').includes('No release notes provided'));

// Updates class skip & unskip logic
let savedSettings = { updates: { auto: true, notified: '', skipped: '' } };
let notificationCalled = 0;
let modalCalled = 0;
let changed = 0;

const opened = [];
const u = new Updates({
  current: '2.3.0',
  platform: 'win',
  arch: 'x64',
  full: false,
  selfUpdate: null,
  getSettings: () => savedSettings,
  save: () => {},
  notify: (title, body, onClick) => {
    notificationCalled++;
    if (onClick) onClick();
  },
  onChange: () => { changed++; },
  onShowModal: () => { modalCalled++; },
  openUrl: (url) => opened.push(url),
  fetch: async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      tag_name: 'v2.4.0',
      name: 'TwinDesk 2.4.0',
      body: notes,
      published_at: '2026-10-27T10:00:00Z',
      html_url: 'https://github.com/InukaAsith/TwinDesk/releases/tag/v2.4.0',
      assets: [{ name: 'TwinDesk-Setup-2.4.0.exe', browser_download_url: 'https://github.com/InukaAsith/TwinDesk/releases/download/v2.4.0/TwinDesk-Setup-2.4.0.exe', size: 1024 }],
    }),
  }),
});

(async () => {
  await u.check(true);
  assert.strictEqual(u.status.available, true);
  assert.strictEqual(u.status.latest, '2.4.0');
  assert.strictEqual(u.status.skipped, false);
  assert.strictEqual(u.status.promptUpdate, true);
  assert.strictEqual(notificationCalled, 1);
  assert.strictEqual(modalCalled, 1);
  assert.strictEqual(u.view.skippedVersion, '');
  assert.strictEqual(u.status.releaseNotes, notes);
  u.openDownload();
  assert.deepStrictEqual(opened, [u.status.download.url]);
  const download = u.status.download;
  u.status.download = { ...download, url: 'https://example.invalid/wrong.exe' };
  u.openDownload();
  assert.strictEqual(opened.at(-1), u.releasesPage);
  u.status.download = download;


  // Skip version 2.4.0
  u.skip('2.4.0');
  assert.strictEqual(savedSettings.updates.skipped, '2.4.0');
  assert.strictEqual(u.status.skipped, true);
  assert.strictEqual(u.view.skippedVersion, '2.4.0');

  // Next check with skipped version will not prompt or notify
  notificationCalled = 0;
  modalCalled = 0;
  await u.check(false);
  assert.strictEqual(notificationCalled, 0);
  assert.strictEqual(modalCalled, 0);
  assert.strictEqual(u.status.skipped, true);
  assert.strictEqual(u.status.promptUpdate, false);

  // Unskip
  u.unskip();
  assert.strictEqual(savedSettings.updates.skipped, '');
  assert.strictEqual(u.status.skipped, false);

  const stalled = new Updates({
    current: '2.4.0', platform: 'win', getSettings: () => savedSettings, timeoutMs: 10,
    fetch: (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('request timed out')), { once: true })),
  });
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    await stalled.check(true);
    assert.strictEqual(stalled.status.checking, false);
    assert.match(stalled.status.error, /timed out/);
  } finally { clearTimeout(keepAlive); }

  // The fork's update source, answered synthetically: alexfoxtm/TwinDesk and its v-prefixed
  // build tags. Every fork build is published as a prerelease, so the check reads the recent
  // releases and takes the highest canonical build above the installed one.
  const forkSettings = () => ({ updates: { auto: true, notified: '', skipped: '' } });
  const forkDmg = 'TwinDesk-3.3.4-arm64.dmg';
  const forkAsset = (tag) => [{ name: forkDmg, browser_download_url: `https://github.com/alexfoxtm/TwinDesk/releases/download/${tag}/${forkDmg}`, size: 1 }];
  const forkRelease = (tag, extra = {}) => ({ tag_name: tag, prerelease: true, draft: false, assets: forkAsset(tag), ...extra });
  const forkUpdate = (releases, current = '3.3.4-172') => {
    const requests = [];
    const f = new Updates({
      current, platform: 'mac', arch: 'arm64', repo: 'alexfoxtm/TwinDesk',
      getSettings: forkSettings, save: () => {}, notify: () => {},
      fetch: async (url) => {
        requests.push(url);
        return { ok: true, status: 200, json: async () => releases };
      },
    });
    // The upstream endpoint stays Latest even on this object; the Mac fork check reads the list.
    assert.strictEqual(f.api, 'https://api.github.com/repos/alexfoxtm/TwinDesk/releases/latest');
    assert.strictEqual(f.forkApi, 'https://api.github.com/repos/alexfoxtm/TwinDesk/releases?per_page=30');
    assert.strictEqual(f.releasesPage, 'https://github.com/alexfoxtm/TwinDesk/releases');
    return { f, requests };
  };

  // The newest canonical build wins, prerelease or not. A draft, a lower build and a tag that is
  // not a strict fork build are skipped even when their tag sorts higher as text.
  {
    const { f, requests } = forkUpdate([
      forkRelease('v3.3.4-186'),
      forkRelease('v3.3.4-185', { prerelease: false }),
      forkRelease('v3.3.4-9999', { draft: true }),
      forkRelease('v3.3.4'),
      forkRelease('v3.3.4-0173'),
      forkRelease('v3.3.4-10000'),
      forkRelease('3.3.4-5000'),
      forkRelease('v3.3.5-173\n'),
      forkRelease('v3.3.4-171'),
    ]);
    await f.check(true);
    assert.strictEqual(f.status.latest, '3.3.4-186');
    assert.strictEqual(f.status.available, true);
    assert.strictEqual(f.status.download && f.status.download.url,
      `https://github.com/alexfoxtm/TwinDesk/releases/download/v3.3.4-186/${forkDmg}`);
    assert.strictEqual(requests.length, 1);
    assert(requests[0].startsWith('https://api.github.com/repos/alexfoxtm/TwinDesk/releases?per_page=30&'), requests[0]);
  }

  // The installed side carries the fork build too, so an older build is not offered over it:
  // installed 3.3.4-172 sees 3.3.4-171 (not offered), 3.3.4-172 (not offered), 3.3.4-173 (offered),
  // 3.3.5-1 (not offered: the global build decides, 1 is not above 172) and 3.3.3-500 (offered: the
  // build is global, 500 is above 172, even though the marketing string is lower).
  assert.strictEqual(installedVersion('3.3.4', '172'), '3.3.4-172');
  assert.strictEqual(installedVersion('3.3.4', 172), '3.3.4-172');
  for (const noBuild of ['', '0', undefined, null, 'x']) assert.strictEqual(installedVersion('3.3.4', noBuild), '3.3.4', String(noBuild));
  for (const [tag, available] of [
    ['v3.3.4-171', false], ['v3.3.4-172', false], ['v3.3.5-172', false],
    ['v3.3.4-173', true], ['v3.3.5-1', false], ['v3.3.3-500', true],
    ['v3.3.5', false], ['v3.3.5-0', false], ['v3.3.5-0173', false], ['v3.3.5-10000', false],
    ['v3.3.5-999999999999999', false], ['v9999999999.3.5-173', false],
    ['v3.3.5-173\n', false], ['3.3.5-173', false],
  ]) {
    const { f } = forkUpdate([forkRelease(tag)]);
    await f.check(true);
    assert.strictEqual(f.status.available, available, `installed 3.3.4-172 sees ${tag}`);
    assert.strictEqual(f.status.latest, available ? tag.slice(1) : null, `installed 3.3.4-172 sees ${tag}`);
    assert.strictEqual(!!f.status.download, available, `installed 3.3.4-172 sees ${tag}`);
  }
  // A marketing version without a known installed build is not sufficient to offer an update.
  for (const current of ['3.3.4', '3.3.4-0']) {
    const { f } = forkUpdate([forkRelease('v3.3.4-173')], current);
    await f.check(true);
    assert.strictEqual(f.status.available, false, current);
    assert.strictEqual(f.status.latest, null, current);
    assert.match(f.status.error, /Couldn’t verify/, current);
  }

  // The release's file must be on the fork's own download path for that exact tag: another tag,
  // another repository or another host is ignored rather than offered.
  const assetFrom = (url) => [{ name: forkDmg, browser_download_url: url, size: 1 }];
  const assetCases = [
    [`https://github.com/alexfoxtm/TwinDesk/releases/download/v3.3.4-173/${forkDmg}`, true],
    [`https://github.com/alexfoxtm/TwinDesk/releases/download/v3.3.4-171/${forkDmg}`, false],
    [`https://github.com/InukaAsith/TwinDesk/releases/download/v3.3.4-173/${forkDmg}`, false],
    [`https://example.invalid/alexfoxtm/TwinDesk/releases/download/v3.3.4-173/${forkDmg}`, false],
  ];
  for (const [url, kept] of assetCases) {
    const { f } = forkUpdate([forkRelease('v3.3.4-173', { assets: assetFrom(url) })]);
    await f.check(true);
    assert.strictEqual(!!f.status.download, kept, url);
  }
  // A release page that is not the fork's releases is not opened; the fork's own page is used.
  {
    const { f } = forkUpdate([forkRelease('v3.3.4-173', { html_url: 'https://example.invalid/release' })]);
    await f.check(true);
    assert.strictEqual(f.status.releaseUrl, f.releasesPage);
  }

  // Only the Mac fork gets the strict comparable-build rule. Without a comparable installed
  // build nothing is offered, but Open still reaches the releases page rather than a bad URL.
  {
    const { f } = forkUpdate([forkRelease('v3.3.4-173', { html_url: 'https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-173' })], '3.3.4');
    const opened = [];
    f.openUrl = (url) => opened.push(url);
    await f.check(true);
    assert.strictEqual(f.status.download, null);
    assert.strictEqual(f.status.promptUpdate, false);
    f.open();
    assert.deepStrictEqual(opened, [f.releasesPage]);
  }
  for (const [platform, repo] of [['mac', 'InukaAsith/TwinDesk'], ['win', 'alexfoxtm/TwinDesk'], ['linux', 'alexfoxtm/TwinDesk']]) {
    const requests = [];
    const f = new Updates({ current: '3.3.4', platform, repo, getSettings: forkSettings, selfUpdate: null,
      fetch: async (url) => { requests.push(url); return { ok: true, status: 200, json: async () => ({ tag_name: 'v3.3.5' }) }; } });
    assert.strictEqual(f.api, `https://api.github.com/repos/${repo}/releases/latest`);
    await f.check(true);
    assert.strictEqual(f.status.available, true, `${platform} ${repo}`);
    assert(requests[0].startsWith(`https://api.github.com/repos/${repo}/releases/latest?`), requests[0]);
  }

  // Another repository's tag spelling, and a short answer, are ignored rather than taken as an update.
  for (const answer of [{ tag_name: 'duodesk-v3.3.4-172' }, {}]) {
    const ignored = new Updates({
      current: '3.3.4-172', platform: 'mac', repo: 'alexfoxtm/TwinDesk',
      getSettings: forkSettings,
      fetch: async () => ({ ok: true, status: 200, json: async () => answer }),
    });
    await ignored.check(true);
    assert.strictEqual(ignored.status.available, false, JSON.stringify(answer));
    assert.strictEqual(ignored.status.latest, null, JSON.stringify(answer));
    assert.strictEqual(ignored.status.error, '', JSON.stringify(answer));
  }
  // A releases list of tags that are not fork builds is ignored too, without an error.
  {
    const { f } = forkUpdate([forkRelease('duodesk-v3.3.4-172'), forkRelease('v3.3.4-beta.1')]);
    await f.check(true);
    assert.strictEqual(f.status.available, false);
    assert.strictEqual(f.status.latest, null);
    assert.strictEqual(f.status.error, '');
  }

  // Moved from mac/test/updates-fork-build.js when the build-precedence fix landed.
  for (const [a, b, want, why] of [
    ['3.3.5-1', '3.3.4-172', -1, 'a lower global build is not an update despite higher marketing'],
    ['3.3.4-173', '3.3.4-172', 1, 'the next build is an update'],
    ['3.3.5-1', '3.3.4-168', -1, 'build 1 is not above 168'],
    ['3.3.5', '3.3.4-172', 1, 'an upstream release without a fork build still compares by semver'],
    ['3.3.4', '3.3.4-172', -1, 'the same marketing version without a build is not above the fork build'],
    ['3.3.4-172', '3.3.4-172', 0, 'the same is not newer'],
  ]) {
    assert.equal(Math.sign(compare(a, b)), want, `${a} over ${b}: ${why}`);
  }

  console.log('updates: ok');
})();

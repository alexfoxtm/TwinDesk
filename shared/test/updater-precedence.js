// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac fork updater's precedence across both gates, over synthetic fixtures: an offer needs a
// strictly higher fork build (gate 1, shared/updates.js), and an install needs the release tag's
// marketing version to match exactly and its build to be no higher than the staged bundle
// (gate 2, shared/selfupdate.js). Installed 3.3.4-172 throughout. No network, download, disk
// image or signature: the release answer and the Info.plists are fixtures.
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const { Updates, compare } = require('../updates.js');
const { bundleVersions, releaseMismatch } = require('../selfupdate.js');

const DMG = 'TwinDesk-3.3.4-arm64.dmg';

// Gate 1: the production check, answered synthetically for one tag. The fork repo is what makes
// this Mac's strict comparable-build rule apply; current is the installed side, build included.
function updater(tag, current = '3.3.4-172') {
  const settings = { updates: { auto: true, notified: '', skipped: '' } };
  const self = { kind: 'mac', fits: (d) => /\.dmg$/i.test(d.name), markStarted: () => {} };
  return new Updates({
    current, platform: 'mac', arch: 'arm64', repo: 'alexfoxtm/TwinDesk',
    getSettings: () => settings, save: () => {}, notify: () => {}, selfUpdate: self,
    fetch: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        tag_name: `v${tag}`,
        assets: [{
          name: DMG,
          size: 1,
          browser_download_url: `https://github.com/alexfoxtm/TwinDesk/releases/download/v${tag}/${DMG}`,
        }],
      }),
    }),
  });
}

// Gate 2: the version half of _macCheck over a staged bundle tree. The real plist reader is the
// Mac's plutil; this one reads the fixture's JSON plists, so the comparison itself is what runs.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-precedence-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const app = path.join(root, 'TwinDesk.app');

function stage(name, short, build) {
  const dir = name === 'TwinDesk' ? app : path.join(app, 'Contents', 'PlugIns', `${name}.appex`);
  fs.mkdirSync(path.join(dir, 'Contents'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Contents', 'Info.plist'),
    JSON.stringify({ CFBundleShortVersionString: short, CFBundleVersion: build }));
}

const read = async (plist, key) => JSON.parse(fs.readFileSync(plist, 'utf8'))[key] || '';

// What an install of this tag would refuse first, '' when every bundle matches.
async function installVerdict(tag) {
  for (const bundle of await bundleVersions(app, read)) {
    const why = releaseMismatch(tag, bundle);
    if (why) return `${bundle.name} ${why}`;
  }
  return '';
}

test('a newer build is offered and its release passes the install version gate', async () => {
  const u = updater('3.3.4-173');
  await u.check(true);
  assert.strictEqual(u.status.available, true, 'build 173 is above the installed 172');
  assert.strictEqual(u.status.latest, '3.3.4-173');
  assert(u.status.download, 'the release’s own dmg is the download');
  assert.strictEqual(u._installable(), true, 'gate 1’s offer is one gate 2 can install');

  stage('TwinDesk', '3.3.4', '173');
  stage('Share', '3.3.4', '173');
  assert.strictEqual(await installVerdict('3.3.4-173'), '',
    'the tag’s marketing version and build match the app and its extension');
});

test('a higher marketing version with a lower build is refused: the build decides first', async () => {
  // This pins what the code does today, not what it should do: the fork build counter is assumed
  // global and monotonic, so 3.3.5-1 loses to the installed 3.3.4-172. Lane F’s analysis
  // (t3-updater-analysis.md) flags that a reset or branched counter would silently hide newer
  // code. Change the comparison before changing this expectation; do not read it as approval.
  assert.strictEqual(compare('3.3.5-1', '3.3.4-172'), -1,
    'the build is compared before the marketing version');
  const u = updater('3.3.5-1');
  await u.check(true);
  assert.strictEqual(u.status.available, false, '3.3.5-1 is not offered over 3.3.4-172');
  assert.strictEqual(u.status.download, null, 'a refused tag offers no download');
  assert.strictEqual(u._installable(), false, 'and nothing is installed');
});

test('a marketing mismatch is refused at the install gate even with the tag’s build', async () => {
  stage('TwinDesk', '3.3.5', '173');
  stage('Share', '3.3.5', '173');
  assert.match(await installVerdict('3.3.4-173'), /TwinDesk has version 3\.3\.5, not 3\.3\.4/,
    'the marketing version must match the tag exactly');
});

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/selfupdate.js: a Mac update is the release tag's marketing version and build, compared
// separately with CFBundleShortVersionString and CFBundleVersion of the app and each bundle
// (extensions and system extensions), never the whole tag against the marketing field alone.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { bundleVersions, releaseMismatch } = require('../selfupdate.js');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'selfupdate-mac-version-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const app = path.join(root, 'TwinDesk Fork.app');

// A bundle with both fields, or without a build when it is null (an older or foreign bundle).
function write(name, short, build) {
  const dir = name === 'TwinDesk' ? app : path.join(app, 'Contents', 'PlugIns', `${name}.appex`);
  fs.mkdirSync(path.join(dir, 'Contents'), { recursive: true });
  const info = { CFBundleShortVersionString: short };
  if (build !== null) info.CFBundleVersion = build;
  fs.writeFileSync(path.join(dir, 'Contents', 'Info.plist'), JSON.stringify(info));
}
// The fixture's plist reader. The real one is the Mac's plutil, which needs a signed app to test.
const read = async (plist, key) => JSON.parse(fs.readFileSync(plist, 'utf8'))[key] || '';
// What an update of this tag would refuse first, '' when every bundle matches. As in _macCheck,
// no tag checks nothing (a debug install does not name a release).
async function verdict(tag) {
  if (!tag) return '';
  for (const bundle of await bundleVersions(app, read)) {
    const why = releaseMismatch(tag, bundle);
    if (why) return `${bundle.name} ${why}`;
  }
  return '';
}

(async () => {
  write('TwinDesk', '3.3.4', '173');
  write('Share', '3.3.4', '173');
  write('Broadcast', '3.3.4', '173');
  assert.deepStrictEqual((await bundleVersions(app, read)).map((b) => b.name), ['TwinDesk', 'Broadcast', 'Share'],
    'the app and both extensions are checked');

  assert.strictEqual(await verdict('3.3.4-173'), '', 'the tag’s own marketing version and build');
  assert.strictEqual(await verdict('v3.3.4-173'), '', 'the v form is the same tag');
  assert.strictEqual(await verdict('3.3.4'), '', 'a marketing-only release leaves the build alone');
  assert.strictEqual(await verdict(''), '', 'no tag (a debug install) checks nothing');
  assert.strictEqual(await verdict('3.3.4-172'), 'TwinDesk has build 173, not 172',
    'a higher bundle build is another release, not this one');
  assert.strictEqual(await verdict('3.3.4-174'), 'TwinDesk has build 173, not 174',
    'the same marketing version with a lower build is refused');
  assert.strictEqual(await verdict('3.3.5-173'), 'TwinDesk has version 3.3.4, not 3.3.5',
    'a different marketing version is refused');
  assert.strictEqual(await verdict('3.3.4-beta.1'), 'TwinDesk has version 3.3.4, not 3.3.4-beta.1',
    'a pre-release tag is still compared whole, as before');

  // A build is exact and canonically spelled: no leading zero, and 1..9999.
  write('TwinDesk', '3.3.4', '0173');
  assert.strictEqual(await verdict('3.3.4-173'), 'TwinDesk has build 0173, not 173',
    'a leading-zero build is not the tag’s build');
  write('TwinDesk', '3.3.4', '10000');
  assert.strictEqual(await verdict('3.3.4-173'), 'TwinDesk has build 10000, not 173',
    'a build above 9999 is out of range');
  assert.strictEqual(await verdict('3.3.4-10000'), 'TwinDesk cannot match the release build 10000, outside 1..9999',
    'a release tag above 9999 can never match');
  write('TwinDesk', '3.3.4', '173');

  // Each extension is held to the same two fields, not only the app.
  write('Share', '3.3.4', '172');
  assert.strictEqual(await verdict('3.3.4-173'), 'Share has build 172, not 173');
  write('Share', '3.3.4', '173');
  write('Broadcast', '3.3.5', '173');
  assert.strictEqual(await verdict('3.3.4-173'), 'Broadcast has version 3.3.5, not 3.3.4');
  write('Broadcast', '3.3.4', null);
  assert.strictEqual(await verdict('3.3.4-173'), 'Broadcast has build none, not 173',
    'a tag that names a build needs the extension’s build too');
  assert.strictEqual(await verdict('3.3.4'), '', 'without a build in the tag, a missing build is fine');
  // A tag without a build never reads CFBundleVersion at all: an absent key is not a refusal.
  const noBuild = async (plist, key) => {
    if (key === 'CFBundleVersion') throw new Error('CFBundleVersion must not be read without a build in the tag');
    return JSON.parse(fs.readFileSync(plist, 'utf8'))[key] || '';
  };
  assert.deepStrictEqual((await bundleVersions(app, noBuild, { build: false })).map((b) => b.build), [null, null, null],
    'build: false reads only the marketing field');
  write('TwinDesk', '3.3.4', '172');
  assert.strictEqual(await verdict('3.3.4-173'), 'TwinDesk has build 172, not 173');
  console.log('selfupdate-mac-version: ok');
})().catch((e) => { console.error(e); process.exit(1); });

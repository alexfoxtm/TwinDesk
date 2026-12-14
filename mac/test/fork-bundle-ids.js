// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
// Every platform's bundle/package id, read from the file that defines it, pinned to the fork.
// An id that drifts back to upstream lets an extension, a shortcut or a download link reach
// the original app. Static source scan only: no build, no signing, no device, no install.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// TWINDESK_ROOT points this scan at a mutated copy of the same files (the receipt's mutant run).
const root = process.env.TWINDESK_ROOT ? path.resolve(process.env.TWINDESK_ROOT) : path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const FORK = 'io.github.alexfoxtm.twindesk';

// The ids the fork replaces. com.twindesk.tv is deliberately absent: the TV app was born in
// the fork under that name (there is no upstream TV app), so it is pinned on its own below.
const UPSTREAM_IDS = [
  'org.macshare.mac',
  'com.twindesk.android',
  'com.twindesk.ios',
  'com.github.Electron',
];

function isUpstream(id) {
  return UPSTREAM_IDS.some((up) => id === up || id.startsWith(up + '.'));
}

function capture(source, re, where) {
  const m = re.exec(source);
  assert.ok(m, `${where}: ${re} not found`);
  return m[1];
}

// An id under the fork's namespace, and never an upstream one.
function pinFork(id, where) {
  assert.ok(id === FORK || id.startsWith(FORK + '.'), `${where}: ${id} is not under ${FORK}`);
  assert.equal(isUpstream(id), false, `${where}: ${id} claims an upstream identity`);
  return id;
}

function pinNotUpstream(id, where) {
  assert.equal(isUpstream(id), false, `${where}: ${id} claims an upstream identity`);
  return id;
}

function mac() {
  const build = read('mac/build-app.sh');
  // electron-packager writes these into CFBundleIdentifier of the app and its helpers.
  assert.equal(pinFork(capture(build, /--app-bundle-id=(\S+)/, 'Mac app'), 'Mac app'), FORK);
  assert.equal(pinFork(capture(build, /--helper-bundle-id=(\S+)/, 'Mac helper'), 'Mac helper'), FORK + '.helper');

  // The extension plists written into the bundle: Share (appex) and Camera (system extension).
  const plistIds = [...build.matchAll(/<key>CFBundleIdentifier<\/key><string>([^<]+)<\/string>/g)].map((m) => m[1]);
  assert.deepEqual(plistIds.sort(), [FORK + '.camera', FORK + '.share'].sort(), 'Mac build-app.sh extension ids');
  plistIds.forEach((id) => pinFork(id, 'Mac extension'));

  // Every explicit codesign identifier (mac/build-app.sh passes -i) is the fork app itself.
  const signed = [...build.matchAll(/codesign[^\n]*?-i\s+(\S+)/g)].map((m) => m[1]);
  assert.ok(signed.length >= 3, `Mac codesign identifiers: expected at least 3, found ${signed.length}`);
  signed.forEach((id) => assert.equal(pinFork(id, 'Mac codesign identifier'), FORK));
  assert.doesNotMatch(build, /org\.macshare\.mac/, 'Mac build script still claims the upstream bundle');

  // The two native helper plists.
  const helperIds = [
    capture(read('mac-helper/Sources/macshare-helper/Info.plist'), /<key>CFBundleIdentifier<\/key><string>([^<]+)<\/string>/, 'native helper'),
    capture(read('mac-helper/Sources/macshare-calls/Info.plist'), /<key>CFBundleIdentifier<\/key><string>([^<]+)<\/string>/, 'calls helper'),
  ];
  assert.deepEqual(helperIds.sort(), [FORK + '.calls', FORK + '.native-helper'].sort(), 'Mac helper plist ids');
  helperIds.forEach((id) => pinFork(id, 'Mac helper'));
}

function android() {
  const phone = read('android/app/build.gradle.kts');
  const phoneId = pinFork(capture(phone, /applicationId = "([^"]+)"/, 'Android phone'), 'Android phone');
  assert.equal(phoneId, FORK + '.android');

  // The launcher shortcut and the Mac's ADB bridge name the same package.
  assert.equal(pinFork(capture(read('android/app/src/main/res/xml/shortcuts.xml'), /targetPackage="([^"]+)"/, 'Android shortcut'), 'Android shortcut'), phoneId);
  assert.equal(pinFork(capture(read('mac/phone-bridge.js'), /APP_ID = '([^']+)'/, 'Mac phone bridge'), 'Mac phone bridge'), phoneId);

  // The TV app's package: the one surface outside the fork namespace. Pin it exactly (a
  // rename is a product change, not a silent one) and keep it off the phone's id.
  const tv = read('android-tv/app/build.gradle.kts');
  const tvId = capture(tv, /applicationId = "([^"]+)"/, 'Android TV');
  assert.equal(tvId, 'com.twindesk.tv', 'Android TV package id changed; it is the fork\'s own but not under the fork namespace');
  assert.equal(pinNotUpstream(tvId, 'Android TV'), tvId);
  assert.notEqual(tvId, phoneId, 'Android TV and the phone app must not share an id space');
  // No package attribute in the TV manifest: the Gradle applicationId is the APK id.
  assert.doesNotMatch(read('android-tv/app/src/main/AndroidManifest.xml'), /\bpackage=/, 'Android TV manifest overrides the package');
}

function ios() {
  const project = read('ios/project.yml');
  assert.equal(pinFork(capture(project, /bundleIdPrefix: (\S+)/, 'iOS prefix'), 'iOS prefix'), FORK);
  const projectIds = [...project.matchAll(/PRODUCT_BUNDLE_IDENTIFIER: (\S+)/g)].map((m) => m[1]).sort();
  assert.deepEqual(projectIds, [FORK + '.ios', FORK + '.ios.broadcast', FORK + '.ios.share'].sort(), 'iOS project ids');
  projectIds.forEach((id) => pinFork(id, 'iOS project'));

  // build.sh checks the built app and both extensions by the same ids.
  const built = [...read('ios/build.sh').matchAll(/\b(io\.github\.alexfoxtm\.twindesk\.ios[.\w-]*)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(built)].sort(), projectIds, 'iOS build.sh ids');
}

function web() {
  const app = read('web/app.js');
  const fork = 'https://github.com/alexfoxtm/TwinDesk';
  // The links the web app hands out: the cached IPA, the release API, the downloads page and
  // the About rows. Each is the fork's, so a revert to upstream is caught.
  const refs = [
    `startsWith('${fork}/')`,
    `'https://api.github.com/repos/alexfoxtm/TwinDesk/releases?per_page=15'`,
    `const R = '${fork}/releases'`,
    `href: '${fork}/releases/latest'`,
    `href: '${fork}/releases'`,
    `go('${fork}')`,
    `go('${fork}/issues')`,
  ];
  for (const ref of refs) assert.ok(app.includes(ref), `web/app.js lost its fork origin: ${ref}`);

  // A licence credit still points at upstream's LICENSE (GPL attribution, not an origin).
  // Anything else naming upstream in this file is a link the fork should not hand out.
  for (const line of app.split('\n')) {
    if (/github\.com\/InukaAsith/.test(line)) assert.match(line, /\/blob\/\S*LICENSE/, `web/app.js links upstream outside the licence credit: ${line.trim()}`);
  }
  assert.doesNotMatch(read('web/index.html'), /macshare|InukaAsith|org\.macshare/, 'web page names upstream');
}

// The pin rejects upstream even when the surrounding file is the fork's. The receipt also
// runs the whole scan over a mutated copy, which is the end-to-end proof.
function mutant() {
  assert.equal(isUpstream('org.macshare.mac.android'), true);
  assert.equal(isUpstream('com.twindesk.android'), true);
  assert.equal(isUpstream('com.twindesk.ios.share'), true);
  assert.equal(isUpstream('com.twindesk.tv'), false, 'the TV app is the fork\'s own');
  assert.throws(() => pinFork('org.macshare.mac.android', 'mutant'), /not under|upstream/);
}

mac();
android();
ios();
web();
mutant();
console.log('fork-bundle-ids: ok');

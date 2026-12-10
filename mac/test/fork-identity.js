// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
// The fork's macOS and Android identities must not be upstream's, or an extension can register
// against the upstream app. This does not read or change TCC, Keychain, or an installed app.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const forkScheme = require('../../shared/test/fork-scheme.js');

const root = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const append = (source, text) => `${source}\n${text}`;
function replaceOnce(source, from, to) {
  assert.ok(source.includes(from), `fixture text missing: ${from}`);
  return source.replace(from, to);
}

const UPSTREAM_BUNDLE = /org\.macshare\.mac(?:\.|$)/;
const UPSTREAM_SCHEME = /setAsDefaultProtocolClient\('macshare'\)|<string>macshare<\/string>|c\.scheme = "macshare"|URL\(string: "macshare:|android:scheme="macshare"/;

function claimsUpstream(source) {
  return UPSTREAM_BUNDLE.test(source) || UPSTREAM_SCHEME.test(source);
}

const files = {
  'mac/build-app.sh': read('mac/build-app.sh'),
  'mac/main.js': read('mac/main.js'),
  'mac/mesh/main.js': read('mac/mesh/main.js'),
  'mac/login.js': read('mac/login.js'),
  'mac/vcam.js': read('mac/vcam.js'),
  'mac/dockstub.js': read('mac/dockstub.js'),
  'mac/phone-bridge.js': read('mac/phone-bridge.js'),
  'mac/wired.js': read('mac/wired.js'),
  'mac-helper/Sources/macshare-helper/Info.plist': read('mac-helper/Sources/macshare-helper/Info.plist'),
  'mac-helper/Sources/macshare-calls/Info.plist': read('mac-helper/Sources/macshare-calls/Info.plist'),
  'mac-helper/Sources/macshare-share/ShareViewController.swift': read('mac-helper/Sources/macshare-share/ShareViewController.swift'),
  'mac-helper/Sources/macshare-dockstub/main.swift': read('mac-helper/Sources/macshare-dockstub/main.swift'),
  'mac-helper/Sources/twindesk-vcam/main.swift': read('mac-helper/Sources/twindesk-vcam/main.swift'),
  'android/app/build.gradle.kts': read('android/app/build.gradle.kts'),
  'android/app/src/main/res/xml/shortcuts.xml': read('android/app/src/main/res/xml/shortcuts.xml'),
  'windows/main.js': read('windows/main.js'),
  'windows/mesh/main.js': read('windows/mesh/main.js'),
  'linux/main.js': read('linux/main.js'),
  'ios/TwinDesk/Info.plist': read('ios/TwinDesk/Info.plist'),
  'android/app/src/main/AndroidManifest.xml': read('android/app/src/main/AndroidManifest.xml'),
};

function main() {
  const build = files['mac/build-app.sh'];
  assert.match(build, /Set :CFBundleDisplayName TwinDesk Fork/);
  assert.doesNotMatch(build, /Set :CFBundleName TwinDesk Fork/, 'Electron locates helper apps using CFBundleName');
  assert.match(build, /--app-bundle-id=io\.github\.alexfoxtm\.twindesk /);
  assert.match(build, /--helper-bundle-id=io\.github\.alexfoxtm\.twindesk\.helper /);
  assert.match(build, /<string>io\.github\.alexfoxtm\.twindesk\.share<\/string>/);
  assert.match(build, /<string>io\.github\.alexfoxtm\.twindesk\.camera<\/string>/);
  assert.match(build, /<string>alexfoxtm-twindesk<\/string>/);
  assert.doesNotMatch(build, /<string>macshare<\/string>/);
  assert.match(files['mac/main.js'], /app\.setPath\('userData', require\('\.\/store'\)\.profilePath\(app\.getPath\('appData'\)\)\)/);
  const store = fs.readFileSync(path.join(root, 'mac/store.js'), 'utf8');
  assert.match(store, /profileName = 'io\.github\.alexfoxtm\.twindesk'/);
  assert.match(files['mac/main.js'], /setAsDefaultProtocolClient\('alexfoxtm-twindesk'\)/);
  assert.match(files['mac/mesh/main.js'], /setAsDefaultProtocolClient\('alexfoxtm-twindesk'\)/);
  assert.match(files['mac/login.js'], /LABEL = 'io\.github\.alexfoxtm\.twindesk'/);
  assert.match(files['mac/vcam.js'], /io\.github\.alexfoxtm\.twindesk\.camera\.systemextension/);
  assert.match(files['mac-helper/Sources/macshare-helper/Info.plist'], /io\.github\.alexfoxtm\.twindesk\.native-helper/);
  assert.match(files['mac-helper/Sources/macshare-calls/Info.plist'], /io\.github\.alexfoxtm\.twindesk\.calls/);
  assert.match(files['mac-helper/Sources/twindesk-vcam/main.swift'], /extensionID = "io\.github\.alexfoxtm\.twindesk\.camera"/);
  assert.match(files['mac-helper/Sources/macshare-share/ShareViewController.swift'], /c\.scheme = "alexfoxtm-twindesk"/);
  assert.match(files['mac-helper/Sources/macshare-dockstub/main.swift'], /alexfoxtm-twindesk:\/\/pc-app\//);
  assert.match(files['mac/dockstub.js'], /io\.github\.alexfoxtm\.twindesk\.pcapp\./);
  assert.match(files['mac/phone-bridge.js'], /APP_ID = 'io\.github\.alexfoxtm\.twindesk\.android'/);
  assert.match(files['mac/phone-bridge.js'], /\$\{APP_ID\}\/\$\{APP_CLASS\}\.MainActivity/);
  assert.match(files['mac/wired.js'], /\$\{APP_ID\}\/\$\{APP_CLASS\}\.WiredReceiver/);
  assert.match(files['android/app/build.gradle.kts'], /applicationId = "io\.github\.alexfoxtm\.twindesk\.android"/);
  assert.match(files['android/app/build.gradle.kts'], /namespace = "com\.twindesk\.android"/);
  assert.match(files['android/app/src/main/res/xml/shortcuts.xml'], /targetPackage="io\.github\.alexfoxtm\.twindesk\.android"/);
  assert.match(files['android/app/src/main/res/xml/shortcuts.xml'], /targetClass="com\.twindesk\.android\.AdbActivity"/);
  for (const [name, source] of Object.entries(files)) {
    assert.equal(claimsUpstream(source), false, `${name} still claims an upstream identity`);
  }
}

function failure() {
  const appex = '<key>CFBundleIdentifier</key><string>org.macshare.mac.share</string>';
  const scheme = "app.setAsDefaultProtocolClient('macshare');";
  assert.equal(claimsUpstream(appex), true);
  assert.equal(claimsUpstream(scheme), true);
  assert.equal(claimsUpstream('<string>macshare</string>'), true, 'the iOS URL types string');
  assert.equal(claimsUpstream('<data android:scheme="macshare" />'), true, 'the Android intent filter');
  assert.equal(claimsUpstream("'org.macshare.windows'"), false, 'the Windows app id registers no scheme');
  assert.equal(claimsUpstream('<string>io.github.alexfoxtm.twindesk.share</string>'), false);
  assert.throws(() => {
    if (claimsUpstream(appex)) throw new Error('upstream share extension id');
  }, /upstream share extension id/);
}

// The five non-Mac files are read above for the Mac identity too, but a one-line regex cannot tell a
// scheme position from the same text elsewhere. The shared scan parses those positions, so its
// answer is the one that counts here: each file passes, and the spellings it rejects are rejected.
function sharedScan() {
  const scan = forkScheme.check;
  const five = [
    'windows/main.js',
    'windows/mesh/main.js',
    'linux/main.js',
    'ios/TwinDesk/Info.plist',
    'android/app/src/main/AndroidManifest.xml',
  ];
  for (const name of five) {
    assert.deepEqual(scan(name, files[name]), [], `${name} does not pass the shared scheme scan`);
  }

  const windows = files['windows/main.js'];
  const manifest = files['android/app/src/main/AndroidManifest.xml'];
  const plist = files['ios/TwinDesk/Info.plist'];

  // org.macshare.windows is the notification app id, not a scheme, so it passes ...
  assert.deepEqual(scan('windows/main.js', append(windows, "const AUMID_FIXTURE = 'org.macshare.windows';")), []);
  // ... but the same string as a scheme argument fails.
  assert.notDeepEqual(scan('windows/main.js', append(windows, "app.setAsDefaultProtocolClient('org.macshare.windows');")), []);

  // A single-quoted android:scheme registers a scheme just as a double-quoted one does.
  const singleQuoted = replaceOnce(manifest, 'android:scheme="twindesk"', "android:scheme='macshare'");
  assert.notDeepEqual(scan('android/app/src/main/AndroidManifest.xml', singleQuoted), [], 'single-quoted android:scheme');

  // A plist string split across lines is the same string to the parser.
  const split = replaceOnce(plist, '<string>twindesk</string>', '<string>\n\t\t\t\tmacshare\n\t\t\t</string>');
  assert.notDeepEqual(scan('ios/TwinDesk/Info.plist', split), [], 'plist string split across lines');

  // A scheme is compared in one case, so another case is not the fork's.
  const mixedCase = replaceOnce(manifest, 'android:scheme="twindesk"', 'android:scheme="MacShare"');
  assert.notDeepEqual(scan('android/app/src/main/AndroidManifest.xml', mixedCase), [], 'a different case');

  // A file that stops registering the fork scheme fails, even with no macshare in it.
  const removed = replaceOnce(plist, '<string>twindesk</string>', '');
  assert.notDeepEqual(scan('ios/TwinDesk/Info.plist', removed), [], 'stops registering twindesk');
}

main();
sharedScan();
failure();
console.log('fork-identity: ok');

// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
// The fork registers alexfoxtm-twindesk:// and leaves upstream macshare:// unregistered. This reads the
// Windows, Linux, iOS and Android registration points and fails if any of them claims macshare.
// mac/test/fork-identity.js covers the Mac; this file is the hosted copy for the other platforms.
// Run with: node shared/test/fork-scheme.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');

// The forms in mac/test/fork-identity.js UPSTREAM_SCHEME, plus the Android manifest intent filter.
const UPSTREAM_SCHEME = /setAsDefaultProtocolClient\(\s*['"]macshare['"]|<string>macshare<\/string>|\.scheme\s*=\s*"macshare"|URL\(string:\s*"macshare:|android:scheme\s*=\s*"macshare"/;

function hits(source) {
  return source.split('\n').map((line, i) => ({ line: i + 1, text: line.trim() })).filter((l) => UPSTREAM_SCHEME.test(l.text));
}

for (const s of [
  "setAsDefaultProtocolClient('macshare')",
  '<string>macshare</string>',
  'android:scheme="macshare"',
  'c.scheme = "macshare"',
  'URL(string: "macshare:',
]) assert.strictEqual(hits(s).length, 1, `detector misses: ${s}`);

// Windows notification app ids carry the upstream name but register no URL scheme.
for (const s of ["'org.macshare.windows'", "appId: 'org.macshare.windows.rezume'"]) {
  assert.strictEqual(hits(s).length, 0, `detector flags an app id: ${s}`);
}

for (const rel of [
  'windows/main.js',
  'windows/mesh/main.js',
  'linux/main.js',
  'ios/TwinDesk/Info.plist',
  'android/app/src/main/AndroidManifest.xml',
]) {
  const source = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  assert.ok(source.length > 0, `${rel} is empty`);
  const found = hits(source);
  assert.deepStrictEqual(found, [], `${rel} registers the upstream macshare scheme: ${found.map((h) => `${rel}:${h.line} ${h.text}`).join('; ')}`);
}

console.log('fork-scheme: ok');

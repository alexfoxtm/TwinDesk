// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Android 17 grants LAN access through INTERNET for apps targeting SDK 36 or lower.
// An explicit ACCESS_LOCAL_NETWORK declaration defeats that compatibility grant.
// Run with: node shared/test/android-lnp.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.join(__dirname, '..', '..');
for (const [name, directory] of [['TwinDesk Phone', 'android'], ['TwinDesk TV', 'android-tv']]) {
  test(`${name} manifest respects the Android 17 LAN permission contract`, () => {
    const app = path.join(root, directory, 'app');
    const gradle = fs.readFileSync(path.join(app, 'build.gradle.kts'), 'utf8');
    const target = Number(gradle.match(/^\s*targetSdk\s*=\s*(\d+)/m)?.[1]);
    assert.ok(target > 0, `${name}: targetSdk not found`);
    if (target >= 37) return;

    const manifest = fs.readFileSync(path.join(app, 'src', 'main', 'AndroidManifest.xml'), 'utf8')
      .replace(/<!--[\s\S]*?-->/g, '');
    assert.match(manifest, /<uses-permission\s+[^>]*\bandroid:name\s*=\s*["']android\.permission\.INTERNET["']/,
      `${name}: INTERNET is required for the Android 17 compatibility grant`);
    assert.ok(!manifest.includes('android.permission.ACCESS_LOCAL_NETWORK'),
      `${name}: targets SDK ${target} and must rely on INTERNET for LAN access`);
  });
}

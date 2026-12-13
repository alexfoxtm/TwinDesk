// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/build-app.sh embeds an explicitly named IPA only after verifying it: the tool is given the
// pinned FORK_BUILD (--expect-build), and it refuses an IPA whose app or extensions carry another
// build. A synthetic IPA (plutil + zip) and a source assertion; no build, signing or device.
// Run with: node --test mac/test/build-app-ipa-pin.js
'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const SRC = path.join(__dirname, '..', 'build-app.sh');
const TOOL = path.join(__dirname, '..', 'ios-developer-sign.js');

test('a named IPA is verified against the pinned build', { skip: process.platform !== 'darwin' }, () => {
  assert.match(fs.readFileSync(SRC, 'utf8'),
    /ios-developer-sign\.js --verify "\$STAGE\/mac\/ios-developer\/TwinDesk\.ipa" --expect-build "\$FORK_BUILD"/,
    'build-app passes the pinned build to the verification');

  const w = fs.mkdtempSync(path.join(os.tmpdir(), 'ipa-pin-'));
  try {
    const app = path.join(w, 'Payload/TwinDesk.app');
    const mk = (dir, id, build) => {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'Info.plist'), JSON.stringify({
        CFBundleIdentifier: id, CFBundleShortVersionString: '3.3.4', CFBundleVersion: build, UIDeviceFamily: [1, 2],
      }));
      execFileSync('plutil', ['-convert', 'xml1', path.join(dir, 'Info.plist')]);
    };
    mk(app, 'io.github.alexfoxtm.twindesk.ios', '169');
    mk(path.join(app, 'PlugIns/Share.appex'), 'io.github.alexfoxtm.twindesk.ios.share', '169');
    mk(path.join(app, 'PlugIns/Broadcast.appex'), 'io.github.alexfoxtm.twindesk.ios.broadcast', '169');
    execFileSync('zip', ['-qry', 'TwinDesk.ipa', 'Payload'], { cwd: w });

    const verify = (build) => spawnSync(process.execPath,
      [TOOL, '--verify', path.join(w, 'TwinDesk.ipa'), '--expect-build', build], { encoding: 'utf8' });
    const good = verify('169');
    assert.equal(good.status, 0, good.stderr);
    const bad = verify('168');
    assert.equal(bad.status, 1, 'another build is refused');
    assert.match(bad.stderr, /Unexpected TwinDesk app or extension build/);
  } finally {
    fs.rmSync(w, { recursive: true, force: true });
  }
});

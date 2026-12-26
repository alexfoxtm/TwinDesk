// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Regression test for the .dmg build-trust gap lane R proved on branch t3-dmg-gap-test (head
// 92663623): inspectMacImage only ran `hdiutil imageinfo`, so verifyTarget skipped the build
// comparison and a .dmg embedding a stale (or no) app Info.plist was accepted on the record's
// word. The verifier now reads the app inside the image and refuses a stale or missing embedded
// CFBundleVersion; a consistent image still passes. Lane R's fixture and helpers are kept below;
// the assertions are the ones its gap proof named.
// Run with: node --test mac/test/candidate-evidence-dmg-gap.js
'use strict';

const assert = require('node:assert/strict');
const { execFile, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, test } = require('node:test');

const VERIFIER = path.join(__dirname, 'candidate-evidence.js');
const BUILD_CONFIG = 'ios/ForkBuild.xcconfig';
const SCHEMA = 'twindesk-candidate-evidence/2';
const BUILD = 168;
const TARGET_ID = 'io.github.alexfoxtm.twindesk';

function which(tool) {
  return spawnSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).status === 0;
}

function digest(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

// A throwaway checkout whose HEAD is the candidate at BUILD, with a previous release at BUILD-1
// so recovery has a lower, ancestral commit, exactly like the fixture in candidate-evidence.js.
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'candidate-evidence-dmg-gap-'));
  const repo = path.join(dir, 'repo');
  const init = spawnSync('git', ['init', '-q', '-b', 'main', repo], { encoding: 'utf8' });
  assert.equal(init.status, 0, init.stderr);
  const at = (args) => {
    const run = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
    assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`);
    return run.stdout.trim();
  };
  at(['config', 'user.name', 'Candidate Evidence DMG Gap']);
  at(['config', 'user.email', 'candidate-evidence@example.invalid']);
  fs.mkdirSync(path.join(repo, 'ios'), { recursive: true });
  const commit = (build, message) => {
    fs.writeFileSync(path.join(repo, BUILD_CONFIG), `CURRENT_PROJECT_VERSION = ${build}\n`);
    fs.writeFileSync(path.join(repo, 'README.md'), `${message}\n`);
    at(['add', '.']);
    at(['commit', '-q', '-m', message]);
    return at(['rev-parse', 'HEAD']);
  };
  const previous = commit(BUILD - 1, 'previous release');
  const head = commit(BUILD, 'candidate');
  const tree = at(['rev-parse', 'HEAD^{tree}']);
  return { dir, repo, head, tree, previous };
}

// An HFS disk image built from a directory, the same way the existing fixture makes its DMG:
// no mount, no device, just hdiutil makehybrid over files we wrote.
function makeDmg(dir, name, entries) {
  const source = fs.mkdtempSync(path.join(dir, 'dmg-source-'));
  for (const [relative, content] of Object.entries(entries)) {
    const file = path.join(source, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  const dmg = path.join(dir, name);
  const made = spawnSync('hdiutil', ['makehybrid', '-quiet', '-hfs', '-o', dmg, source], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  return dmg;
}

function plist(id, build) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key>
  <string>${id}</string>
  <key>CFBundleVersion</key>
  <string>${build}</string>
  <key>CFBundleShortVersionString</key>
  <string>3.3.4</string>
</dict>
</plist>
`;
}

// A record that claims BUILD for a .dmg, exactly like a good mac target in the existing fixture.
function writeEvidence(fx, dmg, name) {
  const file = path.join(fx.dir, name);
  const record = {
    schema: SCHEMA,
    source: { sha: fx.head, tree: fx.tree },
    targets: {
      mac: {
        artifact: { path: path.basename(dmg), sha256: digest(dmg) },
        build: BUILD,
        variant: 'standard',
      },
    },
    recovery: fx.previous,
  };
  fs.writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
  return file;
}

function runVerifier(evidence, repo) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [VERIFIER, evidence, '--repo', repo], (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') return reject(error);
      resolve({ status: error ? error.code : 0, stdout, stderr });
    });
  });
}

// The record is refused, never accepted on trust, and the reason names the embedded metadata.
function refused(result, pattern) {
  assert.equal(result.status, 1, `expected a refusal, got exit ${result.status}: ${result.stdout}`);
  assert.match(result.stderr, /refused/);
  assert.match(result.stderr, pattern);
}

describe('independent disk images', { concurrency: 3 }, () => {
  test('a .dmg whose embedded build is stale is refused', async (t) => {
    if (!which('hdiutil')) return t.skip('hdiutil is not available');
    const fx = fixture();
    try {
      // The image holds an app stamped BUILD - 1 while the record claims BUILD.
      const dmg = makeDmg(fx.dir, 'TwinDesk-168-mac-stale.dmg', {
        'TwinDesk.app/Contents/Info.plist': plist(TARGET_ID, BUILD - 1),
      });
      refused(await runVerifier(writeEvidence(fx, dmg, 'stale-dmg.json'), fx.repo), new RegExp(`metadata build ${BUILD - 1}`));
    } finally {
      fs.rmSync(fx.dir, { recursive: true, force: true });
    }
  });

  test('a .dmg with no embedded build at all is refused', async (t) => {
    if (!which('hdiutil')) return t.skip('hdiutil is not available');
    const fx = fixture();
    try {
      // The image holds no app metadata at all, so nothing could ever prove BUILD.
      const dmg = makeDmg(fx.dir, 'TwinDesk-168-mac-bare.dmg', { 'TwinDesk.txt': 'candidate\n' });
      refused(await runVerifier(writeEvidence(fx, dmg, 'bare-dmg.json'), fx.repo), /has no \.app bundle/);
    } finally {
      fs.rmSync(fx.dir, { recursive: true, force: true });
    }
  });

  test('a .dmg whose embedded build matches the record still passes', async (t) => {
    if (!which('hdiutil')) return t.skip('hdiutil is not available');
    const fx = fixture();
    try {
      const dmg = makeDmg(fx.dir, 'TwinDesk-168-mac.dmg', {
        'TwinDesk.app/Contents/Info.plist': plist(TARGET_ID, BUILD),
      });
      const result = await runVerifier(writeEvidence(fx, dmg, 'good-dmg.json'), fx.repo);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /accepted/);
      // The build is verified now; only the variant is left as a note.
      assert.doesNotMatch(result.stdout, /build and variant not verified/);
      assert.match(result.stdout, /not verified: targets\.mac: variant not verified/);
    } finally {
      fs.rmSync(fx.dir, { recursive: true, force: true });
    }
  });
});

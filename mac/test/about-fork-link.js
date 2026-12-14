// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// About's source link must name this fork, never upstream, on Mac and TV. The upstream
// `upstream` releases key (a different app, per its About row) and the credited
// portfolio/licence/sponsor links are separate items and are not the app's source.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const FORK = 'https://github.com/alexfoxtm/TwinDesk';
const FORK_RELEASES = 'https://github.com/alexfoxtm/TwinDesk/releases';
const FORK_TEXT = 'github.com/alexfoxtm/TwinDesk';
const UPSTREAM = 'https://github.com/InukaAsith/TwinDesk';
const VERSION_UNCHANGED = '168'; // ios/ForkBuild.xcconfig at the time of this fixture

function grab(text, re, label) {
  const m = re.exec(text);
  assert.ok(m, label);
  return m[1];
}

function facts() {
  const { LINKS } = require('../../shared/about.js');
  const ui = read('mac/ui-about.js');
  const tv = read('android-tv/app/src/main/java/com/twindesk/tv/MainActivity.kt');
  const ipc = [read('mac/ipc.js'), read('mac/mesh/ipc.js')];
  return {
    sharedGithub: LINKS.github,
    sharedReleases: LINKS.releases,
    ipcGithub: ipc.map((s) => grab(s, /github:\s*'(https:[^']+)'/, 'ipc github link')),
    ipcReleases: ipc.map((s) => grab(s, /releases:\s*'(https:[^']+)'/, 'ipc releases link')),
    ipcUpstream: ipc.map((s) => grab(s, /upstream:\s*'(https:[^']+)'/, 'ipc upstream link')),
    uiSourceText: grab(ui, /UI\.row\(t\('Source code'\),\s*'([^']+)'/, 'About Source code row'),
    uiForkTextCount: ui.split(FORK_TEXT).length - 1,
    tvSourceText: grab(tv, /fact\("Source",\s*"([^"]+)"\)/, 'TV About Source fact'),
    tvUpstreamCount: tv.split('github.com/InukaAsith/TwinDesk').length - 1,
    version: grab(read('ios/ForkBuild.xcconfig'), /CURRENT_PROJECT_VERSION = (\d+)/, 'fork build number'),
  };
}

function check(f) {
  const sourceUrls = [f.sharedGithub, ...f.ipcGithub];
  assert.equal(new Set(sourceUrls).size, 1, 'exactly one fork source link value');
  for (const url of sourceUrls) {
    assert.equal(url, FORK, 'About source link names the fork (alexfoxtm/TwinDesk)');
    assert.ok(!url.includes('InukaAsith'), 'no upstream URL as the app source');
  }
  for (const url of [f.sharedReleases, ...f.ipcReleases]) {
    assert.equal(url, FORK_RELEASES, 'About releases link names the fork');
  }
  for (const url of f.ipcUpstream) {
    assert.equal(url, UPSTREAM + '/releases', 'upstream key stays the separate different-app releases link');
  }
  assert.equal(f.uiSourceText, FORK_TEXT, 'Mac About Source code row shows the fork');
  assert.equal(f.uiForkTextCount, 1, 'Mac About shows exactly one fork source text');
  assert.equal(f.tvSourceText, FORK_TEXT, 'TV About Source fact names the fork');
  assert.equal(f.tvUpstreamCount, 0, 'TV About never names upstream as the source');
  assert.equal(f.version, VERSION_UNCHANGED, 'version string untouched');
}

check(facts());

// Prove the fixture fails if the upstream URL is used as the app source.
const real = facts();
assert.throws(() => check({ ...real, sharedGithub: UPSTREAM }), /fork/, 'upstream shared github URL fails');
assert.throws(() => check({ ...real, ipcGithub: [UPSTREAM, real.ipcGithub[1]] }), /fork/, 'upstream ipc github URL fails');
assert.throws(() => check({ ...real, tvSourceText: 'github.com/InukaAsith/TwinDesk', tvUpstreamCount: 1 }), /TV About/, 'upstream TV source fails');
assert.throws(() => check({ ...real, version: '169' }), /version/, 'a version change fails');

console.log('about-fork-link: ok');

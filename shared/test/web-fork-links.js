// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web's About and download card name this fork, never upstream, and so does the
// updater modal's fallback. The credited portfolio and the upstream licence are separate
// items, as on the Mac and the TV. Run with node shared/test/web-fork-links.js.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const FORK = 'https://github.com/alexfoxtm/TwinDesk';
const FORK_RELEASES = FORK + '/releases';
const FORK_TEXT = 'github.com/alexfoxtm/TwinDesk';
const FORK_API = 'https://api.github.com/repos/alexfoxtm/TwinDesk';
const UPSTREAM = 'https://github.com/InukaAsith/TwinDesk';
const UPSTREAM_LICENCE = UPSTREAM + '/blob/main/LICENSE';

function grab(text, re, label) {
  const m = re.exec(text);
  assert.ok(m, label);
  return m[1];
}

// The Android card's download href, read from its own row so the Mac card's link beside it
// cannot be mistaken for it.
function androidDownload(web) {
  const line = web.split('\n').find((l) => l.includes("tr('TwinDesk for Android')"));
  assert.ok(line, 'Web Android app card');
  return grab(line, /href: '([^']+)'/, 'Web Android app download');
}

// Every GitHub page URL the web app carries, and every repository it asks the GitHub API about.
// A `startsWith` guard ends its prefix with a slash; it names the same page without it.
function githubUrls(text) {
  return [...text.matchAll(/https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[^\s"'`)]*)?/g)]
    .map((m) => (m[0].endsWith('/') ? m[0].slice(0, -1) : m[0]));
}

function facts(over = {}) {
  const web = over.web ?? read('web/app.js');
  const updater = over.updater ?? read('shared/ui-updater-modal.js');
  return {
    ipaApi: grab(web, /fetch\('(https:\/\/api\.github\.com\/repos\/[^']+\/releases\?per_page=15)'/, 'Web IPA lookup'),
    ipaCached: grab(web, /sessionStorage\.getItem\('twindesk\.web\.ipa'\);[\s\S]*?k\.startsWith\('([^']+)'\)/, 'Web IPA cache guard'),
    downloadsBase: grab(web, /const R = '([^']+)';/, 'Web download card base'),
    androidDownload: androidDownload(web),
    aboutSourceText: grab(web, /row\(tr\('Source code'\), '([^']+)'/, 'Web About Source code row'),
    aboutSourceUrl: grab(web, /row\(tr\('Source code'\), '[^']+', \[chev\(\)\], go\('([^']+)'\)\)/, 'Web About Source code link'),
    aboutIssues: grab(web, /row\(tr\('Report a problem'\),[^\n]*go\('([^']+)'\)\)/, 'Web About issues link'),
    aboutLicence: grab(web, /row\(tr\('GNU General Public License v3'\),[^\n]*go\('([^']+)'\)\)/, 'Web About licence link'),
    updaterFallback: grab(updater, /\(u && u\.releaseUrl\) \|\| '([^']+)'/, 'updater fallback link'),
    webUrls: githubUrls(web),
    apiRepos: [...web.matchAll(/api\.github\.com\/repos\/([A-Za-z0-9_.-]+)/g)].map((m) => m[1]),
  };
}

function check(f) {
  assert.equal(f.ipaApi, FORK_API + '/releases?per_page=15', 'Web IPA lookup asks the fork for its releases');
  assert.equal(f.ipaCached, FORK + '/', 'a cached IPA is reused only when it is the fork’s');
  assert.equal(f.downloadsBase, FORK_RELEASES, 'Web download card hands out the fork’s releases');
  assert.equal(f.androidDownload, FORK_RELEASES, 'Web Android app download opens the fork’s releases list, prereleases included');
  assert.equal(f.aboutSourceText, FORK_TEXT, 'Web About Source code row shows the fork');
  assert.equal(f.aboutSourceUrl, FORK, 'Web About Source code opens the fork');
  assert.equal(f.aboutIssues, FORK + '/issues', 'Web About Report a problem opens the fork');
  assert.equal(f.aboutLicence, UPSTREAM_LICENCE, 'Web About keeps the credited upstream licence');
  assert.equal(f.updaterFallback, FORK_RELEASES, 'the updater’s fallback opens the fork’s releases');
  assert.deepEqual(f.apiRepos, ['alexfoxtm'], 'Web asks the GitHub API only about the fork');
  const allowed = new Set([FORK, FORK_RELEASES, FORK + '/issues', UPSTREAM_LICENCE]);
  for (const url of f.webUrls) {
    assert.ok(allowed.has(url), `Web opens no upstream GitHub link except the credited licence: ${url}`);
  }
}

check(facts());

// Prove the fixture fails when a fork URL is upstream's: a mutant of each route, and the
// whole page with every fork URL swapped for upstream.
const real = facts();
assert.throws(() => check({ ...real, ipaApi: 'https://api.github.com/repos/InukaAsith/TwinDesk/releases?per_page=15' }), /fork/, 'upstream IPA lookup fails');
assert.throws(() => check({ ...real, ipaCached: UPSTREAM + '/' }), /cached/, 'a cached upstream IPA fails');
assert.throws(() => check({ ...real, downloadsBase: UPSTREAM + '/releases' }), /fork/, 'upstream download card fails');
assert.throws(() => check({ ...real, androidDownload: UPSTREAM + '/releases/latest' }), /fork/, 'upstream Android download fails');
assert.throws(() => check({ ...real, androidDownload: FORK_RELEASES + '/latest' }), /prereleases included/, 'a Latest Android offer skips the fork prereleases');
assert.throws(() => check({ ...real, aboutSourceText: 'github.com/InukaAsith/TwinDesk' }), /fork/, 'upstream Source code text fails');
assert.throws(() => check({ ...real, aboutSourceUrl: UPSTREAM }), /fork/, 'upstream Source code link fails');
assert.throws(() => check({ ...real, aboutIssues: UPSTREAM + '/issues' }), /fork/, 'upstream issues link fails');
assert.throws(() => check({ ...real, updaterFallback: UPSTREAM + '/releases' }), /fork/, 'upstream updater fallback fails');
assert.throws(() => check({ ...real, webUrls: [...real.webUrls, UPSTREAM + '/releases'] }), /upstream/, 'an extra upstream link fails');
assert.throws(() => check(facts({ web: read('web/app.js').replaceAll(FORK, UPSTREAM) })), /fork/, 'a web page naming upstream everywhere fails');

console.log('web-fork-links: ok');

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// About's source link must name this fork, never upstream, on Mac, TV, Web, the iOS app and
// the Android handset. The upstream `upstream` releases key (a different app, per its About
// row) and the credited portfolio/licence/sponsor links are separate items and are not the
// app's source.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const FORK = 'https://github.com/alexfoxtm/TwinDesk';
const FORK_RELEASES = 'https://github.com/alexfoxtm/TwinDesk/releases';
const FORK_TEXT = 'github.com/alexfoxtm/TwinDesk';
const UPSTREAM = 'https://github.com/InukaAsith/TwinDesk';

function grab(text, re, label) {
  const m = re.exec(text);
  assert.ok(m, label);
  return m[1];
}

// The fork build, parsed the way the Gradle builds parse ios/ForkBuild.xcconfig: exactly one
// positive numeric assignment (1–9999). An absent, duplicated or out-of-range value fails
// loudly here instead of being read as some number.
function forkBuild(config = read('ios/ForkBuild.xcconfig')) {
  const assignments = [...config.matchAll(/^CURRENT_PROJECT_VERSION = ([1-9][0-9]{0,3})$/gm)];
  assert.equal(assignments.length, 1, 'Set one positive numeric build (1–9999) in ios/ForkBuild.xcconfig');
  return assignments[0][1];
}

// Every GitHub URL a page can open, in the order it appears.
function githubUrls(text) {
  return [...text.matchAll(/https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[^\s"')]*)?/g)].map((m) => m[0]);
}

// Every http(s) URL a page can show, in the order it appears.
function urls(text) {
  return [...text.matchAll(/https?:\/\/[^\s"')]+/g)].map((m) => m[0]);
}

// A GitHub page that is an app's source repository or one of its release pages.
function isSourceOrRelease(url) {
  const m = /^https?:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(\/.*)?$/.exec(url);
  return !!m && (!m[1] || m[1] === '/' || m[1] === '/releases' || m[1].startsWith('/releases/'));
}

function facts(buildConfig = read('ios/ForkBuild.xcconfig')) {
  const { LINKS } = require('../../shared/about.js');
  const ui = read('mac/ui-about.js');
  const tv = read('android-tv/app/src/main/java/com/twindesk/tv/MainActivity.kt');
  const ios = read('ios/TwinDesk/UI/Pages.swift');
  // About's rows move between MainActivity.kt and their own page file as the M3 work lands;
  // read whichever exists so a component's name is the only thing that can change.
  const handset = ['MainActivity.kt', 'AboutPage.kt']
    .map((f) => path.join(root, 'android/app/src/main/java/com/twindesk/android', f))
    .filter((f) => fs.existsSync(f))
    .map((f) => fs.readFileSync(f, 'utf8'))
    .join('\n');
  const ipc = [read('mac/ipc.js'), read('mac/mesh/ipc.js')];
  const web = read('web/app.js');
  const webAbout = (() => {
    const start = web.indexOf('  BUILD.about = (page) => {');
    const end = web.indexOf('\n  };', start);
    assert.ok(start >= 0 && end > start, 'Web has an About page');
    return web.slice(start, end);
  })();
  const tvAbout = (() => {
    const start = tv.indexOf('    private fun about() {');
    const end = tv.indexOf('    private fun screen() {', start);
    assert.ok(start >= 0 && end > start, 'TV has an About page');
    return tv.slice(start, end);
  })();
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
    tvAbout,
    tvAboutUrls: urls(tvAbout),
    iosGithub: grab(ios, /private static let github = URL\(string: "([^"]+)"\)!/, 'iOS About github link'),
    iosReleases: grab(ios, /private static let releases = URL\(string: "([^"]+)"\)!/, 'iOS About releases link'),
    iosIssues: grab(ios, /private static let issues = URL\(string: "([^"]+)"\)!/, 'iOS About issues link'),
    iosLicence: grab(ios, /private static let licence = URL\(string: "([^"]+)"\)!/, 'iOS About licence link'),
    iosSourceText: grab(ios, /title: tr\("Source code"\),\s*hint: "([^"]+)"/, 'iOS About Source code hint'),
    iosReleasesHint: grab(ios, /title: tr\("All releases"\),\s*hint: tr\("([^"]+)"\)/, 'iOS About All releases hint'),
    iosLicenceHint: grab(ios, /title: tr\("GNU General Public License v3"\),\s*hint: tr\("([^"]+)"\)/, 'iOS About Licence hint'),
    iosThanks: grab(ios, /title: tr\("(Crafted with [^"]+)"\)/, 'iOS About crafted-with row'),
    iosAbout: (() => {
      const start = ios.indexOf('struct AboutView: View {');
      assert.ok(start >= 0, 'iOS has an About view');
      return ios.slice(start);
    })(),
    handsetSourceText: grab(handset, /(?:MacRow|SettingsRow|AboutRow)\(tr\("Source code"\), "([^"]+)"/, 'handset About Source code row'),
    handsetAbout: (() => {
      const start = handset.search(/(?:private|internal) fun AboutPage\(/);
      const end = handset.indexOf(' fun ForkUpdateCard(', start);
      assert.ok(start >= 0 && end > start, 'handset has an About page');
      return handset.slice(start, end);
    })(),
    handsetLicence: grab(handset, /(?:MacRow|SettingsRow|AboutRow)\(tr\("GNU General Public License v3"\),[\s\S]*?open\("([^"]+)"\)/, 'handset About licence link'),
    webSourceText: grab(webAbout, /row\(tr\('Source code'\),\s*'([^']+)'/, 'Web About Source row'),
    webSourceUrl: grab(webAbout, /row\(tr\('Source code'\),\s*'[^']+',\s*\[chev\(\)\],\s*go\('([^']+)'\)/, 'Web About Source row link'),
    version: forkBuild(buildConfig),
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
  // The TV About opens no page: the source is a fact, not a link, so no browser stub (one
  // that claims it can open, or one that would go upstream) can navigate it anywhere.
  assert.match(f.tvAbout, /fact\("Source",\s*"github\.com\/alexfoxtm\/TwinDesk"\)/, 'TV About Source fact is the fork');
  assert.ok(!f.tvAbout.includes('InukaAsith'), 'TV About carries no upstream URL');
  assert.doesNotMatch(f.tvAbout, /Intent|startActivity|Uri\.parse|ACTION_VIEW|setOnClickListener|openUrl|browser/i,
    'TV About stays inert: a browser route there must be added with its fork-URL check');
  // Nor is a release or source URL carried as text: the fork is a fact, not a link.
  for (const url of f.tvAboutUrls) {
    assert.ok(!isSourceOrRelease(url), `TV About carries no outbound release or source URL: ${url}`);
  }
  // The Web About names and opens the fork as the app source. Its origin credits (the maker's
  // portfolio and the upstream licence) are separate items and are not the app's source.
  assert.equal(f.webSourceText, FORK_TEXT, 'Web About Source code row shows the fork');
  assert.equal(f.webSourceUrl, FORK, 'Web About Source opens the fork');
  assert.ok(!f.webSourceText.includes('InukaAsith') && !f.webSourceUrl.includes('InukaAsith'),
    'no upstream URL as the Web app source');

  // iOS About: source, releases and issues are this fork; only the credited portfolio and
  // the upstream licence may still be the author's.
  assert.equal(f.iosGithub, FORK, 'iOS About source link names the fork');
  assert.equal(f.iosReleases, FORK_RELEASES, 'iOS About releases link names the fork');
  assert.equal(f.iosIssues, FORK + '/issues', 'iOS About issues link names the fork');
  assert.equal(f.iosSourceText, FORK_TEXT, 'iOS About Source code row shows the fork');
  assert.equal(f.iosLicence, UPSTREAM + '/blob/main/LICENSE', 'iOS About keeps the credited upstream licence');
  // The releases row opens this fork's releases, so its hint must not describe upstream's
  // desktop-only builds (Windows and Linux hosts are retired in this fork).
  assert.match(f.iosReleasesHint, /fork/, 'iOS About releases hint names the fork');
  assert.doesNotMatch(f.iosReleasesHint, /macOS|Windows|Linux/,
    'iOS About releases hint does not name upstream desktop platforms');
  // The licence is upstream-credited on every About (Mac and iOS alike): author and origin stay.
  assert.match(f.iosLicenceHint, /inukaasith/, 'iOS About keeps the author on the licence row');
  assert.match(f.iosThanks, /Sri Lanka/, 'iOS About keeps the author’s origin');
  for (const url of githubUrls(f.iosAbout)) {
    assert.ok([FORK, FORK_RELEASES, FORK + '/issues', UPSTREAM + '/blob/main/LICENSE'].includes(url),
      `iOS About opens no upstream link except the credited licence: ${url}`);
  }

  // The Android handset About already names the fork; its upstream rows are the separate
  // different-app releases and the credited licence, never the app's own source.
  assert.equal(f.handsetSourceText, FORK_TEXT, 'handset About Source code row shows the fork');
  assert.equal(f.handsetLicence, UPSTREAM + '/blob/main/LICENSE', 'handset About keeps the credited upstream licence');
  for (const url of githubUrls(f.handsetAbout)) {
    assert.ok([FORK, FORK_RELEASES, UPSTREAM + '/releases', UPSTREAM + '/blob/main/LICENSE'].includes(url),
      `handset About opens no upstream link except its credited rows: ${url}`);
  }
  const handsetRow = (label) => {
    const lines = f.handsetAbout.split('\n');
    const i = lines.findIndex((l) => l.includes(`tr("${label}")`));
    assert.ok(i >= 0, `handset About has a ${label} row`);
    let j = i + 1;
    while (j < lines.length && !/^ {4,8}(?:\}|[A-Z][A-Za-z0-9_]*\(|Text\()/.test(lines[j])) j++;
    return lines.slice(i, j).join('\n');
  };
  const handsetOpen = (label) => grab(handsetRow(label), /open\("([^"]+)"\)/, `handset ${label} row opens a page`);
  assert.equal(handsetOpen('Source code'), FORK, 'handset About Source opens the fork');
  assert.equal(handsetOpen('Releases'), FORK_RELEASES, "handset About releases opens the fork's");
  assert.equal(handsetOpen('Upstream releases'), UPSTREAM + '/releases', 'handset upstream row stays the different app');
  assert.equal(handsetOpen('GNU General Public License v3'), UPSTREAM + '/blob/main/LICENSE', 'handset licence stays upstream-credited');
  assert.deepEqual(githubUrls(f.handsetAbout).sort(), [FORK, FORK_RELEASES, UPSTREAM + '/releases', UPSTREAM + '/blob/main/LICENSE'].sort(),
    'handset About opens only the fork source and releases, the upstream releases and the upstream licence');
  assert.equal(f.version, forkBuild(), 'version string is the build in ios/ForkBuild.xcconfig');
}

check(facts());

// Prove the fixture fails if the upstream URL is used as the app source.
const real = facts();
assert.throws(() => check({ ...real, sharedGithub: UPSTREAM }), /fork/, 'upstream shared github URL fails');
assert.throws(() => check({ ...real, ipcGithub: [UPSTREAM, real.ipcGithub[1]] }), /fork/, 'upstream ipc github URL fails');
assert.throws(() => check({ ...real, tvSourceText: 'github.com/InukaAsith/TwinDesk', tvUpstreamCount: 1 }), /TV About/, 'upstream TV source fails');
// A wrong xcconfig value fails: the check compares with the file read now, not a pinned number.
const otherBuild = real.version === '9999' ? '9998' : String(Number(real.version) + 1);
assert.throws(() => check({ ...real, version: otherBuild }), /version/, 'a version change fails');
assert.throws(() => check(facts(`CURRENT_PROJECT_VERSION = ${otherBuild}`)), /version/, 'a wrong xcconfig build fails');
assert.throws(() => facts('CURRENT_PROJECT_VERSION = 0'), /ForkBuild/, 'a zero build fails loudly');
assert.throws(() => facts('CURRENT_PROJECT_VERSION = 168\nCURRENT_PROJECT_VERSION = 169'), /ForkBuild/, 'two builds fail loudly');
assert.throws(() => check({ ...real, tvAbout: real.tvAbout.replace('github.com/alexfoxtm/TwinDesk', 'github.com/InukaAsith/TwinDesk') }), /fork/, 'an upstream TV About fails');
assert.throws(() => check({ ...real, tvAbout: real.tvAbout + '\nstartActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://github.com/alexfoxtm/TwinDesk")))' }), /inert/, 'a TV About browser route fails until it names its URL check');
assert.throws(() => check({ ...real, tvAboutUrls: [FORK_RELEASES] }), /TV About/, 'a TV About release URL fails');
assert.throws(() => check({ ...real, tvAboutUrls: [FORK] }), /TV About/, 'a TV About source URL fails');
assert.throws(() => check({ ...real, webSourceText: 'github.com/InukaAsith/TwinDesk' }), /Web About Source/, 'an upstream Web source text fails');
assert.throws(() => check({ ...real, webSourceUrl: UPSTREAM }), /fork/, 'an upstream Web source URL fails even though the text names the fork');
assert.throws(() => check({ ...real, iosGithub: UPSTREAM }), /iOS About/, 'upstream iOS source fails');
assert.throws(() => check({ ...real, iosReleases: UPSTREAM + '/releases' }), /iOS About/, 'upstream iOS releases fails');
assert.throws(() => check({ ...real, iosSourceText: 'github.com/InukaAsith/TwinDesk' }), /iOS About/, 'upstream iOS source text fails');
assert.throws(() => check({ ...real, iosReleasesHint: 'TwinDesk for macOS, Windows and Linux' }), /iOS About/, 'an upstream desktop releases hint fails');
assert.throws(() => check({ ...real, iosLicenceHint: 'Free and open source. Copyright © 2026 alexfoxtm' }), /iOS About/, 'dropping the licence credit fails');
assert.throws(() => check({ ...real, iosThanks: 'Crafted with ☕ and ❤️' }), /iOS About/, 'dropping the author’s origin fails');
assert.throws(() => check({ ...real, iosAbout: real.iosAbout.replace('https://github.com/alexfoxtm/TwinDesk"', 'https://github.com/InukaAsith/TwinDesk"') }), /iOS About/, 'an upstream iOS About link fails');
assert.throws(() => check({ ...real, handsetSourceText: 'github.com/InukaAsith/TwinDesk' }), /handset About/, 'upstream handset source fails');
assert.throws(() => check({ ...real, handsetAbout: real.handsetAbout.replace('open("https://github.com/alexfoxtm/TwinDesk")', 'open("https://github.com/InukaAsith/TwinDesk")') }), /handset About/, 'an upstream handset About link fails');
assert.throws(() => check({ ...real, handsetAbout: real.handsetAbout.replace('open("https://github.com/alexfoxtm/TwinDesk/releases")', 'open("https://github.com/InukaAsith/TwinDesk/releases")') }), /handset About/, 'an upstream handset releases link fails');

// The About opener from both Mac ipc files, run against a browser stub. A stub's claim that
// it can open a page is not evidence (it may do nothing), and a stub that would send the page
// upstream must be refused: only the fork's own URLs may be handed over for the app source.
function opener(source, openExternal) {
  const start = source.indexOf('    openLink(key) {');
  const end = source.indexOf('\n    },', start) + '\n    }'.length; // through the method's brace
  assert.ok(start >= 0 && end > start, 'ipc.js has an About link opener');
  const links = { ...require('../../shared/about.js').LINKS };
  const blockStart = source.indexOf('const LINKS = {');
  assert.ok(blockStart >= 0, 'ipc.js builds its About links');
  const block = source.slice(blockStart, source.indexOf('\n};', blockStart));
  for (const m of block.matchAll(/(\w+):\s*'(https:[^']+)'/g)) links[m[1]] = m[2];
  const opened = { logs: 0, downloads: 0 };
  const fn = vm.runInNewContext('({' + source.slice(start, end) + '})', {
    LINKS: links,
    shell: { openExternal },
    ctx: { updates: { openDownload() { opened.downloads++; } } },
    require: (name) => {
      assert.match(name, /shared\/applog\.js$/, 'the opener loads only the log folder');
      return { open() { opened.logs++; } };
    },
  });
  return { openLink: fn.openLink, links, opened };
}

function browser(source, label) {
  // eager answers like a browser that can open anything (a resolved promise); the opener
  // still decides by its own allowlist, never by the stub's claim.
  for (const eager of [false, true]) {
    const kind = eager ? 'a browser claiming it can open' : 'a browser that opens nothing';
    const asked = [];
    const { openLink, opened } = opener(source, (url) => {
      asked.push(url);
      return eager ? Promise.resolve() : undefined; // its report is not proof either way
    });
    const press = (key) => { const before = asked.length; openLink(key); return asked.slice(before); };
    assert.deepEqual(press('github'), [FORK], `${label}, ${kind}: Source opens the fork`);
    assert.deepEqual(press('releases'), [FORK_RELEASES], `${label}, ${kind}: releases opens the fork's`);
    assert.deepEqual(press('upstream'), [UPSTREAM + '/releases'], `${label}, ${kind}: upstream stays its own row`);
    for (const bad of [UPSTREAM, UPSTREAM + '/releases', 'macshare://pair', 'nope', undefined, null, {}]) {
      assert.deepEqual(press(bad), [], `${label}, ${kind}: ${String(bad)} opens nothing`);
    }
    assert.deepEqual(press('logs'), [], `${label}, ${kind}: the log folder is not a web page`);
    assert.deepEqual(press('downloadUpdate'), [], `${label}, ${kind}: the update download is not a web page`);
    assert.equal(opened.logs, 1, `${label}, ${kind}: the log folder still opens`);
    assert.equal(opened.downloads, 1, `${label}, ${kind}: the update download still opens`);
    assert.equal(asked.filter((u) => u === UPSTREAM || u === UPSTREAM + '/releases').length, 1,
      `${label}, ${kind}: upstream is reached once, by its own key`);

    // Prove the fixture fails if the browser is handed the upstream URL as the source.
    const mutantAsked = [];
    const mutant = opener(source, (url) => mutantAsked.push(url));
    mutant.links.github = UPSTREAM;
    mutant.openLink('github');
    assert.deepEqual(mutantAsked, [UPSTREAM], `${label}: a mutated table hands the browser upstream`);
    assert.throws(() => assert.deepEqual(mutantAsked, [FORK], 'Source opens the fork'), /fork/,
      `${label}: an upstream source fails even when the browser accepts it`);
  }
}

for (const [file, label] of [['mac/ipc.js', 'Mac'], ['mac/mesh/ipc.js', 'Mesh']]) browser(read(file), label);

console.log('about-fork-link: ok');

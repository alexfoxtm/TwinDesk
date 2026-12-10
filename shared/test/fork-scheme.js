// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
// The fork registers its own URL scheme and leaves upstream macshare:// unregistered. This reads the
// Windows, Linux, iOS, Android and Store registration points, fails if any of them claims macshare in
// any spelling, and fails if a point that registers a scheme stops registering the fork's.
// mac/test/fork-identity.js covers the Mac; this file is the hosted copy for the other platforms.
// Run with: node shared/test/fork-scheme.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');

// One upstream-scheme form per way a platform can name a URL scheme. Each is case-insensitive,
// accepts either quote, and lets whitespace (including a plist <string> split across lines) sit
// inside it. A bare `macshare` is not one of these: org.macshare.windows and the MacShare data
// folder carry the old name without registering a scheme.
const UPSTREAM_SCHEME = [
  /setAsDefaultProtocolClient\s*\(\s*['"`]\s*macshare\s*['"`]/i, // Electron, Windows and Mac
  /<string>\s*macshare\s*<\/string>/i, // iOS Info.plist URL types, or any plist URL scheme
  /\.scheme\s*=\s*['"`]\s*macshare\s*['"`]/i, // Swift URL type
  /URL\s*\(\s*string\s*:\s*['"`]\s*macshare\s*:/i, // Swift URL(string:)
  /android:scheme\s*=\s*['"]\s*macshare\s*['"]/i, // Android intent filter
  /x-scheme-handler\s*\/\s*macshare\b/i, // Linux desktop entry
  /<uap3:Protocol\s+Name\s*=\s*['"]\s*macshare\s*['"]/i, // Windows Store MSIX protocol extension
  /\bschemes\s*:\s*\[[^\]]*['"`]\s*macshare\s*['"`]/i, // electron-builder protocols: [{ schemes: [...] }]
];

function lineOf(source, index) {
  return source.slice(0, index).split('\n').length;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// A `setAsDefaultProtocolClient(P)` whose `P` is assigned a macshare literal on the line just
// before it. One line of lookback only; this is not a data-flow analyzer.
const PROTOCOL_CALL_VARIABLE = /setAsDefaultProtocolClient\s*\(\s*([A-Za-z_$][\w$]*)\s*(?:[,)])/gi;

function variableHits(source) {
  const lines = source.split('\n');
  const hits = [];
  PROTOCOL_CALL_VARIABLE.lastIndex = 0;
  let m;
  while ((m = PROTOCOL_CALL_VARIABLE.exec(source)) !== null) {
    const line = lineOf(source, m.index);
    const previous = lines[line - 2];
    if (previous === undefined) continue;
    const assigned = new RegExp(`\\b${escapeRegExp(m[1])}\\s*=\\s*[^;\\n]*['"\`]\\s*macshare\\s*['"\`]`, 'i');
    if (assigned.test(previous)) hits.push({ line, text: m[0].replace(/\s+/g, ' ').trim() });
  }
  return hits;
}

// Every upstream spelling in the source, with the line it starts on. The whole source is searched,
// so a form split across lines still matches.
function upstreamHits(source) {
  const hits = [];
  for (const re of UPSTREAM_SCHEME) {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    let m;
    while ((m = g.exec(source)) !== null) {
      hits.push({ line: lineOf(source, m.index), text: m[0].replace(/\s+/g, ' ').trim() });
    }
  }
  return hits.concat(variableHits(source));
}

function describe(file, hits) {
  return `${file} registers the upstream macshare scheme: ${hits.map((h) => `${file}:${h.line} ${h.text}`).join('; ')}`;
}

// A registration point and the fork scheme it must still register. The pattern matches the call or
// value that registers the scheme, so deleting the registration fails the test.
const SITES = [
  { file: 'windows/main.js', fork: /setAsDefaultProtocolClient\s*\(\s*['"]twindesk['"]/ },
  { file: 'windows/mesh/main.js', fork: /setAsDefaultProtocolClient\s*\(\s*['"]twindesk['"]/ },
  {
    file: 'ios/TwinDesk/Info.plist',
    fork: /<key>\s*CFBundleURLSchemes\s*<\/key>\s*<array>\s*<string>\s*twindesk\s*<\/string>/i,
  },
  { file: 'android/app/src/main/AndroidManifest.xml', fork: /android:scheme\s*=\s*['"]twindesk['"]/ },
  { file: 'windows/installer/store-manifest.xml', fork: /<uap3:Protocol\s+Name\s*=\s*['"]twindesk['"]/i },
];

// These handle links or package the app but register no URL scheme, so they are not registration
// points. main.js only receives a Linux link through second-instance argv, and the Linux desktop
// entries register no scheme. If one of them ever registers a scheme, the assertion below fails and
// it moves into SITES.
const NOT_REGISTERING = [
  { file: 'linux/main.js', why: 'it only handles second-instance argv' },
  { file: 'linux/mesh/main.js', why: 'it only handles second-instance argv' },
  { file: 'linux/installer/build.js', why: 'the Linux desktop entry it configures registers no URL scheme' },
  { file: 'flake.nix', why: 'its NixOS desktop entry registers no URL scheme' },
  { file: 'linux/aur/PKGBUILD', why: 'it installs the .deb and registers no URL scheme' },
];

const REGISTERS_ANY = /setAsDefaultProtocolClient\s*\(|android:scheme\s*=|CFBundleURLSchemes|x-scheme-handler\s*[=/]|\bprotocols\s*:|\bschemes\s*:/i;

// A `protocols:` or `schemes:` key registers a scheme whatever it names: electron-builder writes it
// into the Linux desktop entry as MimeType=x-scheme-handler/<scheme>. So a file that must register
// none is checked for the keys themselves, and a new scheme fails until it is added here on purpose.
for (const s of [
  "protocols: [{ name: 'TwinDesk', schemes: ['twindesk'] }]",
  "schemes: ['twindesk']",
]) {
  assert.ok(REGISTERS_ANY.test(s), `REGISTERS_ANY misses a scheme registration: ${JSON.stringify(s)}`);
}
for (const s of ["const schemes = ['twindesk'];", "appId: 'org.macshare.linux'"]) {
  assert.ok(!REGISTERS_ANY.test(s), `REGISTERS_ANY flags a non-registration: ${JSON.stringify(s)}`);
}

// Each upstream spelling must be found once.
for (const s of [
  "setAsDefaultProtocolClient('macshare')",
  'setAsDefaultProtocolClient("macshare")',
  "setAsDefaultProtocolClient(\n  'macshare'\n)",
  '<string>macshare</string>',
  '<string>\n\t\t\t\tmacshare\n\t\t\t</string>',
  'android:scheme="macshare"',
  "android:scheme='macshare'",
  'android:scheme = "macshare"',
  'c.scheme = "macshare"',
  'URL(string: "macshare:',
  'MimeType=x-scheme-handler/macshare;',
  '<uap3:Protocol Name="macshare" Parameters="&quot;%1&quot;">',
  "<uap3:Protocol Name='MacShare'>",
  "protocols: [{ name: 'MacShare', schemes: ['macshare'] }]",
  'schemes: ["MacShare"]',
  "schemes: [ `macshare` ]",
  "const P = 'macshare';\nsetAsDefaultProtocolClient(P);",
  "const proto = process.env.PROTO || 'macshare';\napp.setAsDefaultProtocolClient(proto, process.execPath);",
  'android:scheme="MacShare"',
  '<string>MACSHARE</string>',
]) {
  assert.strictEqual(upstreamHits(s).length, 1, `detector misses: ${JSON.stringify(s)}`);
}

// The old name outside a scheme position is not a registration.
for (const s of [
  "'org.macshare.windows'",
  "appId: 'org.macshare.windows.rezume'",
  "appId: 'org.macshare.linux'",
  "path.join(app.getPath('appData'), 'MacShare')",
  "path.join(os.homedir(), 'MacShare')",
  'macshare-helper/Sources/macshare-share',
  'macshare-winhelper.exe',
  '<uap3:Protocol Name="twindesk" Parameters="&quot;%1&quot;">',
  "protocols: [{ name: 'TwinDesk', schemes: ['twindesk'] }]",
  "const P = 'twindesk';\nsetAsDefaultProtocolClient(P);",
]) {
  assert.strictEqual(upstreamHits(s).length, 0, `detector flags a non-scheme: ${s}`);
}

for (const site of SITES) {
  const source = fs.readFileSync(path.join(ROOT, site.file), 'utf8');
  assert.ok(source.length > 0, `${site.file} is empty`);
  const found = upstreamHits(source);
  assert.deepStrictEqual(found, [], describe(site.file, found));
  assert.ok(site.fork.test(source), `${site.file} no longer registers the fork URL scheme`);
}

for (const site of NOT_REGISTERING) {
  const source = fs.readFileSync(path.join(ROOT, site.file), 'utf8');
  assert.ok(source.length > 0, `${site.file} is empty`);
  const found = upstreamHits(source);
  assert.deepStrictEqual(found, [], describe(site.file, found));
  assert.ok(!REGISTERS_ANY.test(source), `${site.file} now registers a URL scheme, so it belongs in SITES: ${site.why}`);
}

console.log('fork-scheme: ok');

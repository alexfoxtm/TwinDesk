// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Check that the toolchain pins declared across the tree agree with each other instead of
// trusting one report: the Gradle wrapper (distribution and checksum), the AGP and Kotlin
// plugins, the Android SDK/NDK levels, .node-version, network/go.mod, and the pins the CI
// workflows spell out as text. Every pin is labelled exact or semver; only exact pins must
// agree. android-37 and android-37.0 (the local SDK directory name) are the same API level,
// so platform pins are compared after normalization, never as strings.
// Run with: node shared/test/toolchain-pins.js
// Synthetic fixtures: node shared/test/toolchain-pins.js --self-test
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const REAL_ROOT = path.join(__dirname, '..', '..');
const NODE_GUARD = 'mac/scripts/check-node-version.sh';

// The published SHA-256 of gradle-9.8.1-bin.zip. A wrapper that declares a checksum for
// another distribution version is only format-checked and warned about.
const GRADLE_SHA256 = {
  '9.8.1': 'dce76f55f8e251a3a1f130eb120f30b3d271de2b76c9b0729d316b5a1b6dc01f'
};

const PLUGIN_NAMES = {
  'com.android.application': 'agp',
  'org.jetbrains.kotlin.android': 'kotlin-plugin',
  'org.jetbrains.kotlin.plugin.compose': 'kotlin-compose-plugin'
};

// A fully specified version is exact. A bare major ("22"), a range (">=22 <23") or any
// other floating form is semver: it is reported, but never compared for equality.
function classify(value) {
  const v = String(value).trim().replace(/^['"]|['"]$/g, '');
  if (/^[0-9a-fA-F]{64}$/.test(v)) return 'exact'; // a checksum is one exact value
  if (/^v?[0-9]+(?:\.[0-9]+){2,}(?:[-+][0-9A-Za-z.-]+)?$/.test(v)) return 'exact';
  return 'semver';
}

// "android-37" and "android-37.0" name the same API level. Returns null when the value is
// not a platform SKU, so a malformed pin is an error instead of a silent string compare.
function normalizeSku(value) {
  const m = /^(?:platforms;)?android-([0-9]+)(?:\.([0-9]+))?$/.exec(String(value).trim());
  if (!m) return null;
  return { api: Number(m[1]), revision: m[2] === undefined ? 0 : Number(m[2]) };
}

function skuKey(value) {
  const sku = normalizeSku(value);
  return sku ? `android-${sku.api}` : null;
}

function readFile(root, rel) {
  try {
    return fs.readFileSync(path.join(root, rel), 'utf8');
  } catch {
    return null;
  }
}

function addPin(report, pin) {
  report.pins.push({ kind: pin.kind || classify(pin.value), ...pin });
}

function parseGradlePlugins(report, rel) {
  const text = readFile(report.root, rel);
  if (text === null) return report.warnings.push(`${rel}: missing`);
  for (const m of text.matchAll(/id\("([^"]+)"\)\s+version\s+"([^"]+)"/g)) {
    addPin(report, { name: PLUGIN_NAMES[m[1]] || m[1], label: m[1], value: m[2], file: rel });
  }
}

function parseAndroidApp(report, rel, prefix) {
  const text = readFile(report.root, rel);
  if (text === null) return report.warnings.push(`${rel}: missing`);
  const compileSdk = /^\s*compileSdk\s*=\s*([0-9]+)/m.exec(text);
  if (compileSdk) {
    addPin(report, {
      name: 'android-platform',
      label: 'compileSdk',
      value: `android-${compileSdk[1]}`,
      kind: 'sku',
      file: rel
    });
  }
  const ndk = /^\s*ndkVersion\s*=\s*"([^"]+)"/m.exec(text);
  if (ndk) addPin(report, { name: 'ndk', label: 'ndkVersion', value: ndk[1], file: rel });
  for (const key of ['minSdk', 'targetSdk']) {
    const m = new RegExp(`^\\s*${key}\\s*=\\s*([0-9]+)`, 'm').exec(text);
    if (m) addPin(report, { name: `${prefix}:${key}`, label: key, value: m[1], file: rel });
  }
}

function parseWrapper(report, rel) {
  const text = readFile(report.root, rel);
  if (text === null) return report.warnings.push(`${rel}: missing`);
  const url = /^distributionUrl=(.+)$/m.exec(text);
  let version = null;
  if (!url) {
    report.warnings.push(`${rel}: distributionUrl is missing`);
  } else {
    const m = /gradle-([0-9][0-9A-Za-z.-]*?)-(?:bin|all)\.zip/.exec(url[1]);
    if (m) {
      version = m[1];
      addPin(report, { name: 'gradle-distribution', label: 'gradle', value: version, file: rel });
    } else {
      report.warnings.push(`${rel}: distributionUrl does not name a Gradle distribution`);
    }
  }
  const sum = /^distributionSha256Sum=([0-9a-fA-F]+)\s*$/m.exec(text);
  if (!sum) {
    report.warnings.push(`${rel}: distributionSha256Sum is absent; the Gradle download is not verified`);
    return;
  }
  const checksum = sum[1];
  addPin(report, { name: 'gradle-checksum', label: 'distributionSha256Sum', value: checksum, file: rel });
  if (!/^[0-9a-f]{64}$/.test(checksum)) {
    report.errors.push(`${rel}: distributionSha256Sum is not 64 lowercase hex characters`);
  } else if (version && GRADLE_SHA256[version] && GRADLE_SHA256[version] !== checksum) {
    report.errors.push(`${rel}: distributionSha256Sum does not match the published gradle-${version} digest (${GRADLE_SHA256[version]})`);
  } else if (version && !GRADLE_SHA256[version]) {
    report.warnings.push(`${rel}: no known digest recorded for gradle-${version}`);
  }
}

function parseNodeVersion(report) {
  const rel = '.node-version';
  const text = readFile(report.root, rel);
  if (text === null) return report.warnings.push(`${rel}: missing`);
  const value = text.trim();
  if (!value) return report.warnings.push(`${rel}: empty`);
  addPin(report, { name: 'node-version', label: 'node-version', value, file: rel });
}

// A declared pin the run does not use is not enforced: the interpreter that executes the
// gate must be the pinned one. Exact equality, the same comparison tools/build/local-build.sh
// makes for the Mac build.
function parseActiveNode(report) {
  const rel = '.node-version';
  const text = readFile(report.root, rel);
  if (text === null) return; // parseNodeVersion already warned about the missing pin
  const pinned = text.trim();
  if (!pinned) return;
  if (process.versions.node !== pinned) {
    report.errors.push(`${rel}: running Node ${process.versions.node} but the pin is ${pinned}; activate the pinned toolchain`);
  }
}

// mac/build-app.sh is the path `npm run dist` takes, so it must run the Node guard itself:
// parseActiveNode only covers the interpreter that runs this gate.
function parseBuildAppGuard(report) {
  const rel = 'mac/build-app.sh';
  const text = readFile(report.root, rel);
  if (text === null) return report.warnings.push(`${rel}: missing`);
  if (!text.includes('scripts/check-node-version.sh')) {
    report.errors.push(`${rel}: does not run ${NODE_GUARD}; a direct npm run dist would bypass .node-version`);
  }
}

function parseGoMod(report, rel) {
  const text = readFile(report.root, rel);
  if (text === null) return report.warnings.push(`${rel}: missing`);
  const go = /^go\s+(\S+)/m.exec(text);
  if (go) addPin(report, { name: 'go', label: 'go', value: go[1], file: rel });
  for (const line of text.split('\n')) {
    if (/\/\/\s*indirect/.test(line)) continue;
    const m = /^\s*([A-Za-z0-9.\-/]+)\s+(v\S+)\s*$/.exec(line);
    if (m) addPin(report, { name: `go-module ${m[1]}`, label: m[1], value: m[2], file: rel });
  }
}

function parseWorkflow(report, rel) {
  const text = readFile(report.root, rel);
  if (text === null) return;
  for (const m of text.matchAll(/java-version:\s*['"]?([^'"\s#]+)/g)) {
    addPin(report, { name: 'java-version', label: 'java-version', value: m[1], file: rel });
  }
  for (const m of text.matchAll(/node-version:\s*['"]?([^'"\s#]+)/g)) {
    addPin(report, { name: 'node-version', label: 'node-version', value: m[1], file: rel });
  }
  for (const m of text.matchAll(/node-version-file:\s*(\S+)/g)) {
    const target = m[1];
    const value = readFile(report.root, target);
    if (value === null) report.errors.push(`${rel}: node-version-file ${target} does not exist`);
    else addPin(report, { name: 'node-version', label: `node-version-file ${target}`, value: value.trim(), file: rel });
  }
  for (const m of text.matchAll(/go-version-file:\s*(\S+)/g)) {
    const target = m[1];
    const targetText = readFile(report.root, target);
    const go = targetText && /^go\s+(\S+)/m.exec(targetText);
    if (!go) report.errors.push(`${rel}: go-version-file ${target} has no go directive`);
    else addPin(report, { name: 'go', label: `go-version-file ${target}`, value: go[1], file: rel });
  }
  for (const m of text.matchAll(/sdkmanager\s+([^\n]+)/g)) {
    for (const pkg of m[1].matchAll(/([A-Za-z-]+);([^"\s]+)/g)) {
      const [, type, value] = pkg;
      if (type === 'platforms') {
        addPin(report, { name: 'android-platform', label: `platforms;${value}`, value, kind: 'sku', file: rel });
      } else {
        addPin(report, { name: type, label: type, value, file: rel });
      }
    }
  }
}

// Every exact pin with the same name must hold one value; every platform pin must hold one
// API level after normalization. Semver pins are deliberately left out.
function crossCheck(report) {
  const groups = new Map();
  for (const pin of report.pins) {
    if (pin.kind === 'semver') continue;
    const key = `${pin.kind}:${pin.name}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(pin);
  }
  for (const pins of groups.values()) {
    if (pins.length < 2) continue;
    if (pins[0].kind === 'sku') {
      const keys = pins.map((pin) => skuKey(pin.value));
      if (keys.some((key) => key === null)) {
        report.errors.push(`android-platform: cannot read an API level from ${pins.map((pin) => `${pin.value} (${pin.file})`).join(', ')}`);
      } else if (new Set(keys).size > 1) {
        report.errors.push(`android-platform disagrees: ${pins.map((pin) => `${pin.value} -> ${skuKey(pin.value)} (${pin.file})`).join(' != ')}`);
      }
    } else if (new Set(pins.map((pin) => pin.value.trim())).size > 1) {
      report.errors.push(`${pins[0].name} disagrees: ${pins.map((pin) => `${pin.value} (${pin.file})`).join(' != ')}`);
    }
  }
}

function listWorkflows(root) {
  const dir = path.join(root, '.github', 'workflows');
  try {
    return fs.readdirSync(dir).filter((name) => /\.ya?ml$/.test(name)).sort().map((name) => `.github/workflows/${name}`);
  } catch {
    return [];
  }
}

function runCheck(root) {
  const report = { root, pins: [], warnings: [], errors: [] };
  parseGradlePlugins(report, 'android/build.gradle.kts');
  parseGradlePlugins(report, 'android-tv/build.gradle.kts');
  parseWrapper(report, 'android/gradle/wrapper/gradle-wrapper.properties');
  parseWrapper(report, 'android-tv/gradle/wrapper/gradle-wrapper.properties');
  parseAndroidApp(report, 'android/app/build.gradle.kts', 'android');
  parseAndroidApp(report, 'android-tv/app/build.gradle.kts', 'android-tv');
  parseNodeVersion(report);
  parseActiveNode(report);
  parseBuildAppGuard(report);
  parseGoMod(report, 'network/go.mod');
  for (const rel of listWorkflows(root)) parseWorkflow(report, rel);
  crossCheck(report);
  return report;
}

function format(report) {
  const lines = [`toolchain-pins: ${report.root}`];
  for (const pin of report.pins) {
    const value = pin.kind === 'sku' && skuKey(pin.value) ? `${pin.value} -> ${skuKey(pin.value)}` : pin.value;
    const label = pin.label && pin.label !== pin.name ? ` ${pin.label}` : '';
    lines.push(`  ${pin.kind.padEnd(6)} ${pin.name} = ${value}  [${pin.file}${label}]`);
  }
  for (const warning of report.warnings) lines.push(`  warn   ${warning}`);
  for (const error of report.errors) lines.push(`  error  ${error}`);
  const warnings = `${report.warnings.length} warning${report.warnings.length === 1 ? '' : 's'}`;
  if (report.errors.length) {
    lines.push(`toolchain-pins: FAIL (${report.errors.length} error${report.errors.length === 1 ? '' : 's'}, ${warnings})`);
  } else {
    lines.push(`toolchain-pins: ok (${report.pins.length} pins, ${warnings})`);
  }
  return lines.join('\n');
}

const FIXTURE_CHECKSUM = GRADLE_SHA256['9.8.1'];

function fixtureWorkflow({ platform = 'android-37', ndk = '29.0.14206865', extra = '' } = {}) {
  return [
    'jobs:',
    '  test:',
    '    steps:',
    '      - uses: actions/setup-node@v4',
    '        with:',
    '          node-version-file: .node-version',
    '      - uses: actions/setup-java@v4',
    '        with:',
    '          java-version: 21',
    '      - name: Install Android NDK',
    `        run: sdkmanager "platforms;${platform}" "build-tools;37.0.0" "ndk;${ndk}"`,
    extra
  ].join('\n');
}

function fixtureWrapper({ checksum = FIXTURE_CHECKSUM, distribution = '9.8.1' } = {}) {
  return [
    'distributionBase=GRADLE_USER_HOME',
    'distributionPath=wrapper/dists',
    `distributionUrl=https\\://services.gradle.org/distributions/gradle-${distribution}-bin.zip`,
    checksum === null ? null : `distributionSha256Sum=${checksum}`,
    'zipStoreBase=GRADLE_USER_HOME',
    'zipStorePath=wrapper/dists',
    ''
  ].filter((line) => line !== null).join('\n');
}

const FIXTURE = {
  'android/build.gradle.kts': [
    'plugins {',
    '    id("com.android.application") version "9.4.1" apply false',
    '    id("org.jetbrains.kotlin.plugin.compose") version "2.4.21" apply false',
    '}',
    ''
  ].join('\n'),
  'android-tv/build.gradle.kts': [
    'plugins {',
    '    id("com.android.application") version "9.4.1" apply false',
    '}',
    ''
  ].join('\n'),
  'android/gradle/wrapper/gradle-wrapper.properties': fixtureWrapper(),
  'android-tv/gradle/wrapper/gradle-wrapper.properties': fixtureWrapper(),
  'android/app/build.gradle.kts': [
    'android {',
    '    compileSdk = 37',
    '    ndkVersion = "29.0.14206865"',
    '    defaultConfig {',
    '        minSdk = 29',
    '        targetSdk = 36',
    '    }',
    '}',
    ''
  ].join('\n'),
  'android-tv/app/build.gradle.kts': [
    'android {',
    '    compileSdk = 37',
    '    defaultConfig {',
    '        minSdk = 24',
    '        targetSdk = 36',
    '    }',
    '}',
    ''
  ].join('\n'),
  '.node-version': `${process.versions.node}\n`,
  'network/go.mod': [
    'module twindesk.local/embedded',
    '',
    'go 1.27.4',
    '',
    'require (',
    '\tgolang.org/x/sys v0.49.0',
    '\ttailscale.com v1.104.7',
    ')',
    ''
  ].join('\n'),
  '.github/workflows/test.yml': fixtureWorkflow(),
  'mac/build-app.sh': '#!/bin/sh\nsh scripts/check-node-version.sh\n'
};

function writeTree(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

function selfTest() {
  const failures = [];
  const expect = (name, actual, wanted) => {
    if (actual !== wanted) failures.push(`${name}: ${JSON.stringify(actual)} != ${JSON.stringify(wanted)}`);
  };

  expect('classify floating major', classify('22'), 'semver');
  expect('classify range', classify('>=22 <23'), 'semver');
  expect('classify exact node', classify('22.24.0'), 'exact');
  expect('classify exact NDK', classify('29.0.14206865'), 'exact');
  expect('SKU alias is one API level', skuKey('android-37'), skuKey('android-37.0'));

  const cases = [
    { name: 'base', exit: 0, includes: ['toolchain-pins: ok'] },
    {
      name: 'exact-pin-mismatch',
      files: { '.github/workflows/test.yml': fixtureWorkflow({ ndk: '29.0.99999999' }) },
      exit: 1,
      includes: ['ndk disagrees', '29.0.99999999']
    },
    {
      name: 'semver-floating',
      files: { '.github/workflows/test.yml': fixtureWorkflow({ extra: '          node-version: 22' }) },
      exit: 0,
      includes: ['semver node-version = 22']
    },
    {
      name: 'active-node-mismatch',
      files: { '.node-version': '0.0.1\n' },
      exit: 1,
      includes: ['running Node', 'pin is 0.0.1']
    },
    {
      name: 'buildapp-guard-removed',
      files: { 'mac/build-app.sh': '#!/bin/sh\n' },
      exit: 1,
      includes: ['does not run mac/scripts/check-node-version.sh']
    },
    {
      name: 'sku-alias',
      files: { '.github/workflows/test.yml': fixtureWorkflow({ platform: 'android-37.0' }) },
      exit: 0,
      includes: ['android-37.0 -> android-37']
    },
    {
      name: 'checksum-mismatch',
      files: { 'android/gradle/wrapper/gradle-wrapper.properties': fixtureWrapper({ checksum: '0'.repeat(64) }) },
      exit: 1,
      includes: ['does not match the published gradle-9.8.1 digest']
    },
    {
      name: 'checksum-malformed',
      files: { 'android/gradle/wrapper/gradle-wrapper.properties': fixtureWrapper({ checksum: 'deadbeef' }) },
      exit: 1,
      includes: ['not 64 lowercase hex']
    },
    {
      name: 'checksum-absent',
      files: { 'android/gradle/wrapper/gradle-wrapper.properties': fixtureWrapper({ checksum: null }) },
      exit: 0,
      includes: ['warn', 'distributionSha256Sum is absent']
    }
  ];

  for (const testCase of cases) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `toolchain-pins-${testCase.name}-`));
    try {
      writeTree(dir, { ...FIXTURE, ...testCase.files });
      const run = spawnSync(process.execPath, [__filename, '--root', dir], { encoding: 'utf8' });
      const code = run.status === null ? `signal ${run.signal}` : run.status;
      let ok = code === testCase.exit;
      if (ok) {
        for (const needle of testCase.includes || []) {
          if (!run.stdout.includes(needle)) {
            ok = false;
            failures.push(`${testCase.name}: output is missing ${JSON.stringify(needle)}`);
          }
        }
      } else {
        failures.push(`${testCase.name}: exit ${code} != ${testCase.exit}`);
      }
      console.log(`self-test ${testCase.name}: exit ${code} (expected ${testCase.exit}) ${ok ? 'ok' : 'FAIL'}`);
      if (!ok) console.log(`${run.stdout}${run.stderr}`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  // The guard itself is run against a fixture pin with a stub node: the real comparison,
  // never a build. A matching stub is green; a wrong one must fail with the loud message.
  const guardPin = '9.8.7';
  const guardCases = [
    { name: 'node-guard-match', running: guardPin, exit: 0 },
    { name: 'node-guard-mismatch', running: '0.0.1', exit: 1, includes: [`build-app: activate Node ${guardPin}`] }
  ];
  for (const guardCase of guardCases) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `toolchain-pins-${guardCase.name}-`));
    try {
      writeTree(dir, {
        '.node-version': `${guardPin}\n`,
        'bin/node': `#!/bin/sh\nprintf '%s\\n' '${guardCase.running}'\n`,
        [NODE_GUARD]: fs.readFileSync(path.join(REAL_ROOT, NODE_GUARD), 'utf8')
      });
      fs.chmodSync(path.join(dir, 'bin/node'), 0o755);
      const run = spawnSync('sh', [path.join(dir, NODE_GUARD)], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${path.join(dir, 'bin')}${path.delimiter}${process.env.PATH}` }
      });
      const code = run.status === null ? `signal ${run.signal}` : run.status;
      let ok = code === guardCase.exit;
      if (ok) {
        for (const needle of guardCase.includes || []) {
          if (!run.stderr.includes(needle)) {
            ok = false;
            failures.push(`${guardCase.name}: output is missing ${JSON.stringify(needle)}`);
          }
        }
      } else {
        failures.push(`${guardCase.name}: exit ${code} != ${guardCase.exit}`);
      }
      console.log(`self-test ${guardCase.name}: exit ${code} (expected ${guardCase.exit}) ${ok ? 'ok' : 'FAIL'}`);
      if (!ok) console.log(`${run.stdout}${run.stderr}`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  if (failures.length) {
    console.log(`toolchain-pins: self-test FAIL\n  ${failures.join('\n  ')}`);
    process.exitCode = 1;
  } else {
    console.log('toolchain-pins: self-test ok');
  }
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) return selfTest();
  let root = REAL_ROOT;
  const at = args.indexOf('--root');
  if (at >= 0) {
    if (!args[at + 1]) {
      console.error('toolchain-pins: --root needs a directory');
      process.exitCode = 1;
      return;
    }
    root = path.resolve(args[at + 1]);
  }
  if (!fs.existsSync(root)) {
    console.error(`toolchain-pins: ${root} does not exist`);
    process.exitCode = 1;
    return;
  }
  const report = runCheck(root);
  console.log(format(report));
  if (report.errors.length) process.exitCode = 1;
}

main();

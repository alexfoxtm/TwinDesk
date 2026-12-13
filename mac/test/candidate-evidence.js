// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Candidate evidence verifier: one JSON file for a candidate build is refused unless all hold:
//   - source.sha and source.tree are this checkout's HEAD and HEAD^{tree};
//   - targets is a non-empty object naming the targets the candidate covers (mac, ios, android
//     or tv). Only the targets it names are checked; an absent target is not required, and the
//     accepted line says which are covered;
//   - each target names its own artifact file (one file cannot stand for two targets) and its
//     own sha256, which is the digest of that file, and its own build and variant, which are
//     read from that artifact's own metadata: an XML Info.plist (CFBundleVersion and
//     CFBundleShortVersionString) for mac and ios, aapt-style badging (versionCode and
//     versionName) for android and tv. The build must be ios/ForkBuild.xcconfig at the source
//     commit (an APK's versionCode is 100000 more) and the variant must be the metadata's;
//   - recovery is a Git ref to a separate previous commit: it resolves, is neither HEAD nor the
//     candidate, and is an ancestor of the candidate. A local artifact copy is refused.
// Artifact paths resolve against the evidence file's directory (absolute paths as they are).
// Run with: node mac/test/candidate-evidence.js [evidence.json] [--repo <checkout>]
// Without an evidence file it checks a good synthetic record and the bad variants against a
// throwaway Git repository. No device, signing, install or real artifact is used; only temp
// files and temp Git metadata.
'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCHEMA = 'twindesk-candidate-evidence/2';
const TARGETS = ['mac', 'ios', 'android', 'tv'];
const APPLE_TARGETS = ['mac', 'ios'];
const BUILD_CONFIG = 'ios/ForkBuild.xcconfig';
const VERSION_CODE_OFFSET = 100000;
const HEX40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const VARIANTS = ['standard', 'full', 'debug', 'release'];
const ARTIFACT_SUFFIX = /\.(apk|aab|ipa|dmg|app|zip)$/i;

function git(repo, args) {
  const run = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
  return run.status === 0 ? run.stdout.trim() : null;
}

function digest(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function exactKeys(value, allowed, at, problems) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) problems.push(`${at}.${key} is not part of ${SCHEMA}`);
  }
}

// The synthetic artifact carries its own metadata as text. An Apple one is an XML Info.plist;
// an Android one is aapt-style badging. Only the fields the record repeats are read.
function plistString(text, key) {
  const match = new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(text);
  return match ? match[1] : null;
}

function badgingPackage(text) {
  const match = /^package: name='[^']*' versionCode='([0-9]+)' versionName='([^']*)'$/m.exec(text);
  return match ? { versionCode: Number(match[1]), versionName: match[2] } : null;
}

// The variant is the suffix of the version name; no suffix is the standard build.
function variantOf(version) {
  if (typeof version !== 'string') return null;
  const match = /^[0-9]+(?:\.[0-9]+)*(?:-([a-z]+))?$/.exec(version);
  if (!match) return null;
  return match[1] || 'standard';
}

// Returns {build, variant, problems} read from one artifact's own metadata.
function metadata(target, text) {
  if (APPLE_TARGETS.includes(target)) {
    const rawBuild = plistString(text, 'CFBundleVersion');
    const version = plistString(text, 'CFBundleShortVersionString');
    const problems = [];
    const build = /^[1-9][0-9]*$/.test(rawBuild || '') ? Number(rawBuild) : null;
    if (build === null) problems.push('Info.plist has no CFBundleVersion');
    const variant = variantOf(version);
    if (variant === null) problems.push('Info.plist has no version-name variant');
    return { build, variant, problems };
  }
  const pkg = badgingPackage(text);
  if (!pkg) return { build: null, variant: null, problems: ['badging has no package line with versionCode and versionName'] };
  const problems = [];
  const build = pkg.versionCode >= VERSION_CODE_OFFSET ? pkg.versionCode - VERSION_CODE_OFFSET : null;
  if (build === null) problems.push(`versionCode ${pkg.versionCode} is not ${VERSION_CODE_OFFSET} + build`);
  const variant = variantOf(pkg.versionName);
  if (variant === null) problems.push('badging has no version-name variant');
  return { build, variant, problems };
}

// Returns every reason one target's record does not describe its own artifact; empty means it does.
function verifyTarget(target, entry, { baseDir, head, expectedBuild, artifactPaths }) {
  const problems = [];
  const at = `targets.${target}`;
  if (!isObject(entry)) return [`${at} must be an object`];
  exactKeys(entry, ['artifact', 'build', 'variant'], at, problems);

  let meta = null;
  if (!isObject(entry.artifact)) {
    problems.push(`${at}.artifact must be an object`);
  } else {
    exactKeys(entry.artifact, ['path', 'sha256'], `${at}.artifact`, problems);
    const artifactPath = entry.artifact.path;
    if (typeof artifactPath !== 'string' || artifactPath === '') {
      problems.push(`${at}.artifact.path must be a file path`);
    } else {
      const file = path.resolve(baseDir, artifactPath);
      if (artifactPaths.has(file)) problems.push(`${at}.artifact.path ${artifactPath} is another target's artifact`);
      artifactPaths.add(file);
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        problems.push(`${at}.artifact.path ${artifactPath} does not exist`);
      } else {
        if (typeof entry.artifact.sha256 !== 'string' || !HEX64.test(entry.artifact.sha256)) {
          problems.push(`${at}.artifact.sha256 must be a lowercase sha256 digest`);
        } else if (digest(file) !== entry.artifact.sha256) {
          problems.push(`${at}.artifact.sha256 ${entry.artifact.sha256} is not the digest of ${artifactPath} (${digest(file)})`);
        }
        meta = metadata(target, fs.readFileSync(file, 'utf8'));
        for (const problem of meta.problems) problems.push(`${at}: ${problem}`);
      }
    }
  }

  if (!Number.isInteger(entry.build) || entry.build < 1) {
    problems.push(`${at}.build must be a positive integer`);
  } else {
    if (expectedBuild !== null && entry.build !== expectedBuild) {
      problems.push(`${at}.build ${entry.build} disagrees with ${BUILD_CONFIG} ${expectedBuild} at ${head}`);
    }
    if (meta && meta.build !== null && entry.build !== meta.build) {
      problems.push(`${at}.build ${entry.build} is not the artifact metadata build ${meta.build}`);
    }
  }
  if (meta && meta.build !== null && expectedBuild !== null && meta.build !== expectedBuild) {
    problems.push(`${at}: artifact metadata build ${meta.build} is not ${BUILD_CONFIG} ${expectedBuild} at ${head}`);
  }

  if (!VARIANTS.includes(entry.variant)) {
    problems.push(`${at}.variant must be one of ${VARIANTS.join(', ')}`);
  } else if (meta && meta.variant !== null && entry.variant !== meta.variant) {
    problems.push(`${at}.variant ${entry.variant} is not the artifact metadata variant ${meta.variant}`);
  }
  return problems;
}

// Returns every reason the recovery cannot be the separate previous commit; empty means it can.
// The candidate is the evidence source, so HEAD and the candidate are both refused, as is a
// descendant, an unrelated commit, a missing ref and any local artifact copy.
function verifyRecovery(recovery, { repo, baseDir, candidate, head }) {
  const problems = [];
  if (typeof recovery !== 'string' || recovery.trim() === '') {
    return ['recovery must be a Git ref to a separate previous commit'];
  }
  if (path.isAbsolute(recovery) ||
    fs.existsSync(path.resolve(repo, recovery)) ||
    fs.existsSync(path.resolve(baseDir, recovery))) {
    return [`recovery ${recovery} is a local copy, not a Git commit`];
  }
  if (ARTIFACT_SUFFIX.test(recovery)) {
    return [`recovery ${recovery} is an artifact, not a Git commit`];
  }
  const resolved = git(repo, ['rev-parse', '--verify', '--quiet', `${recovery}^{commit}`]);
  if (!resolved) {
    problems.push(`recovery ${recovery} does not resolve to a commit in ${repo}`);
  } else if (resolved === head || resolved === candidate) {
    problems.push(`recovery ${recovery} is HEAD or the candidate itself (${resolved}), not a separate previous commit`);
  } else if (typeof candidate === 'string' && HEX40.test(candidate)) {
    const ancestor = spawnSync('git', ['-C', repo, 'merge-base', '--is-ancestor', resolved, candidate], { encoding: 'utf8' });
    if (ancestor.status !== 0) {
      problems.push(`recovery ${recovery} (${resolved}) is not an ancestor of the candidate ${candidate}`);
    }
  }
  return problems;
}

// Returns every reason the record cannot describe this candidate; empty means accepted.
function verifyRecord(record, { repo, baseDir }) {
  const problems = [];
  if (!isObject(record)) return ['evidence must be one JSON object'];
  exactKeys(record, ['schema', 'source', 'targets', 'recovery'], 'evidence', problems);
  if (record.schema !== SCHEMA) problems.push(`evidence.schema must be ${SCHEMA}`);

  const head = git(repo, ['rev-parse', '--verify', 'HEAD^{commit}']);
  const headTree = git(repo, ['rev-parse', '--verify', 'HEAD^{tree}']);
  if (!head || !headTree) problems.push(`${repo} is not a Git checkout with a HEAD commit`);

  if (!isObject(record.source)) {
    problems.push('source must be an object');
  } else {
    exactKeys(record.source, ['sha', 'tree'], 'source', problems);
    if (typeof record.source.sha !== 'string' || !HEX40.test(record.source.sha)) {
      problems.push('source.sha must be a lowercase 40-hex commit id');
    } else if (head && record.source.sha !== head) {
      problems.push(`source.sha ${record.source.sha} is not HEAD ${head}`);
    }
    if (typeof record.source.tree !== 'string' || !HEX40.test(record.source.tree)) {
      problems.push('source.tree must be a lowercase 40-hex tree id');
    } else if (headTree && record.source.tree !== headTree) {
      problems.push(`source.tree ${record.source.tree} is not HEAD^{tree} ${headTree}`);
    }
  }

  let expectedBuild = null;
  if (head) {
    const config = git(repo, ['show', `${head}:${BUILD_CONFIG}`]);
    const match = config === null ? null : /^CURRENT_PROJECT_VERSION = ([1-9][0-9]{0,3})$/m.exec(config);
    if (!match) problems.push(`${BUILD_CONFIG} at ${head} has no CURRENT_PROJECT_VERSION`);
    else expectedBuild = Number(match[1]);
  }

  const artifactPaths = new Set();
  if (!isObject(record.targets) || Object.keys(record.targets).length === 0) {
    problems.push('targets must be a non-empty object naming the targets the candidate covers');
  } else {
    for (const target of Object.keys(record.targets)) {
      if (!TARGETS.includes(target)) problems.push(`targets.${target} is not a target (${TARGETS.join(', ')})`);
    }
    for (const target of TARGETS) {
      if (Object.prototype.hasOwnProperty.call(record.targets, target)) {
        problems.push(...verifyTarget(target, record.targets[target], { baseDir, head, expectedBuild, artifactPaths }));
      }
    }
  }

  if (record.recovery === undefined) {
    problems.push('recovery must be a Git ref to a separate previous commit');
  } else {
    const candidate = isObject(record.source) && typeof record.source.sha === 'string' ? record.source.sha : null;
    problems.push(...verifyRecovery(record.recovery, { repo, baseDir, candidate, head }));
  }
  return problems;
}

function usage() {
  return 'usage: node mac/test/candidate-evidence.js [evidence.json] [--repo <checkout>]';
}

function parseArgs(argv) {
  const options = { evidence: null, repo: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo') {
      options.repo = argv[++i];
      if (!options.repo) throw Error(usage());
    } else if (argv[i].startsWith('--') || options.evidence !== null) {
      throw Error(usage());
    } else {
      options.evidence = argv[i];
    }
  }
  return options;
}

// A throwaway checkout with a previous release, a candidate and an unrelated side commit, so
// recovery is checked the same way in a full and a shallow clone of the real repository.
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'candidate-evidence-'));
  try {
    const repo = path.join(dir, 'repo');
    const init = spawnSync('git', ['init', '-q', '-b', 'main', repo], { encoding: 'utf8' });
    assert.equal(init.status, 0, init.stderr);
    const at = (args) => {
      const run = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
      assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`);
      return run.stdout.trim();
    };
    at(['config', 'user.name', 'Candidate Evidence Fixture']);
    at(['config', 'user.email', 'candidate-evidence@example.invalid']);

    fs.mkdirSync(path.join(repo, 'ios'));
    fs.writeFileSync(path.join(repo, BUILD_CONFIG), 'CURRENT_PROJECT_VERSION = 167\n');
    fs.writeFileSync(path.join(repo, 'README.md'), 'previous release\n');
    at(['add', '.']);
    at(['commit', '-q', '-m', 'previous release']);
    const previous = at(['rev-parse', 'HEAD']);
    at(['tag', 'recovery-167']);

    fs.writeFileSync(path.join(repo, BUILD_CONFIG), 'CURRENT_PROJECT_VERSION = 168\n');
    fs.writeFileSync(path.join(repo, 'README.md'), 'candidate\n');
    at(['commit', '-q', '-am', 'candidate']);
    const head = at(['rev-parse', 'HEAD']);
    const tree = at(['rev-parse', 'HEAD^{tree}']);
    const build = 168;

    at(['checkout', '-q', '-b', 'side', previous]);
    fs.writeFileSync(path.join(repo, 'side.txt'), 'unrelated work\n');
    at(['add', '.']);
    at(['commit', '-q', '-m', 'unrelated side work']);
    const side = at(['rev-parse', 'HEAD']);
    at(['checkout', '-q', 'main']);

    const plist = (buildNumber, version) => `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>CFBundleVersion</key>
  <string>${buildNumber}</string>
  <key>CFBundleShortVersionString</key>
  <string>${version}</string>
</dict>
</plist>
`;
    const badging = (versionCode, versionName) =>
      `package: name='io.github.alexfoxtm.twindesk.android' versionCode='${versionCode}' versionName='${versionName}'\n`;
    const files = {
      mac: `TwinDesk-${build}-mac.Info.plist`,
      ios: `TwinDesk-${build}-ios.Info.plist`,
      android: `TwinDesk-${build}-android.badging`,
      tv: `TwinDesk-${build}-tv.badging`,
      oldIos: `TwinDesk-${build - 1}-ios.Info.plist`,
    };
    fs.writeFileSync(path.join(dir, files.mac), plist(build, '3.3.4'));
    fs.writeFileSync(path.join(dir, files.ios), plist(build, '3.3.4-full'));
    fs.writeFileSync(path.join(dir, files.android), badging(VERSION_CODE_OFFSET + build, '3.3.4-debug'));
    fs.writeFileSync(path.join(dir, files.tv), badging(VERSION_CODE_OFFSET + build, '3.3.4'));
    fs.writeFileSync(path.join(dir, files.oldIos), plist(build - 1, '3.3.4-full'));
    const digestOf = (name) => digest(path.join(dir, name));

    const good = {
      schema: SCHEMA,
      source: { sha: head, tree },
      targets: {
        mac: { artifact: { path: files.mac, sha256: digestOf(files.mac) }, build, variant: 'standard' },
        ios: { artifact: { path: files.ios, sha256: digestOf(files.ios) }, build, variant: 'full' },
        android: { artifact: { path: files.android, sha256: digestOf(files.android) }, build, variant: 'debug' },
        tv: { artifact: { path: files.tv, sha256: digestOf(files.tv) }, build, variant: 'standard' },
      },
      // A real ref this checkout has: the previous release commit, never HEAD.
      recovery: 'recovery-167',
    };

    const variant = (change) => {
      const copy = JSON.parse(JSON.stringify(good));
      change(copy);
      return copy;
    };
    const check = (name, record, expected) => {
      const problems = verifyRecord(record, { repo, baseDir: dir });
      if (expected === null) {
        assert.deepEqual(problems, [], `${name} should be accepted`);
        return;
      }
      assert.notDeepEqual(problems, [], `${name} should be refused`);
      assert.ok(problems.some((problem) => problem.includes(expected)),
        `${name}: no problem mentions "${expected}": ${problems.join('; ')}`);
    };

    check('the good synthetic candidate', good, null);
    // Only the targets presented are checked: mac and android here, with ios and tv absent.
    check('a partial matrix', variant((r) => {
      delete r.targets.ios;
      delete r.targets.tv;
    }), null);
    check('a source from another commit', variant((r) => { r.source.sha = side; }), 'source.sha');
    const otherTree = tree.slice(0, -1) + (tree.endsWith('0') ? '1' : '0');
    check('another tree', variant((r) => { r.source.tree = otherTree; }), 'source.tree');
    check('a build from another source', variant((r) => { r.targets.ios.build = build - 1; }), 'targets.ios.build');
    check('an artifact built from another source', variant((r) => {
      r.targets.ios.artifact = { path: files.oldIos, sha256: digestOf(files.oldIos) };
    }), `metadata build ${build - 1} is not`);
    check('a variant that differs from its artifact', variant((r) => { r.targets.ios.variant = 'standard'; }), 'targets.ios.variant');
    check('a digest from another file', variant((r) => { r.targets.mac.artifact.sha256 = digestOf(files.ios); }), 'sha256');
    check("another target's artifact file", variant((r) => {
      r.targets.ios.artifact = { path: files.mac, sha256: digestOf(files.mac) };
    }), "another target's artifact");
    check('a missing artifact', variant((r) => { r.targets.mac.artifact.path = 'missing.dmg'; }), 'does not exist');
    check('an unknown target', variant((r) => { r.targets.watch = r.targets.mac; }), 'not a target');
    check('no targets', variant((r) => { r.targets = {}; }), 'non-empty');
    check('a target without a build', variant((r) => { delete r.targets.tv.build; }), 'targets.tv.build');
    check('the Android version code as a build', variant((r) => {
      r.targets.android.build = VERSION_CODE_OFFSET + build;
    }), 'targets.android.build');
    check('a recovery at HEAD', variant((r) => { r.recovery = 'HEAD'; }), 'not a separate previous commit');
    check('a recovery at the candidate', variant((r) => { r.recovery = head; }), 'not a separate previous commit');
    check('a recovery that is not an ancestor', variant((r) => { r.recovery = side; }), 'not an ancestor');
    check('a recovery ref that does not resolve', variant((r) => {
      r.recovery = 'refs/tags/twindesk-candidate-no-such-ref';
    }), 'does not resolve');
    check('a recovery that is a local copy', variant((r) => { r.recovery = files.mac; }), 'local copy');
    check('a spare APK as recovery', variant((r) => { r.recovery = 'TwinDesk-spare.apk'; }), 'not a Git commit');

    const write = (name, record) => {
      const file = path.join(dir, name);
      fs.writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
      return file;
    };
    const run = (file) => spawnSync(process.execPath, [__filename, file, '--repo', repo], { encoding: 'utf8' });
    const accepted = run(write('good.json', good));
    assert.equal(accepted.status, 0, accepted.stderr);
    assert.match(accepted.stdout, /accepted/);
    assert.match(accepted.stdout, /targets: mac, ios, android, tv/);
    const partial = run(write('partial.json', variant((r) => {
      delete r.targets.ios;
      delete r.targets.tv;
    })));
    assert.equal(partial.status, 0, partial.stderr);
    assert.match(partial.stdout, /targets: mac, android/);
    const refused = run(write('refused.json', variant((r) => { r.targets.mac.artifact.sha256 = digestOf(files.ios); })));
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /refused/);
    assert.match(refused.stderr, /sha256/);
    const recoveryRefused = run(write('recovery-refused.json', variant((r) => { r.recovery = 'HEAD'; })));
    assert.equal(recoveryRefused.status, 1, recoveryRefused.stdout);
    assert.match(recoveryRefused.stderr, /not a separate previous commit/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('candidate-evidence: ok');
}

function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (options.evidence === null) {
    fixture();
    return 0;
  }
  const file = path.resolve(options.evidence);
  let record;
  try {
    record = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    console.error(`candidate-evidence: refused ${options.evidence}: ${error.message}`);
    return 1;
  }
  const problems = verifyRecord(record, { repo: path.resolve(options.repo || process.cwd()), baseDir: path.dirname(file) });
  if (problems.length) {
    console.error(`candidate-evidence: refused ${options.evidence}`);
    for (const problem of problems) console.error(`  - ${problem}`);
    return 1;
  }
  const covered = TARGETS.filter((target) => isObject(record.targets) &&
    Object.prototype.hasOwnProperty.call(record.targets, target));
  console.log(`candidate-evidence: accepted ${options.evidence} (targets: ${covered.join(', ')})`);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

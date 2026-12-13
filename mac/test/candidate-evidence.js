// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Candidate evidence verifier: one JSON file for a candidate build is refused unless all hold:
//   - source.sha and source.tree are this checkout's HEAD and HEAD^{tree};
//   - builds.mac, builds.ios, builds.android and builds.tv are the source commit's
//     ios/ForkBuild.xcconfig CURRENT_PROJECT_VERSION (Android's versionCode is 100000 more);
//   - every artifact's sha256 is the digest of the file at its path, and the path exists;
//   - rollback names the previous installed build and its kept artifact, which still exists;
//   - when present, passport agrees with the record and the repository: its source is HEAD and
//     HEAD^{tree}, its builds are ForkBuild per target, its variant is standard/full/debug/release,
//     its artifact is a candidate artifact with that sha256, and its recovery is a Git ref (a tag,
//     branch or bundle ref - never a local copy) that resolves in the checkout.
// Artifact paths resolve against the evidence file's directory (absolute paths as they are).
// Run with: node mac/test/candidate-evidence.js [evidence.json] [--repo <checkout>]
// Without an evidence file it checks a good synthetic record and the bad variants. No device,
// signing, install or real artifact is used; only temp files.
'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCHEMA = 'twindesk-candidate-evidence/1';
const TARGETS = ['mac', 'ios', 'android', 'tv'];
const BUILD_CONFIG = 'ios/ForkBuild.xcconfig';
const HEX40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const VARIANTS = ['standard', 'full', 'debug', 'release'];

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

function resolvesRef(repo, ref) {
  const run = spawnSync('git', ['-C', repo, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { encoding: 'utf8' });
  return run.status === 0;
}

// Returns every reason the passport cannot describe this candidate; empty means accepted.
// The passport repeats the record's identity so a mixed file (source from one commit, artifact
// from another) is refused instead of trusted.
function verifyPassport(passport, { repo, baseDir, record, head, headTree, expectedBuild }) {
  const problems = [];
  if (!isObject(passport)) return ['passport must be an object'];
  exactKeys(passport, ['source', 'builds', 'variant', 'artifact', 'recovery'], 'passport', problems);
  const recordedSource = isObject(record.source) ? record.source : {};

  if (!isObject(passport.source)) {
    problems.push('passport.source must be an object');
  } else {
    exactKeys(passport.source, ['sha', 'tree'], 'passport.source', problems);
    if (typeof passport.source.sha !== 'string' || !HEX40.test(passport.source.sha)) {
      problems.push('passport.source.sha must be a lowercase 40-hex commit id');
    } else {
      if (head && passport.source.sha !== head) {
        problems.push(`passport.source.sha ${passport.source.sha} is not HEAD ${head}`);
      }
      if (typeof recordedSource.sha === 'string' && passport.source.sha !== recordedSource.sha) {
        problems.push(`passport.source.sha ${passport.source.sha} is not the evidence source ${recordedSource.sha}`);
      }
    }
    if (typeof passport.source.tree !== 'string' || !HEX40.test(passport.source.tree)) {
      problems.push('passport.source.tree must be a lowercase 40-hex tree id');
    } else {
      if (headTree && passport.source.tree !== headTree) {
        problems.push(`passport.source.tree ${passport.source.tree} is not HEAD^{tree} ${headTree}`);
      }
      if (typeof recordedSource.tree === 'string' && passport.source.tree !== recordedSource.tree) {
        problems.push(`passport.source.tree ${passport.source.tree} is not the evidence tree ${recordedSource.tree}`);
      }
    }
  }

  if (!isObject(passport.builds)) {
    problems.push('passport.builds must be an object');
  } else {
    for (const key of Object.keys(passport.builds)) {
      if (!TARGETS.includes(key)) problems.push(`passport.builds.${key} is not a target (${TARGETS.join(', ')})`);
    }
    const recordedBuilds = isObject(record.builds) ? record.builds : {};
    for (const target of TARGETS) {
      const build = passport.builds[target];
      if (!Number.isInteger(build) || build < 1) {
        problems.push(`passport.builds.${target} must be a positive integer`);
        continue;
      }
      if (expectedBuild !== null && build !== expectedBuild) {
        problems.push(`passport.builds.${target} ${build} disagrees with ${BUILD_CONFIG} ${expectedBuild} at ${head}`);
      }
      if (Number.isInteger(recordedBuilds[target]) && build !== recordedBuilds[target]) {
        problems.push(`passport.builds.${target} ${build} is not the evidence build ${recordedBuilds[target]}`);
      }
    }
  }

  if (!VARIANTS.includes(passport.variant)) {
    problems.push(`passport.variant must be one of ${VARIANTS.join(', ')}`);
  }

  if (!isObject(passport.artifact)) {
    problems.push('passport.artifact must be an object');
  } else {
    exactKeys(passport.artifact, ['path', 'sha256'], 'passport.artifact', problems);
    const artifactPath = passport.artifact.path;
    if (typeof artifactPath !== 'string' || artifactPath === '') {
      problems.push('passport.artifact.path must be a file path');
    } else {
      const file = path.resolve(baseDir, artifactPath);
      const recorded = Array.isArray(record.artifacts)
        ? record.artifacts.find((artifact) => isObject(artifact) && typeof artifact.path === 'string' &&
          path.resolve(baseDir, artifact.path) === file)
        : undefined;
      if (!recorded) {
        problems.push(`passport.artifact.path ${artifactPath} is not one of the candidate artifacts`);
      } else if (recorded.sha256 !== passport.artifact.sha256) {
        problems.push(`passport.artifact.sha256 ${passport.artifact.sha256} is not the candidate sha256 ${recorded.sha256} for ${artifactPath}`);
      }
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        problems.push(`passport.artifact.path ${artifactPath} does not exist`);
      } else if (typeof passport.artifact.sha256 !== 'string' || !HEX64.test(passport.artifact.sha256)) {
        problems.push('passport.artifact.sha256 must be a lowercase sha256 digest');
      } else if (digest(file) !== passport.artifact.sha256) {
        problems.push(`passport.artifact.sha256 ${passport.artifact.sha256} is not the digest of ${artifactPath} (${digest(file)})`);
      }
    }
  }

  if (typeof passport.recovery !== 'string' || passport.recovery.trim() === '') {
    problems.push('passport.recovery must be a Git ref');
  } else if (path.isAbsolute(passport.recovery) ||
    fs.existsSync(path.resolve(repo, passport.recovery)) ||
    fs.existsSync(path.resolve(baseDir, passport.recovery))) {
    problems.push(`passport.recovery ${passport.recovery} is a local copy, not a Git ref`);
  } else if (!resolvesRef(repo, passport.recovery)) {
    problems.push(`passport.recovery ${passport.recovery} does not resolve in ${repo}`);
  }
  return problems;
}

// Returns every reason the record cannot describe this candidate; empty means accepted.
function verifyRecord(record, { repo, baseDir }) {
  const problems = [];
  if (!isObject(record)) return ['evidence must be one JSON object'];
  exactKeys(record, ['schema', 'source', 'builds', 'artifacts', 'rollback', 'passport'], 'evidence', problems);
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

  const buildNumbers = [];
  if (!isObject(record.builds)) {
    problems.push('builds must be an object');
  } else {
    for (const key of Object.keys(record.builds)) {
      if (!TARGETS.includes(key)) problems.push(`builds.${key} is not a target (${TARGETS.join(', ')})`);
    }
    for (const target of TARGETS) {
      const build = record.builds[target];
      if (!Number.isInteger(build) || build < 1) {
        problems.push(`builds.${target} must be a positive integer`);
        continue;
      }
      buildNumbers.push(build);
      if (expectedBuild !== null && build !== expectedBuild) {
        problems.push(`builds.${target} ${build} disagrees with ${BUILD_CONFIG} ${expectedBuild} at ${head}`);
      }
    }
  }

  const artifactPaths = new Set();
  if (!Array.isArray(record.artifacts) || record.artifacts.length === 0) {
    problems.push('artifacts must be a non-empty array');
  } else {
    record.artifacts.forEach((artifact, index) => {
      const at = `artifacts[${index}]`;
      if (!isObject(artifact)) {
        problems.push(`${at} must be an object`);
        return;
      }
      exactKeys(artifact, ['target', 'path', 'sha256'], at, problems);
      if (!TARGETS.includes(artifact.target)) problems.push(`${at}.target must be one of ${TARGETS.join(', ')}`);
      if (typeof artifact.path !== 'string' || artifact.path === '') {
        problems.push(`${at}.path must be a file path`);
        return;
      }
      const file = path.resolve(baseDir, artifact.path);
      if (artifactPaths.has(file)) problems.push(`${at}.path ${artifact.path} appears twice`);
      artifactPaths.add(file);
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        problems.push(`${at}.path ${artifact.path} does not exist`);
      } else if (typeof artifact.sha256 !== 'string' || !HEX64.test(artifact.sha256)) {
        problems.push(`${at}.sha256 must be a lowercase sha256 digest`);
      } else if (digest(file) !== artifact.sha256) {
        problems.push(`${at}.sha256 ${artifact.sha256} is not the digest of ${artifact.path} (${digest(file)})`);
      }
    });
  }

  if (!isObject(record.rollback)) {
    problems.push('rollback must be an object');
  } else {
    exactKeys(record.rollback, ['label', 'build', 'artifact'], 'rollback', problems);
    const oldest = buildNumbers.length === TARGETS.length ? Math.min(...buildNumbers) : null;
    if (!Number.isInteger(record.rollback.build) || record.rollback.build < 1) {
      problems.push('rollback.build must be a positive integer');
    } else if (oldest !== null && record.rollback.build >= oldest) {
      problems.push(`rollback.build ${record.rollback.build} is not older than the candidate build ${oldest}`);
    }
    if (typeof record.rollback.label !== 'string' || record.rollback.label.trim() === '') {
      problems.push('rollback.label must be text');
    } else {
      if (Number.isInteger(record.rollback.build) &&
        !new RegExp(`(^|[^0-9])${record.rollback.build}([^0-9]|$)`).test(record.rollback.label)) {
        problems.push(`rollback.label does not name build ${record.rollback.build}`);
      }
      if (typeof record.rollback.artifact === 'string' && record.rollback.artifact !== '' &&
        !record.rollback.label.includes(path.basename(record.rollback.artifact))) {
        problems.push(`rollback.label does not name ${path.basename(record.rollback.artifact)}`);
      }
    }
    if (typeof record.rollback.artifact !== 'string' || record.rollback.artifact === '') {
      problems.push('rollback.artifact must be a file path');
    } else {
      const kept = path.resolve(baseDir, record.rollback.artifact);
      if (!fs.existsSync(kept) || !fs.statSync(kept).isFile()) {
        problems.push(`rollback.artifact ${record.rollback.artifact} is not kept`);
      }
      if (artifactPaths.has(kept)) {
        problems.push(`rollback.artifact ${record.rollback.artifact} is also a candidate artifact`);
      }
    }
  }

  if (record.passport !== undefined) {
    problems.push(...verifyPassport(record.passport, { repo, baseDir, record, head, headTree, expectedBuild }));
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

function fixture(repo) {
  repo = path.resolve(repo);
  const head = git(repo, ['rev-parse', '--verify', 'HEAD^{commit}']);
  const tree = git(repo, ['rev-parse', '--verify', 'HEAD^{tree}']);
  assert.ok(head && tree, `${repo} is not a Git checkout`);
  const config = git(repo, ['show', `${head}:${BUILD_CONFIG}`]);
  const build = Number(/^CURRENT_PROJECT_VERSION = ([1-9][0-9]{0,3})$/m.exec(config)[1]);
  assert.ok(Number.isInteger(build) && build > 1, `${BUILD_CONFIG} at ${head} has no previous build`);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'candidate-evidence-'));
  try {
    const files = {
      mac: `TwinDesk-${build}-mac.dmg`,
      ios: `TwinDesk-${build}-ios.ipa`,
      android: `TwinDesk-${build}-android.apk`,
      tv: `TwinDesk-${build}-tv.apk`,
      previous: 'TwinDesk-previous-mac.dmg',
    };
    for (const [target, name] of Object.entries(files)) {
      fs.writeFileSync(path.join(dir, name), `synthetic ${target} artifact for build ${build}\n`);
    }
    const digestOf = (name) => digest(path.join(dir, name));

    const good = {
      schema: SCHEMA,
      source: { sha: head, tree },
      builds: { mac: build, ios: build, android: build, tv: build },
      artifacts: TARGETS.map((target) => ({ target, path: files[target], sha256: digestOf(files[target]) })),
      rollback: {
        label: `previous installed build ${build - 1}, kept ${files.previous}`,
        build: build - 1,
        artifact: files.previous,
      },
      passport: {
        source: { sha: head, tree },
        builds: { mac: build, ios: build, android: build, tv: build },
        variant: 'standard',
        artifact: { path: files.mac, sha256: digestOf(files.mac) },
        // A ref this checkout really has, never a local artifact copy.
        recovery: git(repo, ['rev-parse', '--symbolic-full-name', 'HEAD']) || 'HEAD',
      },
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
    // Build 171's source commit on local/twindesk-build. Only its id is compared, so a shallow
    // clone that does not have the commit still refuses it.
    check('the 171 source', variant((r) => {
      r.source.sha = '5e4cdc72025c5db0c058f1bd54a0d806134f7e6e';
    }), 'source.sha');
    // HEAD~1 is absent in a shallow clone; a SHA that is not HEAD is enough for that case.
    const foreign = git(repo, ['rev-parse', '--verify', 'HEAD~1']) || 'f'.repeat(40);
    check('another commit', variant((r) => { r.source.sha = foreign; }), 'source.sha');
    const otherTree = tree.slice(0, -1) + (tree.endsWith('0') ? '1' : '0');
    check('another tree', variant((r) => { r.source.tree = otherTree; }), 'source.tree');
    for (const wrong of [170, 171]) {
      if (wrong !== build) check(`build ${wrong}`, variant((r) => { r.builds.ios = wrong; }), 'builds.ios');
    }
    check('the Android version code', variant((r) => { r.builds.android = 100000 + build; }), 'builds.android');
    check('a missing target', variant((r) => { delete r.builds.tv; }), 'builds.tv');
    check('a digest from another file', variant((r) => { r.artifacts[0].sha256 = digestOf(files.ios); }), 'sha256');
    check('a missing artifact', variant((r) => { r.artifacts[0].path = 'missing.dmg'; }), 'does not exist');
    check('an unknown target', variant((r) => { r.artifacts[0].target = 'watch'; }), 'target');
    check('a rollback naming the candidate', variant((r) => {
      r.rollback.build = build;
      r.rollback.label = `installed build ${build}, kept ${files.previous}`;
    }), 'rollback.build');
    check('a rollback label without the build', variant((r) => {
      r.rollback.label = `previous install, kept ${files.previous}`;
    }), 'rollback.label');
    check('a rollback artifact that is gone', variant((r) => {
      r.rollback.artifact = 'gone.dmg';
      r.rollback.label = `previous installed build ${build - 1}, kept gone.dmg`;
    }), 'rollback.artifact');
    // The passport repeats one candidate's identity: a mixed record, a build from another
    // source, a missing artifact and an unknown recovery ref are each refused.
    check('a passport artifact from another candidate', variant((r) => {
      r.passport.artifact = { path: files.previous, sha256: digestOf(files.previous) };
    }), 'passport.artifact.path');
    check('a passport build that disagrees with ForkBuild', variant((r) => {
      r.passport.builds.ios = build + 1;
    }), 'passport.builds.ios');
    check('a passport artifact that is missing', variant((r) => {
      r.passport.artifact.path = 'missing.dmg';
    }), 'passport.artifact.path');
    check('a passport recovery ref that does not resolve', variant((r) => {
      r.passport.recovery = 'refs/tags/twindesk-candidate-no-such-ref';
    }), 'passport.recovery');
    check('a passport recovery that is a local copy', variant((r) => {
      r.passport.recovery = files.mac;
    }), 'local copy');
    check('a passport variant that is unknown', variant((r) => {
      r.passport.variant = 'nightly';
    }), 'passport.variant');

    const write = (name, record) => {
      const file = path.join(dir, name);
      fs.writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
      return file;
    };
    const run = (file) => spawnSync(process.execPath, [__filename, file, '--repo', repo], { encoding: 'utf8' });
    const accepted = run(write('good.json', good));
    assert.equal(accepted.status, 0, accepted.stderr);
    assert.match(accepted.stdout, /accepted/);
    const refused = run(write('refused.json', variant((r) => { r.artifacts[0].sha256 = digestOf(files.ios); })));
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /refused/);
    assert.match(refused.stderr, /sha256/);
    const passportRefused = run(write('passport-refused.json', variant((r) => {
      r.passport.recovery = 'refs/tags/twindesk-candidate-no-such-ref';
    })));
    assert.equal(passportRefused.status, 1, passportRefused.stdout);
    assert.match(passportRefused.stderr, /passport\.recovery/);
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
    // The fixture checks the checkout it lives in, not wherever it was started from.
    fixture(options.repo || path.join(__dirname, '..', '..'));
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
  console.log(`candidate-evidence: accepted ${options.evidence}`);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

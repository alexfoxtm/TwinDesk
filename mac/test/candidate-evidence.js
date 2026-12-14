// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Candidate evidence verifier: one JSON file for a candidate build is refused unless all hold:
//   - source.sha and source.tree are this checkout's HEAD and HEAD^{tree};
//   - targets is a non-empty object naming the targets the candidate covers (mac, ios, android
//     or tv). Only the targets it names are checked; an absent target is not required, and the
//     accepted line says which are covered and which are not promised;
//   - each target names its own artifact file (one file cannot stand for two targets) and its
//     own sha256, which is the digest of that file. The artifact is read as what its extension
//     claims, with a read-only parser: an .ipa or .apk must be a zip; an .ipa must hold exactly
//     one Payload/<app>.app, whose Info.plist and the Share/Broadcast extension Info.plists under
//     that exact app are read with plutil (each extension must repeat the app's bundle id
//     prefix, marketing version and build); an .apk's package line with aapt2 (or aapt); and
//     an .dmg must pass hdiutil imageinfo and hold one app whose Info.plist reports the target's
//     own bundle id and a numeric CFBundleVersion (attached read-only, never written, detached).
//     Text renamed to a package is refused;
//   - the package id the artifact reports is the target's own (a handset APK is not a TV one).
//     Its build and variant are the metadata's, the build must be ios/ForkBuild.xcconfig at the
//     source commit (an APK's versionCode is 100000 more), and the record's build and variant
//     must repeat them. A version name with no suffix is 'unknown', not 'standard': the full and
//     standard packages share one package id and version name, so neither a file name nor a
//     missing line proves the flavor. A record naming a specific variant is refused when the
//     metadata is unknown; 'unknown' is accepted only where the record asks for it. A .dmg's
//     variant stays unverified (its app has no flavor suffix); a sidecar is never accepted in
//     its place;
//   - recovery is a fully specified 40-hex commit id (not a branch, tag or HEAD) that resolves
//     to an ancestor of the candidate whose ForkBuild is lower. A local artifact copy is refused.
// Artifact paths resolve against the evidence file's directory (absolute paths as they are).
// Run with: node mac/test/candidate-evidence.js [evidence.json] [--repo <checkout>]
//           node mac/test/candidate-evidence.js --inspect <artifact>
// Without an evidence file it checks good and bad synthetic records against a throwaway Git
// repository. No device, signing, install or real artifact is used; only temp files and temp Git
// metadata. --inspect prints one artifact's parsed metadata, read-only.
'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCHEMA = 'twindesk-candidate-evidence/2';
const TARGETS = ['mac', 'ios', 'android', 'tv'];
const BUILD_CONFIG = 'ios/ForkBuild.xcconfig';
const VERSION_CODE_OFFSET = 100000;
const HEX40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const VARIANTS = ['standard', 'full', 'debug', 'release', 'unknown'];
const ARTIFACT_SUFFIX = /\.(apk|aab|ipa|dmg|app|zip)$/i;
// The one format each target ships, and the package that format must name.
const TARGET_FORMAT = { mac: '.dmg', ios: '.ipa', android: '.apk', tv: '.apk' };
const TARGET_ID = {
  mac: 'io.github.alexfoxtm.twindesk',
  ios: 'io.github.alexfoxtm.twindesk.ios',
  android: 'io.github.alexfoxtm.twindesk.android',
  tv: 'com.twindesk.tv',
};
// The extensions the iOS app embeds, each its own bundle: <app id>.<share|broadcast>.
const IOS_EXTENSIONS = ['Share', 'Broadcast'];
const MAX_BUFFER = 64 * 1024 * 1024;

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

// The variant is the suffix of the version name. No suffix is 'unknown', never 'standard': the
// full and standard packages share one package id and version name, so the metadata cannot tell
// them apart, and a missing line proves nothing either.
function variantOf(version) {
  if (typeof version !== 'string') return null;
  const match = /^[0-9]+(?:\.[0-9]+)*(?:-([a-z]+))?$/.exec(version);
  if (!match) return null;
  return match[1] || 'unknown';
}

// --- read-only artifact parsers -------------------------------------------------------------

function isZip(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(4);
    const read = fs.readSync(fd, head, 0, 4, 0);
    return read === 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
  } finally {
    fs.closeSync(fd);
  }
}

function zipEntries(file) {
  const list = spawnSync('unzip', ['-Z1', file], { encoding: 'utf8', maxBuffer: MAX_BUFFER });
  if (list.status !== 0) return null;
  return list.stdout.split('\n').map((line) => line.trim()).filter(Boolean);
}

function zipRead(file, entry) {
  const out = spawnSync('unzip', ['-p', file, entry], { maxBuffer: MAX_BUFFER });
  return out.status === 0 ? out.stdout : null;
}

// One key from an XML or binary plist on stdin, without writing the plist anywhere.
function plistValue(buffer, key) {
  const out = spawnSync('plutil', ['-extract', key, 'raw', '-o', '-', '-'], {
    input: buffer,
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
  });
  return out.status === 0 ? out.stdout.trim() : null;
}

function executable(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function which(name) {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    const file = path.join(dir, name);
    if (executable(file)) return file;
  }
  return null;
}

function androidRoots() {
  return [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT,
    path.join(os.homedir(), 'Library', 'Android', 'sdk')].filter(Boolean);
}

// aapt2 first, then aapt, from PATH or the Android SDK's newest build-tools.
function androidTool() {
  for (const name of ['aapt2', 'aapt']) {
    const found = which(name);
    if (found) return found;
  }
  for (const root of androidRoots()) {
    const buildTools = path.join(root, 'build-tools');
    if (!fs.existsSync(buildTools)) continue;
    const versions = fs.readdirSync(buildTools)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).reverse();
    for (const version of versions) {
      for (const name of ['aapt2', 'aapt']) {
        const file = path.join(buildTools, version, name);
        if (executable(file)) return file;
      }
    }
  }
  return null;
}

function androidJar() {
  for (const root of androidRoots()) {
    const platforms = path.join(root, 'platforms');
    if (!fs.existsSync(platforms)) continue;
    const versions = fs.readdirSync(platforms)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).reverse();
    for (const version of versions) {
      const jar = path.join(platforms, version, 'android.jar');
      if (fs.existsSync(jar)) return jar;
    }
  }
  return null;
}

// One receipt per artifact, the shared record schema of both parsers: the package's identity,
// then its embedded bundles (iOS only), then refusals and what could not be verified. A field a
// format cannot prove stays null and is a note, never a guess.
function receipt(format) {
  return { format, id: null, build: null, variant: null, version: null,
    extensions: [], problems: [], notes: [] };
}

// Reads one artifact as the format its extension claims. problems refuse it; notes say what a
// read-only parser could not prove. A sidecar is never read: only the artifact file itself.
function inspectArtifact(target, file) {
  const result = receipt(path.extname(file).toLowerCase());
  const wanted = TARGET_FORMAT[target];
  if (result.format !== wanted) {
    result.problems.push(`unsupported format ${result.format || '(none)'} for ${target} (expected ${wanted})`);
    return result;
  }
  if (wanted === '.ipa') inspectIosReceipt(file, result);
  else if (wanted === '.apk') inspectApkFlavor(file, result);
  else inspectMacImage(file, result);
  return result;
}

// The iOS receipt: the app bundle, then each embedded extension's own bundle and build. Refusal
// messages here are about bundles and builds; the APK flavor vocabulary is not used.
function inspectIosReceipt(file, result) {
  result.format = 'ipa';
  if (!isZip(file)) {
    result.problems.push('is not a zip archive (an .ipa is a zip holding Payload/<app>.app)');
    return;
  }
  const entries = zipEntries(file);
  if (entries === null) {
    result.problems.push('cannot list the .ipa archive');
    return;
  }
  // Discover the one app bundle exactly once; every later read is bound to this exact path.
  const apps = [...new Set(entries.map((entry) => {
    const match = /^Payload\/([^/]+\.app)(?:\/|$)/.exec(entry);
    return match === null ? null : match[1];
  }).filter(Boolean))];
  if (apps.length === 0) {
    result.problems.push('has no Payload/<app>.app');
    return;
  }
  if (apps.length > 1) {
    result.problems.push(`is ambiguous: ${apps.length} Payload/<app>.app bundles (${apps.join(', ')})`);
    return;
  }
  const app = `Payload/${apps[0]}`;
  if (!entries.includes(`${app}/Info.plist`)) {
    result.problems.push(`has no ${app}/Info.plist`);
    return;
  }
  const plist = zipRead(file, `${app}/Info.plist`);
  if (plist === null) {
    result.problems.push(`cannot read ${app}/Info.plist`);
    return;
  }
  result.id = plistValue(plist, 'CFBundleIdentifier');
  const rawBuild = plistValue(plist, 'CFBundleVersion');
  result.build = /^[1-9][0-9]*$/.test(rawBuild || '') ? Number(rawBuild) : null;
  result.version = plistValue(plist, 'CFBundleShortVersionString');
  result.variant = variantOf(result.version);
  if (result.id === null) result.problems.push('Info.plist has no CFBundleIdentifier');
  if (result.build === null) result.problems.push('Info.plist has no numeric CFBundleVersion');
  if (result.variant === null) result.problems.push('Info.plist has no version-name variant');
  inspectIosExtensions(file, entries, app, result);
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Share and Broadcast are each a bundle inside the app: both must be present under the exact
// discovered app, carry the app's bundle id with their own suffix, and repeat the app's marketing
// version and build. A missing, mismatched or elsewhere-placed one is refused even when the
// app's own Info.plist is right.
function inspectIosExtensions(file, entries, app, result) {
  for (const name of IOS_EXTENSIONS) {
    const suffix = name.toLowerCase();
    const inside = new RegExp(`^${escapeRegExp(app)}/PlugIns/${name}\\.appex/Info\\.plist$`);
    const anywhere = new RegExp(`^Payload/[^/]+\\.app/PlugIns/${name}\\.appex/Info\\.plist$`);
    const matches = entries.filter((entry) => inside.test(entry));
    const outside = entries.filter((entry) => anywhere.test(entry) && !inside.test(entry));
    const extension = { name, id: null, build: null, version: null };
    result.extensions.push(extension);
    if (outside.length) {
      result.problems.push(`${name}.appex is outside the discovered app ${app}: ${outside.join(', ')}`);
    }
    if (matches.length === 0) {
      if (!outside.length) result.problems.push(`has no ${name}.appex/Info.plist`);
      continue;
    }
    if (matches.length > 1) {
      result.problems.push(`is ambiguous: ${matches.length} ${name}.appex/Info.plist entries`);
      continue;
    }
    const plist = zipRead(file, matches[0]);
    if (plist === null) {
      result.problems.push(`cannot read ${matches[0]}`);
      continue;
    }
    extension.id = plistValue(plist, 'CFBundleIdentifier');
    extension.version = plistValue(plist, 'CFBundleShortVersionString');
    const rawBuild = plistValue(plist, 'CFBundleVersion');
    extension.build = /^[1-9][0-9]*$/.test(rawBuild || '') ? Number(rawBuild) : null;
    if (extension.id === null) {
      result.problems.push(`${name}.appex has no CFBundleIdentifier`);
    } else if (result.id === null) {
      result.notes.push(`${name}.appex bundle id not compared: the app bundle id is unknown`);
    } else if (extension.id !== `${result.id}.${suffix}`) {
      result.problems.push(`${name}.appex bundle id ${extension.id} is not ${result.id}.${suffix}`);
    }
    if (extension.version === null) {
      result.problems.push(`${name}.appex has no CFBundleShortVersionString`);
    } else if (result.version === null) {
      result.notes.push(`${name}.appex marketing version not compared: the app marketing version is unknown`);
    } else if (extension.version !== result.version) {
      result.problems.push(`${name}.appex marketing version ${extension.version} is not the app marketing version ${result.version}`);
    }
    if (extension.build === null) {
      result.problems.push(`${name}.appex has no numeric CFBundleVersion`);
    } else if (result.build === null) {
      result.notes.push(`${name}.appex build not compared: the app build is unknown`);
    } else if (extension.build !== result.build) {
      result.problems.push(`${name}.appex build ${extension.build} is not the app build ${result.build}`);
    }
  }
}

// The APK flavor parser: the package line's id, versionCode (build + offset) and version name.
// A missing version name is 'unknown', never 'standard' (see variantOf).
function inspectApkFlavor(file, result) {
  result.format = 'apk';
  if (!isZip(file)) {
    result.problems.push('is not a zip archive (an .apk is a zip holding AndroidManifest.xml)');
    return;
  }
  const entries = zipEntries(file);
  if (entries === null || !entries.includes('AndroidManifest.xml')) {
    result.problems.push('has no AndroidManifest.xml');
    return;
  }
  const tool = androidTool();
  if (!tool) {
    result.notes.push('package metadata not verified: no aapt2 or aapt');
    return;
  }
  const dump = spawnSync(tool, ['dump', 'badging', file], { encoding: 'utf8', maxBuffer: MAX_BUFFER });
  if (dump.status !== 0) {
    result.problems.push(`${path.basename(tool)} dump badging failed`);
    return;
  }
  const pkg = /^package: name='([^']*)'(?: versionCode='([0-9]+)')?(?: versionName='([^']*)')?/m.exec(dump.stdout);
  if (!pkg) {
    result.problems.push('badging has no package line');
    return;
  }
  result.id = pkg[1];
  if (pkg[2] === undefined) result.notes.push('build not verified: badging has no versionCode');
  else {
    const code = Number(pkg[2]);
    if (code >= VERSION_CODE_OFFSET) result.build = code - VERSION_CODE_OFFSET;
    else result.problems.push(`versionCode ${code} is not ${VERSION_CODE_OFFSET} + build`);
  }
  if (pkg[3] === undefined) {
    result.variant = 'unknown';
    result.notes.push('variant unknown: badging has no versionName');
  } else {
    result.version = pkg[3];
    result.variant = variantOf(pkg[3]);
    if (result.variant === null) result.problems.push('badging has no version-name variant');
  }
}

// hdiutil imageinfo reads the image header, then the app inside is read by attaching the image
// read-only to a private mountpoint and detaching it in a finally: nothing is written and no
// device is touched. The embedded CFBundleIdentifier and CFBundleVersion are the image's own
// metadata, so a stale or missing build is refused here instead of being skipped by
// verifyTarget's build comparison: this function never leaves build null without a problem.
// The variant stays a note, because the app inside a .dmg has no flavor suffix.
function inspectMacImage(file, result) {
  result.format = 'dmg';
  const info = spawnSync('hdiutil', ['imageinfo', file], { encoding: 'utf8', maxBuffer: MAX_BUFFER });
  if (info.status !== 0) {
    result.problems.push('is not a disk image (hdiutil imageinfo failed)');
    return;
  }
  const mount = fs.mkdtempSync(path.join(os.tmpdir(), 'candidate-evidence-dmg-'));
  const attached = spawnSync('hdiutil',
    ['attach', file, '-nobrowse', '-readonly', '-noautoopen', '-noverify', '-mountpoint', mount],
    { encoding: 'utf8', maxBuffer: MAX_BUFFER });
  if (attached.status !== 0) {
    try { fs.rmdirSync(mount); } catch {}
    result.problems.push('cannot read the image contents (hdiutil attach read-only failed)');
    return;
  }
  try {
    let entries = null;
    try {
      entries = fs.readdirSync(mount);
    } catch {
      // Attached but not listable; the finally below still detaches it.
    }
    const apps = entries === null ? [] : entries.filter((name) => /\.app$/i.test(name));
    if (entries === null) {
      result.problems.push('cannot list the image contents');
    } else if (apps.length === 0) {
      result.problems.push('has no .app bundle to verify');
    } else if (apps.length > 1) {
      result.problems.push(`is ambiguous: ${apps.length} .app bundles`);
    } else {
      inspectMacApp(path.join(mount, apps[0]), result);
    }
  } finally {
    spawnSync('hdiutil', ['detach', mount, '-force'], { encoding: 'utf8', maxBuffer: MAX_BUFFER });
    try { fs.rmdirSync(mount); } catch {}
  }
}

// One app's Info.plist, the same fields the iOS receipt reads: its bundle id, its numeric build,
// and the variant note no .dmg can prove.
function inspectMacApp(app, result) {
  let plist = null;
  try {
    plist = fs.readFileSync(path.join(app, 'Contents', 'Info.plist'));
  } catch {}
  if (plist === null) {
    result.problems.push(`has no ${path.basename(app)}/Contents/Info.plist`);
    return;
  }
  result.id = plistValue(plist, 'CFBundleIdentifier');
  const rawBuild = plistValue(plist, 'CFBundleVersion');
  result.build = /^[1-9][0-9]*$/.test(rawBuild || '') ? Number(rawBuild) : null;
  if (result.id === null) result.problems.push('Info.plist has no CFBundleIdentifier');
  if (result.build === null) result.problems.push('Info.plist has no numeric CFBundleVersion');
  result.notes.push('variant not verified: a .dmg app has no flavor suffix');
}

// --- record checks -------------------------------------------------------------------------

// Returns every reason one target's record does not describe its own artifact, and what could
// not be verified. Empty problems means it does.
function verifyTarget(target, entry, { baseDir, head, expectedBuild, artifactPaths }) {
  const problems = [];
  const notes = [];
  const at = `targets.${target}`;
  if (!isObject(entry)) return { problems: [`${at} must be an object`], notes };
  exactKeys(entry, ['artifact', 'build', 'variant'], at, problems);

  let inspected = null;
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
        problems.push(`${at}.artifact.path ${artifactPath} does not exist as a file`);
      } else {
        const actual = digest(file);
        if (typeof entry.artifact.sha256 !== 'string' || !HEX64.test(entry.artifact.sha256)) {
          problems.push(`${at}.artifact.sha256 must be a lowercase sha256 digest`);
        } else if (actual !== entry.artifact.sha256) {
          problems.push(`${at}.artifact.sha256 ${entry.artifact.sha256} is not the digest of ${artifactPath} (${actual})`);
        }
        inspected = inspectArtifact(target, file);
        for (const problem of inspected.problems) problems.push(`${at}: ${problem}`);
        for (const note of inspected.notes) notes.push(`${at}: ${note}`);
      }
    }
  }

  if (inspected && inspected.id !== null && inspected.id !== TARGET_ID[target]) {
    problems.push(`${at}: artifact package id ${inspected.id} is not ${TARGET_ID[target]}`);
  }

  if (!Number.isInteger(entry.build) || entry.build < 1) {
    problems.push(`${at}.build must be a positive integer`);
  } else {
    if (expectedBuild !== null && entry.build !== expectedBuild) {
      problems.push(`${at}.build ${entry.build} disagrees with ${BUILD_CONFIG} ${expectedBuild} at ${head}`);
    }
    if (inspected && inspected.build !== null) {
      if (entry.build !== inspected.build) {
        problems.push(`${at}.build ${entry.build} is not the artifact metadata build ${inspected.build}`);
      }
      if (expectedBuild !== null && inspected.build !== expectedBuild) {
        problems.push(`${at}: artifact metadata build ${inspected.build} is not ${BUILD_CONFIG} ${expectedBuild} at ${head}`);
      }
    }
  }

  if (!VARIANTS.includes(entry.variant)) {
    problems.push(`${at}.variant must be one of ${VARIANTS.join(', ')}`);
  } else if (inspected && inspected.variant !== null && entry.variant !== inspected.variant) {
    if (inspected.variant === 'unknown') {
      problems.push(`${at}.variant ${entry.variant} is not proven: the artifact metadata cannot tell the flavors apart (unknown)`);
    } else {
      problems.push(`${at}.variant ${entry.variant} is not the artifact metadata variant ${inspected.variant}`);
    }
  }
  return { problems, notes };
}

// Returns every reason the recovery cannot be the separate previous commit, and what could not be
// checked. Only a fully specified 40-hex commit id is accepted; a branch, tag or HEAD is not, and
// neither is the candidate, a non-ancestor, or an ancestor whose build is not lower.
function verifyRecovery(recovery, { repo, baseDir, candidate, head, expectedBuild }) {
  const problems = [];
  const notes = [];
  if (typeof recovery !== 'string' || !HEX40.test(recovery)) {
    return { problems: ['recovery must be a fully specified 40-hex commit id, not a branch, tag or HEAD'], notes };
  }
  if (path.isAbsolute(recovery) ||
    fs.existsSync(path.resolve(repo, recovery)) ||
    fs.existsSync(path.resolve(baseDir, recovery))) {
    return { problems: [`recovery ${recovery} is a local copy, not a Git commit`], notes };
  }
  if (ARTIFACT_SUFFIX.test(recovery)) {
    return { problems: [`recovery ${recovery} is an artifact, not a Git commit`], notes };
  }
  const resolved = git(repo, ['rev-parse', '--verify', '--quiet', `${recovery}^{commit}`]);
  if (!resolved) {
    problems.push(`recovery ${recovery} does not resolve to a commit in ${repo}`);
  } else if (resolved !== recovery) {
    problems.push(`recovery ${recovery} is not the commit itself (it peels to ${resolved})`);
  } else if (resolved === head || resolved === candidate) {
    problems.push(`recovery ${recovery} is HEAD or the candidate itself, not a separate previous commit`);
  } else if (typeof candidate !== 'string' || !HEX40.test(candidate)) {
    notes.push('recovery ancestry not verified: the candidate is not a 40-hex commit id');
  } else {
    const ancestor = spawnSync('git', ['-C', repo, 'merge-base', '--is-ancestor', resolved, candidate], { encoding: 'utf8' });
    if (ancestor.status !== 0) {
      problems.push(`recovery ${recovery} (${resolved}) is not an ancestor of the candidate ${candidate}`);
    } else {
      const config = git(repo, ['show', `${resolved}:${BUILD_CONFIG}`]);
      const match = config === null ? null : /^CURRENT_PROJECT_VERSION = ([1-9][0-9]{0,3})$/m.exec(config);
      if (!match) problems.push(`recovery ${recovery} has no ${BUILD_CONFIG} build number`);
      else if (expectedBuild === null) notes.push('recovery build not compared: the candidate build is unknown');
      else if (Number(match[1]) >= expectedBuild) {
        problems.push(`recovery ${recovery} build ${match[1]} is not lower than the candidate build ${expectedBuild}`);
      }
    }
  }
  return { problems, notes };
}

// Returns every reason the record cannot describe this candidate, and what could not be verified.
function verifyRecord(record, { repo, baseDir }) {
  const problems = [];
  const notes = [];
  if (!isObject(record)) return { problems: ['evidence must be one JSON object'], notes };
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
        const result = verifyTarget(target, record.targets[target], { baseDir, head, expectedBuild, artifactPaths });
        problems.push(...result.problems);
        notes.push(...result.notes);
      }
    }
  }

  if (record.recovery === undefined) {
    problems.push('recovery must be a fully specified 40-hex commit id of a previous commit');
  } else {
    const candidate = isObject(record.source) && typeof record.source.sha === 'string' ? record.source.sha : null;
    const result = verifyRecovery(record.recovery, { repo, baseDir, candidate, head, expectedBuild });
    problems.push(...result.problems);
    notes.push(...result.notes);
  }
  return { problems, notes };
}

// --- command line and fixtures ---------------------------------------------------------------

function usage() {
  return 'usage: node mac/test/candidate-evidence.js [evidence.json] [--repo <checkout>]\n' +
    '       node mac/test/candidate-evidence.js --inspect <artifact>';
}

function parseArgs(argv) {
  const options = { evidence: null, repo: null, inspect: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo') {
      options.repo = argv[++i];
      if (!options.repo) throw Error(usage());
    } else if (argv[i] === '--inspect') {
      options.inspect = argv[++i];
      if (!options.inspect) throw Error(usage());
    } else if (argv[i].startsWith('--') || options.evidence !== null || options.inspect !== null) {
      throw Error(usage());
    } else {
      options.evidence = argv[i];
    }
  }
  if (options.evidence !== null && options.inspect !== null) throw Error(usage());
  return options;
}

// A throwaway checkout with a previous release, an equal and a higher build, the candidate and an
// unrelated side commit, so recovery is checked the same way in a full and a shallow clone.
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'candidate-evidence-'));
  try {
    const repo = path.join(dir, 'repo');
    const init = spawnSync('git', ['init', '-q', '-b', 'main', repo], { encoding: 'utf8' });
    assert.equal(init.status, 0, init.stderr);
    const at = (args, cwd = repo) => {
      const run = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
      assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`);
      return run.stdout.trim();
    };
    at(['config', 'user.name', 'Candidate Evidence Fixture']);
    at(['config', 'user.email', 'candidate-evidence@example.invalid']);

    fs.mkdirSync(path.join(repo, 'ios'));
    const commit = (buildNumber, message) => {
      fs.writeFileSync(path.join(repo, BUILD_CONFIG), `CURRENT_PROJECT_VERSION = ${buildNumber}\n`);
      fs.writeFileSync(path.join(repo, 'README.md'), `${message}\n`);
      at(['add', '.']);
      at(['commit', '-q', '-m', message]);
      return at(['rev-parse', 'HEAD']);
    };
    const previous = commit(167, 'previous release');
    at(['tag', 'recovery-167']);
    const equal = commit(168, 'an equal build');
    const higher = commit(169, 'a higher build');
    const head = commit(168, 'candidate');
    const tree = at(['rev-parse', 'HEAD^{tree}']);
    const build = 168;

    at(['checkout', '-q', '-b', 'side', previous]);
    fs.writeFileSync(path.join(repo, 'side.txt'), 'unrelated work\n');
    at(['add', '.']);
    at(['commit', '-q', '-m', 'unrelated side work']);
    const side = at(['rev-parse', 'HEAD']);
    at(['checkout', '-q', 'main']);

    const plist = (id, buildNumber, version) => `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key>
  <string>${id}</string>
  <key>CFBundleVersion</key>
  <string>${buildNumber}</string>
  <key>CFBundleShortVersionString</key>
  <string>${version}</string>
</dict>
</plist>
`;
    const files = {};
    const stage = fs.mkdtempSync(path.join(dir, 'stage-'));
    const makeIpa = (name, id, buildNumber, version, extensions = {}, extra = {}) => {
      const work = fs.mkdtempSync(path.join(stage, 'ipa-'));
      const app = path.join(work, 'Payload', 'TwinDesk.app');
      fs.mkdirSync(app, { recursive: true });
      fs.writeFileSync(path.join(app, 'Info.plist'), plist(id, buildNumber, version));
      // Each extension can be left out, or given another bundle id, version or build, to make a
      // bad IPA.
      for (const extension of IOS_EXTENSIONS) {
        const changed = extensions[extension] || {};
        if (changed.omit) continue;
        const bundle = path.join(app, 'PlugIns', `${extension}.appex`);
        fs.mkdirSync(bundle, { recursive: true });
        fs.writeFileSync(path.join(bundle, 'Info.plist'),
          plist(changed.id ?? `${id}.${extension.toLowerCase()}`, changed.build ?? buildNumber,
            changed.version ?? version));
      }
      // A second .app bundle in Payload makes the archive ambiguous.
      if (extra.secondApp) {
        const other = path.join(work, 'Payload', 'Other.app');
        fs.mkdirSync(other, { recursive: true });
        fs.writeFileSync(path.join(other, 'Info.plist'), plist(`${id}.other`, buildNumber, version));
      }
      const file = path.join(dir, name);
      const zipped = spawnSync('zip', ['-q', '-r', file, 'Payload'], { cwd: work, encoding: 'utf8' });
      assert.equal(zipped.status, 0, zipped.stderr);
      files[name] = file;
      return file;
    };

    makeIpa('TwinDesk-168-ios.ipa', TARGET_ID.ios, build, '3.3.4-full');
    makeIpa('TwinDesk-167-ios.ipa', TARGET_ID.ios, build - 1, '3.3.4-full');
    makeIpa('TwinDesk-168-ios-wrong-id.ipa', 'com.example.not-twindesk', build, '3.3.4-full');
    // The app's receipt can be right while one embedded extension is wrong.
    makeIpa('TwinDesk-168-ios-broadcast-build.ipa', TARGET_ID.ios, build, '3.3.4-full',
      { Broadcast: { build: build - 1 } });
    makeIpa('TwinDesk-168-ios-broadcast-version.ipa', TARGET_ID.ios, build, '3.3.4-full',
      { Broadcast: { version: '3.3.3-full' } });
    makeIpa('TwinDesk-168-ios-share-id.ipa', TARGET_ID.ios, build, '3.3.4-full',
      { Share: { id: 'com.example.share' } });
    makeIpa('TwinDesk-168-ios-missing-share.ipa', TARGET_ID.ios, build, '3.3.4-full',
      { Share: { omit: true } });
    makeIpa('TwinDesk-168-ios-two-apps.ipa', TARGET_ID.ios, build, '3.3.4-full', {},
      { secondApp: true });
    for (const [name, text] of [['TwinDesk-text.ipa', 'this is not a package\n'],
      ['TwinDesk-text.apk', 'this is not a package\n'],
      ['TwinDesk-text.dmg', 'this is not a disk image\n']]) {
      files[name] = path.join(dir, name);
      fs.writeFileSync(files[name], text);
    }
    files['TwinDesk-168.zip'] = path.join(dir, 'TwinDesk-168.zip');
    fs.copyFileSync(files['TwinDesk-168-ios.ipa'], files['TwinDesk-168.zip']);

    // Real .dmg cases prove the format path end to end: the app inside carries the same id and
    // build as the record, or one build behind it. makehybrid builds them without mounting
    // anything, and hdiutil is standard on macOS.
    let dmg = null;
    let staleDmg = null;
    if (which('hdiutil')) {
      const makeDmg = (name, buildNumber) => {
        const source = fs.mkdtempSync(path.join(stage, 'dmg-'));
        fs.mkdirSync(path.join(source, 'TwinDesk.app', 'Contents'), { recursive: true });
        fs.writeFileSync(path.join(source, 'TwinDesk.app', 'Contents', 'Info.plist'),
          plist(TARGET_ID.mac, buildNumber, '3.3.4'));
        const file = path.join(dir, name);
        const made = spawnSync('hdiutil', ['makehybrid', '-quiet', '-hfs', '-o', file, source], { encoding: 'utf8' });
        return made.status === 0 ? file : null;
      };
      dmg = makeDmg('TwinDesk-168-mac.dmg', build);
      staleDmg = makeDmg('TwinDesk-167-mac.dmg', build - 1);
    }

    // Real APKs from aapt2 and android.jar, when the SDK is present: a handset one and a TV one.
    const aapt = androidTool();
    const jar = androidJar();
    const makeApk = (name, id, versionCode, versionName) => {
      const work = fs.mkdtempSync(path.join(stage, 'apk-'));
      const manifest = path.join(work, 'AndroidManifest.xml');
      fs.writeFileSync(manifest, `<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${id}" android:versionCode="${versionCode}" android:versionName="${versionName}">
  <application android:label="TwinDesk" />
</manifest>
`);
      const file = path.join(dir, name);
      const linked = spawnSync(aapt, ['link', '-o', file, '--manifest', manifest, '-I', jar], { encoding: 'utf8' });
      assert.equal(linked.status, 0, linked.stderr);
      files[name] = file;
      return file;
    };
    let handset = null;
    let handsetAgain = null;
    let television = null;
    if (aapt && jar) {
      handset = makeApk('TwinDesk-168-android.apk', TARGET_ID.android, VERSION_CODE_OFFSET + build, '3.3.4-debug');
      handsetAgain = makeApk('TwinDesk-168-android-again.apk', TARGET_ID.android, VERSION_CODE_OFFSET + build, '3.3.4-debug');
      television = makeApk('TwinDesk-168-tv.apk', TARGET_ID.tv, VERSION_CODE_OFFSET + build, '3.3.4');
    } else {
      console.log('candidate-evidence: apk cases not verified (no aapt2/aapt and android.jar)');
    }

    // The cases below are meant to run, not to pass by being skipped.
    assert.ok(files['TwinDesk-168-ios.ipa']);
    if (which('hdiutil')) {
      assert.ok(dmg, 'the dmg fixture should be present');
      assert.ok(staleDmg, 'the stale dmg fixture should be present');
    }
    if (aapt && jar) assert.ok(handset && television, 'the apk fixtures should be present');

    const digestOf = (name) => digest(files[name]);
    const artifact = (name) => ({ path: path.basename(files[name]), sha256: digestOf(name) });

    const targets = {
      ios: { artifact: artifact('TwinDesk-168-ios.ipa'), build, variant: 'full' },
    };
    if (dmg) {
      files['TwinDesk-168-mac.dmg'] = dmg;
      targets.mac = { artifact: artifact('TwinDesk-168-mac.dmg'), build, variant: 'standard' };
    }
    if (staleDmg) files['TwinDesk-167-mac.dmg'] = staleDmg;
    if (handset) targets.android = { artifact: artifact('TwinDesk-168-android.apk'), build, variant: 'debug' };
    // The TV APK's version name has no suffix, so its flavor is unknown, not standard.
    if (television) targets.tv = { artifact: artifact('TwinDesk-168-tv.apk'), build, variant: 'unknown' };

    const good = {
      schema: SCHEMA,
      source: { sha: head, tree },
      targets,
      // A real immutable commit this checkout has: the previous release, never HEAD.
      recovery: previous,
    };

    const variant = (change) => {
      const copy = JSON.parse(JSON.stringify(good));
      change(copy);
      return copy;
    };
    const check = (name, record, expected) => {
      const { problems } = verifyRecord(record, { repo, baseDir: dir });
      if (expected === null) {
        assert.deepEqual(problems, [], `${name} should be accepted`);
        return;
      }
      assert.notDeepEqual(problems, [], `${name} should be refused`);
      assert.ok(problems.some((problem) => problem.includes(expected)),
        `${name}: no problem mentions "${expected}": ${problems.join('; ')}`);
    };

    check('the good synthetic candidate', good, null);
    // The iOS receipt names the app and both extensions, each with its own bundle, marketing
    // version and build.
    const ipaReceipt = inspectArtifact('ios', files['TwinDesk-168-ios.ipa']);
    assert.deepEqual(ipaReceipt.problems, []);
    assert.deepEqual(ipaReceipt.extensions.map((extension) => [extension.name, extension.id, extension.build, extension.version]),
      IOS_EXTENSIONS.map((name) => [name, `${TARGET_ID.ios}.${name.toLowerCase()}`, build, '3.3.4-full']));
    // The APK flavor parser is separate: a version name with no suffix stays unknown.
    if (television) assert.equal(inspectArtifact('tv', television).variant, 'unknown');
    const covered = TARGETS.filter((target) => good.targets[target]);
    // Only the targets presented are checked; the accepted record names what it covers.
    const keep = covered.slice(0, Math.max(1, covered.length - 1));
    check('a partial matrix', variant((r) => {
      r.targets = Object.fromEntries(keep.map((target) => [target, r.targets[target]]));
    }), null);
    check('a source from another commit', variant((r) => { r.source.sha = side; }), 'source.sha');
    const otherTree = tree.slice(0, -1) + (tree.endsWith('0') ? '1' : '0');
    check('another tree', variant((r) => { r.source.tree = otherTree; }), 'source.tree');
    check('a build from another source', variant((r) => { r.targets.ios.build = build - 1; }), 'targets.ios.build');
    check('an artifact built from another source', variant((r) => {
      r.targets.ios.artifact = artifact('TwinDesk-167-ios.ipa');
    }), `metadata build ${build - 1} is not`);
    check('a variant that differs from its artifact', variant((r) => { r.targets.ios.variant = 'standard'; }), 'targets.ios.variant');
    check('a digest from another file', variant((r) => { r.targets.ios.artifact.sha256 = digestOf('TwinDesk-167-ios.ipa'); }), 'sha256');
    check('a wrong bundle id', variant((r) => {
      r.targets.ios.artifact = artifact('TwinDesk-168-ios-wrong-id.ipa');
    }), 'package id');
    check('a Broadcast extension from another build', variant((r) => {
      r.targets.ios.artifact = artifact('TwinDesk-168-ios-broadcast-build.ipa');
    }), `Broadcast.appex build ${build - 1} is not the app build ${build}`);
    check('a Broadcast extension with another marketing version', variant((r) => {
      r.targets.ios.artifact = artifact('TwinDesk-168-ios-broadcast-version.ipa');
    }), 'Broadcast.appex marketing version 3.3.3-full is not the app marketing version 3.3.4-full');
    check('a Share extension with another bundle id', variant((r) => {
      r.targets.ios.artifact = artifact('TwinDesk-168-ios-share-id.ipa');
    }), 'Share.appex bundle id com.example.share');
    check('an IPA with no Share extension', variant((r) => {
      r.targets.ios.artifact = artifact('TwinDesk-168-ios-missing-share.ipa');
    }), 'has no Share.appex/Info.plist');
    check('an IPA with two app bundles in Payload', variant((r) => {
      r.targets.ios.artifact = artifact('TwinDesk-168-ios-two-apps.ipa');
    }), 'is ambiguous: 2 Payload/<app>.app bundles');
    check('text instead of an IPA', variant((r) => {
      r.targets.ios.artifact = artifact('TwinDesk-text.ipa');
    }), 'not a zip');
    check('an unsupported format', variant((r) => {
      r.targets.ios.artifact = artifact('TwinDesk-168.zip');
    }), 'unsupported format');
    check('text instead of a DMG', variant((r) => {
      r.targets = { mac: { artifact: artifact('TwinDesk-text.dmg'), build, variant: 'standard' } };
    }), 'not a disk image');
    if (staleDmg) {
      check('a DMG built from another source', variant((r) => {
        r.targets = { mac: { artifact: artifact('TwinDesk-167-mac.dmg'), build, variant: 'standard' } };
      }), `metadata build ${build - 1}`);
    }
    check('text instead of an APK', variant((r) => {
      r.targets = { android: { artifact: artifact('TwinDesk-text.apk'), build, variant: 'standard' } };
    }), 'not a zip');
    check('a missing artifact', variant((r) => { r.targets.ios.artifact.path = 'missing.ipa'; }), 'does not exist');
    check('an unknown target', variant((r) => { r.targets.watch = r.targets.ios; }), 'not a target');
    check('no targets', variant((r) => { r.targets = {}; }), 'non-empty');
    check('a target without a build', variant((r) => { delete r.targets.ios.build; }), 'targets.ios.build');
    const pair = [['ios', 'mac'], ['android', 'ios'], ['tv', 'android']]
      .find(([later, earlier]) => good.targets[later] && good.targets[earlier]);
    if (pair) {
      check("another target's artifact file", variant((r) => {
        r.targets[pair[0]].artifact = { ...r.targets[pair[1]].artifact };
      }), "another target's artifact");
    }
    if (handsetAgain) {
      check('the Android version code as a build', variant((r) => {
        r.targets.android.build = VERSION_CODE_OFFSET + build;
      }), 'targets.android.build');
      check('a handset APK as the TV package', variant((r) => {
        r.targets.tv.artifact = artifact('TwinDesk-168-android-again.apk');
      }), `package id ${TARGET_ID.android} is not ${TARGET_ID.tv}`);
      // A specific variant is a requirement: unknown metadata never satisfies it.
      check('a standard variant the APK cannot prove', variant((r) => {
        r.targets.tv.variant = 'standard';
      }), 'not proven');
      // unknown is honest only where the metadata is unknown, not where it proves a flavor.
      check('an unknown variant where the APK proves one', variant((r) => {
        r.targets.android.variant = 'unknown';
      }), 'metadata variant debug');
      check('an unknown variant the APK cannot prove', variant((r) => {
        r.targets = { tv: r.targets.tv };
      }), null);
    }

    check('a recovery tag name', variant((r) => { r.recovery = 'recovery-167'; }), '40-hex');
    check('a recovery branch name', variant((r) => { r.recovery = 'main'; }), '40-hex');
    check('a recovery at HEAD', variant((r) => { r.recovery = 'HEAD'; }), '40-hex');
    check('an abbreviated recovery', variant((r) => { r.recovery = previous.slice(0, 12); }), '40-hex');
    check('a recovery at the candidate', variant((r) => { r.recovery = head; }), 'not a separate previous commit');
    check('a recovery that is not an ancestor', variant((r) => { r.recovery = side; }), 'not an ancestor');
    check('a recovery with an equal build', variant((r) => { r.recovery = equal; }), 'not lower than the candidate build');
    check('a recovery with a higher build', variant((r) => { r.recovery = higher; }), 'not lower than the candidate build');
    check('a recovery ref that does not resolve', variant((r) => { r.recovery = 'f'.repeat(40); }), 'does not resolve');
    check('a recovery that is an artifact path', variant((r) => { r.recovery = files['TwinDesk-168-ios.ipa']; }), '40-hex');

    const write = (name, record) => {
      const file = path.join(dir, name);
      fs.writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
      return file;
    };
    const run = (file) => spawnSync(process.execPath, [__filename, file, '--repo', repo], { encoding: 'utf8' });
    const accepted = run(write('good.json', good));
    assert.equal(accepted.status, 0, accepted.stderr);
    assert.match(accepted.stdout, /accepted/);
    assert.match(accepted.stdout, new RegExp(`targets: ${covered.join(', ')}`));
    if (dmg) assert.match(accepted.stdout, /not verified: targets\.mac: variant not verified/);
    const partial = run(write('partial.json', variant((r) => {
      r.targets = Object.fromEntries(keep.map((target) => [target, r.targets[target]]));
    })));
    assert.equal(partial.status, 0, partial.stderr);
    assert.match(partial.stdout, new RegExp(`targets: ${keep.join(', ')}`));
    const notPromised = TARGETS.filter((target) => !keep.includes(target));
    if (notPromised.length) assert.match(partial.stdout, new RegExp(`not promised: ${notPromised.join(', ')}`));
    const refused = run(write('refused.json', variant((r) => { r.targets.ios.artifact.sha256 = digestOf('TwinDesk-167-ios.ipa'); })));
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /refused/);
    assert.match(refused.stderr, /sha256/);
    const recoveryRefused = run(write('recovery-refused.json', variant((r) => { r.recovery = 'HEAD'; })));
    assert.equal(recoveryRefused.status, 1, recoveryRefused.stdout);
    assert.match(recoveryRefused.stderr, /40-hex/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('candidate-evidence: ok');
}

function inspect(file) {
  const resolved = path.resolve(file);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    console.error(`candidate-evidence: ${file} is not a file`);
    return 2;
  }
  const ext = path.extname(resolved).toLowerCase();
  const target = { '.ipa': 'ios', '.apk': 'android', '.dmg': 'mac' }[ext];
  if (!target) {
    console.error(`candidate-evidence: ${file} is not a claimed .ipa, .apk or .dmg`);
    return 2;
  }
  const result = inspectArtifact(target, resolved);
  console.log(JSON.stringify({ file, ...result }, null, 2));
  return result.problems.length ? 1 : 0;
}

function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (options.inspect !== null) return inspect(options.inspect);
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
  const { problems, notes } = verifyRecord(record, {
    repo: path.resolve(options.repo || process.cwd()),
    baseDir: path.dirname(file),
  });
  if (problems.length) {
    console.error(`candidate-evidence: refused ${options.evidence}`);
    for (const problem of problems) console.error(`  - ${problem}`);
    return 1;
  }
  const covered = TARGETS.filter((target) => isObject(record.targets) &&
    Object.prototype.hasOwnProperty.call(record.targets, target));
  const missing = TARGETS.filter((target) => !covered.includes(target));
  const coverage = missing.length
    ? `targets: ${covered.join(', ')}; not promised: ${missing.join(', ')}`
    : `targets: ${covered.join(', ')}`;
  console.log(`candidate-evidence: accepted ${options.evidence} (${coverage})`);
  for (const note of notes) console.log(`  not verified: ${note}`);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
